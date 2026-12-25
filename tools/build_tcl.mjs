#!/usr/bin/env node
// Builds site-concierge/data/tcl/<year>.js from the EPA "Test Car List" files:
// the cars EPA and manufacturers tested for fuel economy, with rated horsepower,
// displacement, cylinders, transmission, gears and drive for every tested configuration,
// and the median raw lab fuel economy of its city (FTP) and highway (HWY) tests.
// Source: https://www.epa.gov/compliance-and-fuel-economy-data/data-cars-used-testing-fuel-economy
// (U.S. government work, public domain).
//
//   npm run build:tcl            all model years from 2000
//   npm run build:tcl -- 2026 2027   only these years
//
// Downloads are cached in .cache/epa-tcl/, so a rerun only reads disk.
// No dependencies: the .xlsx files are read with a small ZIP + XML reader below.
import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import { inflateRawSync } from "node:zlib";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CACHE = path.join(ROOT, ".cache", "epa-tcl");
const OUT = path.join(ROOT, "site-concierge", "data", "tcl");
const PAGE = "https://www.epa.gov/compliance-and-fuel-economy-data/data-cars-used-testing-fuel-economy";
const FIRST_YEAR = 2000;
const UA = "Mozilla/5.0 (compatible; vehicle-research-static-site/0.1)";

const exists = (p) => access(p).then(() => true, () => false);

/** Model year → download URL, read from the EPA page (file names change every release). */
async function findFiles() {
  const html = await (await fetch(PAGE, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30000) })).text();
  const files = new Map();
  for (const [, url] of html.matchAll(/href="([^"]+?\.(?:xlsx|csv))"/gi)) {
    const name = url.split("/").pop();
    if (/laterelease/i.test(name)) continue;
    const m = /^(\d{2})-?(?:tst|test)car/i.exec(name);
    if (!m) continue;
    const yy = Number(m[1]);
    const year = yy >= 80 ? 1900 + yy : 2000 + yy;
    if (year >= FIRST_YEAR && !files.has(year)) files.set(year, new URL(url, PAGE).href);
  }
  return files;
}

async function download(year, url) {
  await mkdir(CACHE, { recursive: true });
  const file = path.join(CACHE, `${year}${path.extname(new URL(url).pathname)}`);
  // Use the downloaded bytes directly: a synced folder (Google Drive, OneDrive) can hand back
  // a half-written file if it is read again right after writing.
  if (await exists(file)) return { file, buf: await readFile(file) };
  const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await writeFile(file, buf);
  return { file, buf };
}

// ---------------------------------------------------------------- readers

