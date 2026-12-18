#!/usr/bin/env node
/**
 * Builds site-concierge/data/photos-by-year.js: photos of the models that have sample listings,
 * by model year, so listings of one model do not all show the same picture.
 *
 *   npm run build:year-photos      # about an hour the first time; answers are kept in .cache/, so it can be stopped and resumed
 *
 * Many Commons files are named "2019 Honda CR-V EX, front 5.1.19.jpg". This reads the file names
 * on each model's Wikipedia article (50 articles a request; the articles come from data/photos.js and
 * photos-more.js, so run it after those builders) and, for the years and brands with the most
 * listings, all Commons files whose name starts with "2019 Honda". It keeps the ones that start with a year and name
 * the model, and takes a few per model year. Only freely licensed files. Wikimedia allows a script
 * without contact details 10 requests a minute, so requests run one at a time, 6.5 seconds apart.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { VehicleResearch } from "../packages/agentic-claim-audit/src/vehicle-research.js";
import { buyerCars } from "../site-concierge/buyer/demo.js";
import { CATALOG } from "../site-concierge/data/catalog.js";
import { PHOTOS } from "../site-concierge/data/photos.js";
import { MORE_PHOTOS } from "../site-concierge/data/photos-more.js";

const OUT = new URL("../site-concierge/data/photos-by-year.js", import.meta.url);
const CACHE_DIR = new URL("../.cache/", import.meta.url);
const CACHE = new URL("year-photos.json", CACHE_DIR);
const HEADERS = { "User-Agent": "photo-builder/1.0 (static site build script)", Accept: "application/json" };
const FREE_LICENSE = /^(CC|Public domain|PD|CC0|GFDL|Attribution|FAL)/i;
// Year and brand pairs looked up on Commons, most listings first; "--brand-years=40" for fewer.
const BRAND_YEARS = Number(process.argv.find((a) => a.startsWith("--brand-years="))?.split("=")[1]) || 260;
const PER_YEAR = 4; // photos kept of one model year
// Not a plain view of the whole car from outside.
const SKIP = /interior|dash|cockpit|engine|motor\b|wheel|\brim|trunk|cargo area|seat|badge|logo|emblem|gauge|odometer|console|steering|head ?light|tail ?light|grille|detail|crash|wreck|damage|accident|burn|police|sheriff|ambulance|taxi|fire dep|nascar|race|racing|rally|drift|concept|prototype|toy|model car|diecast|chassis|cutaway|brochure|\bad\b|rear|back|behind|heck|\bside\b|underbody|monogram|plate|key|sign|limousine|hearse|\bMD\d|NHTSA|IIHS|powertrain|CrossCabriolet|\((?:KJ|KK)\b|[ )]02\.jpe?g$/i; // Cherokee KJ and KK are the US Liberty; '… 02.jpg' is mostly a rear view
const FRONT = /front/i;

const key = (make, model) => `${VehicleResearch.normalizeMake(make)}|${VehicleResearch.modelKey(model)}`;
const squash = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const plain = (html) => String(html || "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const cache = await readFile(CACHE, "utf8").then(JSON.parse).catch(() => ({ articles: {}, info: {} }));
cache.brandYears ??= {};
await mkdir(CACHE_DIR, { recursive: true });
const save = () => writeFile(CACHE, JSON.stringify(cache), "utf8");

const GAP_MS = 6500;
let last = 0;
async function api(host, params) {
  const q = new URLSearchParams({ action: "query", format: "json", formatversion: "2", ...params });
  for (let attempt = 1; ; attempt += 1) {
    await sleep(Math.max(0, last + GAP_MS - Date.now()));
    last = Date.now();
    let res;
    try {
      res = await fetch(`https://${host}/w/api.php?${q}`, { headers: HEADERS, signal: AbortSignal.timeout(30000) });
      if (res.ok) return await res.json(); // the connection can also drop while the answer arrives
    } catch (err) {
      res = { status: err.message };
    }
    if (attempt === 5) throw new Error(`${host} returned ${res.status}`);
    await sleep(Math.max(30, Number(res.headers?.get("retry-after")) || 0) * 1000);
  }
}

// What the listings need: model key → { make, model, years: Map(year → listings) }
const wanted = new Map();
for (const { claimed: { make, model, year } } of buyerCars) {
  const k = key(make, model);
  if (!wanted.has(k)) wanted.set(k, { make, model, years: new Map() });
  const { years } = wanted.get(k);
  years.set(year, (years.get(year) || 0) + 1);
}

// 1. File names on the models' articles.
const articleOf = (k) => (PHOTOS.photos[k] || MORE_PHOTOS[k])?.[4];
const articles = [...new Set([...wanted.keys()].map(articleOf).filter(Boolean))].sort().filter((a) => !cache.articles[a]);
for (let i = 0; i < articles.length; i += 50) {
  const chunk = articles.slice(i, i + 50);
  const pages = new Map();
  const renamed = new Map();
  let next = {};
  do {
    const data = await api("en.wikipedia.org", { prop: "images", redirects: "1", imlimit: "500", titles: chunk.join("|"), ...next });
    for (const r of [...(data.query?.normalized || []), ...(data.query?.redirects || [])]) renamed.set(r.from, r.to);
    for (const p of data.query?.pages || []) pages.set(p.title, [...(pages.get(p.title) || []), ...(p.images || []).map((x) => x.title.slice(5).replace(/ /g, "_"))]);
    next = data.continue;
  } while (next);
  for (const a of chunk) {
    let t = a;
    for (let n = 0; n < 3 && renamed.has(t); n += 1) t = renamed.get(t);
    cache.articles[a] = (pages.get(t) || []).filter((n) => /\.jpe?g$/i.test(n));
  }
  await save();
  console.log(`Articles: ${Math.min(i + 50, articles.length)} of ${articles.length}`);
}

// 1b. Commons files named "2019 Honda …".
const pairs = new Map();
for (const { claimed: { make, year } } of buyerCars) pairs.set(`${year} ${make}`, (pairs.get(`${year} ${make}`) || 0) + 1);
const brandYears = [...pairs].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, BRAND_YEARS).map(([p]) => p);
let asked = 0;
for (const prefix of brandYears) {
  if (cache.brandYears[prefix]) continue;
  const names = [];
  let next = {};
  do {
    const data = await api("commons.wikimedia.org", { list: "allimages", aisort: "name", aiprefix: prefix, aiprop: "", ailimit: "500", ...next });
    names.push(...(data.query?.allimages || []).map((i) => i.name));
    next = data.continue;
  } while (next && names.length < 2000);
  cache.brandYears[prefix] = names.filter((n) => /\.jpe?g$/i.test(n));
  asked += 1;
  if (asked % 10 === 0) { await save(); console.log(`Brand years: ${asked}, ${prefix}: ${names.length} files`); }
}
await save();

// 2. Which model a name shows: the longest catalog or listing name the words after the brand start with.
const modelsOf = new Map();
for (const m of wanted.values()) {
  const make = VehicleResearch.normalizeMake(m.make);
  if (!modelsOf.has(m.make)) {
    const names = (CATALOG.makes[make] || []).map(([n]) => n);
    for (const w of wanted.values()) if (w.make === m.make) names.push(w.model);
    modelsOf.set(m.make, [...new Set(names)].map((n) => [squash(n), key(m.make, n)]).filter(([s]) => s).sort((a, b) => b[0].length - a[0].length));
  }
}
function modelIn(make, rest) {
  let words = rest.replace(/_/g, " ");
  if (make === "Mercedes-Benz") words = words.replace(/^([A-Z]{1,3})[\s-]?\d{2,3}\w*/, "$1-Class ");
  // Compare at word ends only, so "Q5" is not found in "Q50".
  const parts = words.split(/[\s,()]+/).filter(Boolean);
  for (let n = Math.min(4, parts.length); n > 0; n -= 1) {
    const text = squash(parts.slice(0, n).join(""));
    const hit = modelsOf.get(make).find(([s]) => s === text);
    if (hit) return hit[1];
  }
  return null;
}

