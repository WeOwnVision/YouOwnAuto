#!/usr/bin/env node
/**
 * Builds site-concierge/data/nhtsa-counts.js: recalls and owner complaints per model year, for the
 * models that have sample listings, from NHTSA's public bulk files.
 *
 *   npm run build:nhtsa-counts     # downloads a few hundred MB to .cache/nhtsa/ the first time
 *
 * The site reads the same records live (api.nhtsa.gov), but one popular model year is up to 2 MB
 * and takes seconds: too slow for a list of cards or for choosing among a dozen cars. Delete
 * .cache/nhtsa/ to download fresh files; NHTSA renews them daily.
 */
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, rename, stat, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createInflateRaw } from "node:zlib";
import { VehicleResearch } from "../packages/agentic-claim-audit/src/vehicle-research.js";
import { buyerCars } from "../site-concierge/buyer/demo.js";
import { CATALOG } from "../site-concierge/data/catalog.js";

const OUT = new URL("../site-concierge/data/nhtsa-counts.js", import.meta.url);
const CACHE = new URL("../.cache/nhtsa/", import.meta.url);
const FILES = {
  complaints: ["https://static.nhtsa.gov/odi/ffdd/cmpl/FLAT_CMPL.zip"],
  recalls: ["https://static.nhtsa.gov/odi/ffdd/rcl/FLAT_RCL_POST_2010.zip", "https://static.nhtsa.gov/odi/ffdd/rcl/FLAT_RCL_PRE_2010.zip"],
};

const years = new Set(buyerCars.map((c) => String(c.claimed.year)));
const brands = new Set(buyerCars.map((c) => VehicleResearch.normalizeMake(c.claimed.make)));
const makes = new Map();
const brandOf = (text) => makes.get(text) ?? makes.set(text, VehicleResearch.normalizeMake(text)).get(text);

async function file(url) {
  const path = new URL(url.split("/").at(-1), CACHE);
  if (!(await stat(path).catch(() => null))) {
    console.log(`Downloading ${url}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url} returned ${res.status}`);
    const part = new URL(path.href + ".part");
    await pipeline(Readable.fromWeb(res.body), createWriteStream(part));
    await rename(part, path);
  }
  return path;
}

/** Tab-separated rows of the one text file inside a ZIP archive. */
async function* rows(path) {
  const head = Buffer.alloc(30);
  const handle = await open(path);
  await handle.read(head, 0, 30, 0);
  await handle.close();
  if (head.readUInt32LE(0) !== 0x04034b50 || head.readUInt16LE(8) !== 8) throw new Error(`${path} is not a deflated ZIP`);
  const start = 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
  const text = createReadStream(path, { start }).pipe(createInflateRaw()).setEncoding("latin1");
  for await (const line of createInterface({ input: text, crlfDelay: Infinity })) yield line.split("\t");
}

const files = {}; // "BRAND|year" → NHTSA's model name → its records
const slot = (make, model, year) => {
  if (!years.has(year) || !model) return null;
  const brand = brandOf(make);
  if (!brands.has(brand)) return null;
  return ((files[`${brand}|${year}`] ??= {})[model] ??= { recalls: new Map(), complaints: new Map() });
};

await mkdir(CACHE, { recursive: true });
let newest = "";
for (const url of FILES.recalls) {
  for await (const r of rows(await file(url))) {
    if (r[10] !== "V") continue; // vehicles, not tires, child seats or equipment
    const s = slot(r[2], r[3], r[4]);
    if (s) s.recalls.set(r[1], /^y/i.test(r[27] || "") || /^y/i.test(r[28] || "") || s.recalls.get(r[1]) === true);
  }
}
for (const url of FILES.complaints) {
  for await (const r of rows(await file(url))) {
    if (r[15] > newest && /^20\d{6}$/.test(r[15])) newest = r[15];
    const s = slot(r[3], r[4], r[5]);
    if (!s) continue;
    // One complaint has a row per component it names.
    const c = s.complaints.get(r[1]) || { crash: false, fire: false, hurt: 0 };
    c.crash ||= r[6] === "Y";
    c.fire ||= r[8] === "Y";
    c.hurt = Math.max(c.hurt, (Number(r[9]) || 0) + (Number(r[10]) || 0));
    s.complaints.set(r[1], c);
  }
}

// NHTSA files one model under several names (CR-V and CR-V HYBRID, C-Class under C300): they are put
// together by the same rule as the live report, so both show the same counts.
const table = {};
let count = 0;
const listed = new Map(buyerCars.map(({ claimed: c }) => [`${c.make}|${c.model}|${c.year}`, c]));
for (const { make, model, year } of [...listed.values()].sort((a, b) => a.make.localeCompare(b.make) || a.model.localeCompare(b.model) || a.year - b.year)) {
  const brand = VehicleResearch.normalizeMake(make);
  const named = files[`${brand}|${year}`];
  if (!named) continue;
  const siblings = VehicleResearch.expandCatalog(brand, CATALOG.makes[brand] || [], CATALOG).models.filter((m) => m.years.includes(year)).map((m) => m.model);
  const complaintNames = Object.keys(named).filter((n) => named[n].complaints.size);
  const { queryNames } = VehicleResearch.familyQueryNames(brand, model, siblings, { complaintNames, safetyNames: [] });
  const recalls = new Map(), complaints = new Map();
  for (const name of queryNames) {
    for (const [id, urgent] of named[name]?.recalls || []) recalls.set(id, urgent || recalls.get(id) === true);
    for (const [id, c] of named[name]?.complaints || []) complaints.set(id, c);
  }
  if (!recalls.size && !complaints.size) continue;
  const all = [...complaints.values()];
  (table[`${brand}|${VehicleResearch.modelKey(model)}`] ??= {})[year] = [recalls.size, [...recalls.values()].filter(Boolean).length, all.length,
    all.filter((c) => c.crash).length, all.filter((c) => c.fire).length, all.reduce((n, c) => n + c.hurt, 0)];
  count += 1;
}
const date = `${newest.slice(0, 4)}-${newest.slice(4, 6)}-${newest.slice(6, 8)}`;
await writeFile(OUT, `/**\n * Generated by tools/build_nhtsa_counts.mjs. Do not edit by hand.\n * NHTSA recalls and owner complaints of ${count} model years that have sample listings, as of ${date}.\n` +
  ` * model → model year → [recalls, of them "do not drive" or "park outside", complaints, with a crash, with a fire, people hurt or killed].\n */\n` +
  `export const NHTSA_COUNTS = {"date":"${date}","models":${JSON.stringify(table).replace(/\]\},"/g, ']},\n"')}};\n`, "utf8");
const has = buyerCars.filter(({ claimed: c }) => table[`${VehicleResearch.normalizeMake(c.make)}|${VehicleResearch.modelKey(c.model)}`]?.[c.year]).length;
console.log(`Wrote data/nhtsa-counts.js: ${count} model years as of ${date}; ${has} of ${buyerCars.length} listings have a record.`);