/** Minimal ZIP reader: name → Buffer for the entries we ask for. */
function unzip(buf, wanted) {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error("Not a ZIP file");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = {};
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    if (wanted(name)) {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + size);
      out[name] = method === 0 ? data : inflateRawSync(data);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

const xmlText = (s) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

function colIndex(ref) {
  let n = 0;
  for (const ch of /^[A-Z]+/.exec(ref)[0]) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** First worksheet of an .xlsx as rows of strings. */
function readXlsx(buf) {
  const parts = unzip(buf, (n) => n === "xl/sharedStrings.xml" || /^xl\/worksheets\/sheet1\.xml$/.test(n));
  const strings = [];
  for (const [, si] of String(parts["xl/sharedStrings.xml"] || "").matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    strings.push(xmlText([...si.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join("")));
  }
  const rows = [];
  for (const [, body] of String(parts["xl/worksheets/sheet1.xml"]).matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const [, attrs, inner] of body.matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /r="([A-Z]+)\d+"/.exec(attrs)?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(inner || "")?.[1];
      const inline = /<is>[\s\S]*?<t[^>]*>([\s\S]*?)<\/t>/.exec(inner || "")?.[1];
      if (!ref) continue;
      row[colIndex(ref)] = / t="s"/.test(attrs) ? strings[Number(v)] : xmlText(v ?? inline ?? "");
    }
    rows.push(row);
  }
  return rows;
}

/** RFC 4180 CSV (quoted fields, doubled quotes). */
function readCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// ---------------------------------------------------------------- compaction

// EPA fills cells that do not apply. A car without an engine gets 99.999, 99.99, 1, 0.1 or 0.001 L; what
// it was tested on tells it apart, not the number: only electricity (62) or hydrogen (50), and no cylinders.
const MOTOR_FUELS = new Set(["62", "50"]);
// A power that was not reported is 1 or 999 hp, or a number no car could drive with (11 hp in a C 300).
// In every file since 2000 the real cars carry at most 95 lb of test weight per hp, the wrong ones 104 or more.
const MAX_LB_PER_HP = 100;
const ratedPower = (hp, weight) => (hp === 999 || weight / hp > MAX_LB_PER_HP ? 0 : hp);

const DRIVE = { F: "F", R: "R", 4: "4", A: "4", P: "4", "": "" };

// Test procedure codes, the same in every year: 3 is the highway test (HWY, "HWFE"); these are
// the city test (FTP-75) in its variants. SC03, US06 and charge-depleting (CD) tests are not used.
const CITY_TESTS = new Set(["2", "11", "21", "25", "31", "35"]);
const HIGHWAY_TEST = "3";
// Certification gasoline and diesel only: cold-CO, E85, CNG, hydrogen and electricity tests are not label fuel economy.
const LABEL_FUELS = new Set(["6", "19", "23", "48", "49", "61"]);
const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  return s.length ? Math.round((s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) * 10) / 10 : 0;
};

// 2000–2009 files use coded transmissions: L4 = lockup automatic, 4 gears; AV = CVT …
const OLD_TRANS = { A: "Automatic", L: "Automatic", S: "Semi-Automatic", M: "Manual", AV: "Continuously Variable", AM: "Automated Manual" };

export function compact(rows, year) {
  const head = rows[0].map((h) => String(h || "").trim());
  const col = (name) => head.indexOf(name);
  // Model years 2000–2009 ship the raw database columns; later years have readable headers.
  const old = col("CL_NM") >= 0;
  const c = old
    ? {
        make: col("VI_MFR_NM"), // manufacturer group: Lexus is filed under TOYOTA
        model: col("CL_NM"),
        displ: col("GBE_CID_MSR"), // cubic inches
        hp: col("VC_RTD_HP_MSR"),
        cyl: col("VC_CYL_CNT"),
        trans: col("TRNS"),
        drive: col("DRV_SYS_CD"),
        test: col("TST_PRC_CD"),
        fuel: col("VEH_FL_TYP_CD"),
        fe: col("GT_RND_ADJ_QTY"),
        weight: col("VC_DSN_ETW_MSR"),
      }
    : {
        make: col("Represented Test Veh Make"),
        model: col("Represented Test Veh Model"),
        displ: col("Test Veh Displacement (L)"),
        hp: col("Rated Horsepower"),
        cyl: col("# of Cylinders and Rotors"),
        trans: col("Tested Transmission Type"),
        gears: col("# of Gears"),
        drive: col("Drive System Code"),
        test: col("Test Procedure Cd"),
        fuel: col("Test Fuel Type Cd"),
        fe: col("RND_ADJ_FE"),
        weight: col("Equivalent Test Weight (lbs.)"),
      };
  for (const [k, i] of Object.entries(c)) if (i < 0) throw new Error(`${year}: column for ${k} not found`);
  const fuelOf = (r) => String(r[c.fuel] ?? "").trim();
  // A plug-in hybrid has electricity tests too, so look at every test of the car.
  const carOf = (r) => JSON.stringify([r[c.make], r[c.model], r[c.displ]]);
  const withEngine = new Set(rows.slice(1).filter((r) => Number(r[c.cyl]) > 0 || !MOTOR_FUELS.has(fuelOf(r))).map(carOf));
  const makes = {};
  const seen = new Map();
  for (const r of rows.slice(1)) {
    const make = String(r[c.make] || "").trim().toUpperCase();
    const model = String(r[c.model] || "").trim();
    const rated = Math.round(Number(r[c.hp]));
    if (!make || !model || !Number.isFinite(rated) || rated <= 0) continue;
    const hp = ratedPower(rated, Number(r[c.weight]) || 0);
    const rawDispl = withEngine.has(carOf(r)) ? Number(r[c.displ]) || 0 : 0;
    const displ = Math.round((old ? rawDispl * 0.016387 : rawDispl) * 10) / 10;
    const cyl = Number(r[c.cyl]) || 0;
    let trans;
    let gears;
    if (old) {
      const code = String(r[c.trans] || "").trim().toUpperCase();
      const m = /^([A-Z]+?)(\d*)$/.exec(code) || [];
      trans = OLD_TRANS[m[1]] || code;
      gears = Number(m[2]) || 0;
    } else {
      trans = String(r[c.trans] || "").trim();
      gears = Number(r[c.gears]) || 0;
    }
    const drive = DRIVE[String(r[c.drive] || "").trim().toUpperCase()] ?? "";
    const row = [model, hp, displ, cyl, trans, gears, drive];
    const key = make + JSON.stringify(row);
    let tests = seen.get(key);
    if (!tests) {
      tests = { row, city: [], highway: [] };
      seen.set(key, tests);
      (makes[make] ||= []).push(row);
    }
    // Raw lab miles per gallon of this test, before EPA's label adjustment.
    const test = String(r[c.test] ?? "").trim();
    const fe = Number(r[c.fe]);
    if (LABEL_FUELS.has(fuelOf(r)) && fe > 0 && fe < 200) {
      if (CITY_TESTS.has(test)) tests.city.push(fe);
      else if (test === HIGHWAY_TEST) tests.highway.push(fe);
    }
  }
  for (const { row, city, highway } of seen.values()) row.push(median(city), median(highway));
  for (const list of Object.values(makes)) list.sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1]);
  return makes;
}