const candidates = new Map(); // "key|from|to" → names
for (const [k, { make, years }] of wanted) {
  const oldest = Math.min(...years.keys());
  const named = brandYears.filter((p) => p.slice(5) === make).flatMap((p) => cache.brandYears[p]);
  for (const name of new Set([...(cache.articles[articleOf(k)] || []), ...named])) {
    const words = name.replace(/_/g, " ");
    const m = words.match(/^((?:19|20)\d\d)(?:\s?[-–]\s?((?:20)?\d\d))? (.+)$/);
    if (!m) continue;
    const brand = [make, make.split("-")[0]].find((b) => m[3].toLowerCase().startsWith(b.toLowerCase() + " "));
    if (!brand) continue;
    const rest = m[3].slice(brand.length + 1);
    if (SKIP.test(rest) || modelIn(make, rest) !== k) continue;
    const from = Number(m[1]);
    const to = m[2] ? Number(m[2].length === 2 ? "20" + m[2] : m[2]) : from;
    // A 1965 Giulia is no picture of a 2017 one.
    if (to < from || to - from > 8 || to < oldest - 4) continue;
    const id = `${k}|${from}|${to}`;
    candidates.set(id, [...(candidates.get(id) || []), name]);
  }
}
const picks = new Map();
for (const [id, names] of candidates) {
  names.sort((a, b) => FRONT.test(b) - FRONT.test(a) || a.localeCompare(b));
  // "… (1).jpg" and "… (2).jpg", or the same name with another date, are often the same car: spread out.
  const seen = new Set();
  const stem = (n) => n.replace(/\.[^.]*$/, "").replace(/[\d\W_]+$/, "").replace(/front.*$/i, "").slice(0, 40);
  const fresh = names.filter((n) => !seen.has(stem(n)) && seen.add(stem(n)));
  picks.set(id, [...fresh, ...names.filter((n) => !fresh.includes(n))].slice(0, PER_YEAR));
}