async function main() {
  const only = process.argv.slice(2).map(Number).filter(Boolean);
  const files = await findFiles();
  const years = [...files.keys()].filter((y) => !only.length || only.includes(y)).sort();
  if (!years.length) throw new Error("No Test Car List files found on the EPA page.");
  await mkdir(OUT, { recursive: true });
  const index = [];
  for (const year of years) {
    const { file, buf } = await download(year, files.get(year));
    const rows = file.endsWith(".xlsx") ? readXlsx(buf) : readCsv(buf.toString("latin1"));
    const makes = compact(rows, year);
    const count = Object.values(makes).reduce((n, l) => n + l.length, 0);
    const body =
      `// EPA Test Car List, model year ${year}: tested configurations with rated horsepower.\n` +
      `// Generated by tools/build_tcl.mjs from ${files.get(year)} (public domain). Do not edit.\n` +
      `// Row: [model, ratedHp, displacementL, cylinders, transmission, gears, drive F|R|4, cityLabMpg, highwayLabMpg]\n` +
      `// ratedHp 0: EPA lists no believable rating. displacementL 0: battery or fuel-cell car.\n` +
      `// Lab mpg: median raw city (FTP) and highway (HWY) test result on gasoline or diesel, 0 if none; not the window-sticker figure.\n` +
      `export const TCL = ${JSON.stringify({ year, source: files.get(year), makes })};\n`;
    await writeFile(path.join(OUT, `${year}.js`), body);
    index.push(year);
    console.log(`${year}: ${count} configurations, ${Object.keys(makes).length} makes, ${Math.round(body.length / 1024)} KB`);
  }
  console.log(`Wrote ${index.length} files to ${path.relative(ROOT, OUT)}`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