// 3. Author, license and size.
const files = [...new Set([...picks.values()].flat())].filter((f) => !cache.info[f]);
for (let i = 0; i < files.length; i += 50) {
  const chunk = files.slice(i, i + 50);
  const data = await api("commons.wikimedia.org", { prop: "imageinfo", iiprop: "url|size|extmetadata", iiextmetadatafilter: "Artist|LicenseShortName", titles: chunk.map((f) => `File:${f}`).join("|") });
  for (const page of data.query?.pages || []) {
    const ii = page.imageinfo?.[0];
    if (!ii) continue;
    const path = ii.url.match(/commons\/(\w\/\w\w)\//)?.[1];
    cache.info[page.title.slice(5).replace(/ /g, "_")] = [path, ii.width, ii.height, plain(ii.extmetadata?.Artist?.value) || "Unknown author", plain(ii.extmetadata?.LicenseShortName?.value)];
  }
  await save();
  console.log(`Files: ${Math.min(i + 50, files.length)} of ${files.length}`);
}

// 4. Write: model key → [[from year, to year, path, file, credit index], …]
const credits = [];
const creditIndex = new Map();
const out = {};
let count = 0;
for (const [id, names] of [...picks].sort(([a], [b]) => a.localeCompare(b))) {
  const [make, model, from, to] = id.split("|");
  for (const file of names) {
    const [path, width, height, author, license] = cache.info[file] || [];
    if (!path || width < 400 || width / height < 1.1 || width / height > 2.4 || !FREE_LICENSE.test(license)) continue;
    const credit = `${author}|${license}`;
    if (!creditIndex.has(credit)) creditIndex.set(credit, credits.push([author, license]) - 1);
    (out[`${make}|${model}`] ??= []).push([Number(from), Number(to), path, file, creditIndex.get(credit)]);
    count += 1;
  }
}
await writeFile(OUT, `/**\n * Generated by tools/build_year_photos.mjs on ${new Date().toISOString().slice(0, 10)}. Do not edit by hand.\n` +
  ` * ${count} freely licensed Wikimedia Commons photos of ${Object.keys(out).length} models, by the model year in the file name.\n` +
  ` * photos: model → [from model year, to model year, folder, Commons file, index in credits]; credits: [author, license].\n */\n` +
  `export const YEAR_PHOTOS = {"credits":${JSON.stringify(credits)},\n"photos":${JSON.stringify(out).replace(/\]\],"/g, ']],\n"')}};\n`, "utf8");

let exact = 0;
for (const { claimed: c } of buyerCars) if (out[key(c.make, c.model)]?.some(([a, b]) => a <= c.year && c.year <= b)) exact += 1;
console.log(`Wrote data/photos-by-year.js: ${count} photos, ${Object.keys(out).length} of ${wanted.size} models; ${exact} of ${buyerCars.length} listings have one of their own model year.`);
