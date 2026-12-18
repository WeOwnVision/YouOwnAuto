#!/usr/bin/env node
/**
 * Builds site-concierge/data/photos-more.js: photos for the models that have sample listings but
 * no photo in data/photos.js (its builder only accepts an article named exactly like the model).
 * Here the article, or the Commons file where the article's lead image shows another car, is
 * chosen by hand below. Same row format and same rule: only freely licensed Commons files.
 *
 *   npm run build:more-photos      # under a minute, about ten requests
 *
 * Run after build:photos. Models that still have no photo are printed at the end.
 */
import { writeFile } from "node:fs/promises";
import { VehicleResearch } from "../packages/agentic-claim-audit/src/vehicle-research.js";
import { buyerCars } from "../site-concierge/buyer/demo.js";
import { PHOTOS } from "../site-concierge/data/photos.js";

const OUT = new URL("../site-concierge/data/photos-more.js", import.meta.url);
const HEADERS = { "User-Agent": "photo-builder/1.0 (static site build script)", Accept: "application/json" };
const FREE_LICENSE = /^(CC|Public domain|PD|CC0|GFDL|Attribution|FAL)/i;
const key = (make, model) => `${VehicleResearch.normalizeMake(make)}|${VehicleResearch.modelKey(model)}`;

// Model → English Wikipedia article, where the article is not simply "Brand Model".
const ARTICLES = {
  "Acura|Integra": "Acura Integra (2023)", "Audi|A8 L": "Audi A8", "Audi|A8 L e": "Audi A8", "Audi|A8 e": "Audi A8", "Audi|A7 e": "Audi A7",
  "Audi|Q5 e": "Audi Q5", "Audi|SQ6": "Audi Q6 e-tron", "Audi|S7": "Audi A7", "Audi|RS 7": "Audi RS 7", "Audi|RS 5": "Audi RS 5",
  "Audi|RS 6 Avant": "Audi RS 6", "Audi|RS Q8": "Audi Q8", "Audi|S e-tron GT": "Audi e-tron GT", "Audi|allroad": "Audi A6 allroad quattro",
  "BMW|i5": "BMW 5 Series (G60)", "BMW|i7": "BMW 7 Series (G70)", "BMW|M8": "BMW M8", "BMW|M3Ci": "BMW M3", "BMW|Alpina B8": "BMW 8 Series (G15)", "BMW|Alpina": "BMW 7 Series",
  "Chevrolet|Blazer": "Chevrolet Blazer (crossover)", "Chevrolet|Trailblazer": "Chevrolet Trailblazer (crossover)", "Chevrolet|Silverado HD": "Chevrolet Silverado",
  "Chevrolet|Silverado LTD": "Chevrolet Silverado", "Chevrolet|Silverado LD": "Chevrolet Silverado", "Chevrolet|Suburban HD": "Chevrolet Suburban",
  "Chevrolet|Geo Prizm": "Geo Prizm", "Chevrolet|Metro": "Geo Metro", "Chevrolet|Tracker": "Geo Tracker", "Chevrolet|Cruze Limited": "Chevrolet Cruze",
  "Chevrolet|Malibu Limited": "Chevrolet Malibu", "Chevrolet|Traverse Limited": "Chevrolet Traverse", "Chevrolet|C/K Pickup": "Chevrolet C/K (fourth generation)",
  "Chevrolet|Astro Van": "Chevrolet Astro", "Chevrolet|S-10 Pickup": "Chevrolet S-10", "Chrysler|Pacifica": "Chrysler Pacifica (minivan)", "Chrysler|300C": "Chrysler 300",
  "Dodge|Grand Caravan": "Dodge Caravan", "Dodge|Caravan/Grand Caravan": "Dodge Caravan", "Dodge|Ram": "Ram pickup", "Dodge|Charger": "Dodge Charger (2005)",
  "FIAT|500": "Fiat 500 (2007)", "FIAT|500e": "Fiat 500 (2007)", "FIAT|500L": "Fiat 500L", "FIAT|124 Spider": "Fiat 124 Spider (2016)",
  "Ford|Expedition MAX": "Ford Expedition", "Ford|Expedition EL": "Ford Expedition", "Ford|F-350": "Ford Super Duty", "Ford|F-150 Heritage": "Ford F-Series (tenth generation)",
  "Ford|Maverick": "Ford Maverick (2022)", "Ford|Ranger": "Ford Ranger (Americas)", "Ford|Explorer Sport": "Ford Explorer", "Ford|Escort": "Ford Escort (North America)", "Ford|Fusion": "Ford Fusion (Americas)",
  "GMC|Yukon XL": "Chevrolet Suburban", "GMC|Hummer EV Pickup": "GMC Hummer EV", "GMC|Hummer EV SUV": "GMC Hummer EV", "GMC|Safari": "Chevrolet Astro", "GMC|Jimmy Utility": "GMC Jimmy", "GMC|Sierra HD": "GMC Sierra", "GMC|Sierra Limited": "GMC Sierra",
  "Honda|Odyssey": "Honda Odyssey (North America)", "Honda|Civic Type R": "Honda Civic Type R", "Hyundai|Ioniq 6 N": "Hyundai Ioniq 6", "Hyundai|Elantra N": "Hyundai Elantra",
  "Infiniti|Q70L": "Infiniti Q70", "Infiniti|M56": "Infiniti M", "Infiniti|I35": "Infiniti I", "Infiniti|I30": "Infiniti I",
  "Jaguar|XK": "Jaguar XK (X150)", "Jaguar|XK8": "Jaguar XK (X100)", "Jaguar|XJR": "Jaguar XJ (X308)", "Jaguar|S-Type": "Jaguar S-Type (1999)",
  "Jeep|Gladiator": "Jeep Gladiator (JT)", "Jeep|Grand Wagoneer": "Jeep Wagoneer (WS)", "Jeep|Grand Wagoneer L": "Jeep Wagoneer (WS)", "Jeep|Wagoneer L": "Jeep Wagoneer (WS)", "Jeep|Commander": "Jeep Commander (XK)",
  "Kia|Rondo": "Kia Carens", "Kia|Spectra": "Kia Spectra", "Land Rover|LR3": "Land Rover Discovery 3", "Land Rover|LR4": "Land Rover Discovery 4", "Land Rover|New Range Rover": "Range Rover",
  "Lexus|LC": "Lexus LC", "Lincoln|Zephyr": "Lincoln MKZ", "Maserati|Ghibli": "Maserati Ghibli (M157)", "Maserati|Granturismo": "Maserati GranTurismo", "Maserati|Grancabrio": "Maserati GranTurismo",
  "Mazda|Mazda5": "Mazda5", "Mercedes-Benz|CLE": "Mercedes-Benz CLE", "Mercedes-Benz|EQE-Class SUV": "Mercedes-Benz EQE SUV", "Mercedes-Benz|EQE-Class Sedan": "Mercedes-Benz EQE",
  "Mercedes-Benz|EQS-Class SUV": "Mercedes-Benz EQS SUV", "Mercedes-Benz|EQS-Class Sedan": "Mercedes-Benz EQS", "Mercedes-Benz|EQB-Class": "Mercedes-Benz EQB", "Mercedes-Benz|SLC-Class": "Mercedes-Benz SLK-Class",
  "MINI|Clubman": "Mini Clubman (2007)", "MINI|Cooper Convertible": "Mini Hatch", "MINI|Hardtop": "Mini Hatch", "MINI|Paceman": "Mini Paceman", "MINI|Cooper Coupe": "Mini Coupé and Roadster", "MINI|Cooper Roadster": "Mini Coupé and Roadster",
  "Mitsubishi|Outlander Sport": "Mitsubishi ASX", "Mitsubishi|Mirage G4": "Mitsubishi Attrage", "Mitsubishi|Lancer SportBack": "Mitsubishi Lancer",
  "Nissan|Frontier": "Nissan Frontier", "Nissan|Ariya MPV": "Nissan Ariya", "Nissan|Ariya Hatchback": "Nissan Ariya", "Nissan|Kicks MPV": "Nissan Kicks", "Nissan|Rogue Select": "Nissan Rogue",
  "Polestar|Polestar 2": "Polestar 2", "smart|smart": "Smart Fortwo", "Subaru|XV CrossTrek": "Subaru Crosstrek",
  "Toyota|Scion FR-S": "Toyota 86", "Toyota|Scion iA": "Mazda2", "Toyota|Yaris iA": "Mazda2", "Toyota|Scion iM": "Toyota Corolla (E180)", "Toyota|Scion iQ": "Toyota iQ", "Toyota|bZ": "Toyota bZ4X",
  "Volkswagen|GTI": "Volkswagen Golf GTI", "Volkswagen|R32": "Volkswagen Golf Mk5", "Volkswagen|Golf SportWagen": "Volkswagen Golf Mk7", "Volkswagen|Jetta GLI": "Volkswagen Jetta", "Volkswagen|Jetta Wagon": "Volkswagen Jetta",
  "Volkswagen|Tiguan Limited": "Volkswagen Tiguan", "Volkswagen|EuroVan": "Volkswagen Transporter (T4)", "Volvo|V90CC": "Volvo V90", "Volvo|V60CC": "Volvo V60", "Volvo|S60CC": "Volvo S60", "Volvo|EX30 CC": "Volvo EX30", "Volvo|C70 / C30": "Volvo C70",
};

// Model → Commons file, where the article's lead image shows another brand, model or era.
const FILES = {
  "Buick|Verano": "2014 Buick Verano, Front Left, 09-27-2020.jpg",
  "GMC|Hummer EV Pickup": "2024 GMC Hummer EV Pickup 2X 4WD Sport Package in Meteorite Metallic, front left, 2024-03-31.jpg",
  "Nissan|Versa": "2021 Nissan Versa S, Front Left, 04-11-2021.jpg",
  "Volkswagen|GTI": "2015 Volkswagen GTI, Front Left, 09-26-2021.jpg",
  "Audi|RS 7": "Audi RS7 C8 at IAA 2019 IMG 0307.jpg",
  "Audi|S7": "Audi S7 (2017) (33533747615).jpg",
  "Audi|RS Q8": "Audi RSQ8 IMG 4308.jpg",
  "Audi|RS 5": "Audi RS5 Coupé 8T IMG 3026.jpg",
  "Audi|allroad": "Audi allroad quattro 2.5 TDI (C5, Facelift) – Frontansicht, 3. Juli 2011, Essen.jpg",
  "BMW|i3": "2018 BMW i3 facelift (1).jpg",
  "BMW|M6": "2012 BMW M6 (F13) coupe (2018-11-27) 01.jpg",
  "BMW|M3Ci": "2004 BMW 325Ci (E46 MY04) coupe (2015-07-24) 01 (cropped).jpg",
  "Buick|Cascada": "2016 Buick Cascada Premium.jpg",
  "Chevrolet|Sonic": "2019 Chevrolet Sonic RS in \"Shock\", front left.jpg",
  "Chrysler|Aspen": "07-Chrysler-Aspen.jpg",
  "Chrysler|Intrepid": "2001 Chrysler Intrepid SE in Red, front left, 2025-06-21.jpg",
  "Dodge|Charger": "2015 Dodge Charger SRT 392 with Scat Pack (cropped).JPG",
  "Ford|F-350": "2023 Ford F-350 Super Duty front view.jpg",
  "GMC|Sierra": "2019 GMC Sierra AT4 5.3L V8, front 12.31.19.jpg",
  "GMC|Sierra Limited": "2018 GMC Sierra Denali HD Duramax Crew Cab in Dark Slate Metallic, front left.jpg",
  "GMC|Sierra HD": "2020 GMC Sierra 2500 Denali HD, Duramax 6.6L, front 2.1.20.jpg",
  "GMC|Yukon": "2021 GMC Yukon Denali in Hunter Metallic, front left.jpg",
  "GMC|Yukon XL": "2021 GMC Yukon XL SLT, front 9.24.20.jpg",
  "GMC|Canyon": "2022 GMC Canyon Elevation, front 4.4.23.jpg",
  "GMC|Sonoma": "98-03 GMC Sonoma.jpg",
  "GMC|Safari": "2nd GMC Safari -- 06-24-2011.jpg",
  "GMC|Jimmy Utility": "95-97 GMC Jimmy.jpg",
  "GMC|Suburban": "1995 GMC Suburban 1500 4x4 in Atlantic Blue Metallic, front left.jpg",
  "Hyundai|Elantra N": "2022 Hyundai Elantra N in Fiery Red, Front Left, 04-18-2022.jpg",
  "Hyundai|Entourage": "2007 Hyundai Entourage GLS 3.8L front 6.15.18.jpg",
  "Hyundai|Ioniq 6 N": "Hyundai IONIQ 6 N CE1 N Performance Blue Pearl (5).jpg",
  "Infiniti|I30": "2nd-Infiniti-I30.jpg",
  "Infiniti|I35": "'02-'04 Infiniti I35.JPG",
  "Infiniti|Q60": "2017 Infiniti Q60 (V37) front 4.24.18.jpg",
  "Infiniti|QX4": "'01-'03 Infiniti QX4.JPG",
  "Jaguar|E-PACE": "2022 Jaguar E-Pace P250 SE front left.jpg",
  "Jaguar|F-TYPE": "2017 Jaguar F-Type V6 R-Dynamic Automatic 3.0 Front.jpg",
  "Kia|Spectra": "2007-2009 Kia Spectra sedan -- 03-21-2012.JPG",
  "Land Rover|LR3": "2004 Land Rover Discovery 3 TDV6 HSE 2.7 Front.jpg",
  "Land Rover|LR4": "2012 Land Rover Discovery 4 (L319 MY12) TDV6 wagon (2015-08-07) 01.jpg",
  "Lincoln|Zephyr": "06ZephyrExt.jpg",
  "Maserati|Grancabrio": "Maserati GranCabrio Sport, Melbourne IMS 2011 (cropped).jpg",
  "MINI|Cooper Convertible": "2018 Mini Cooper Convertible facelift 1.5 Front.jpg",
  "MINI|Cooper Roadster": "2014 MINI Cooper Roadster S.png",
  "Mitsubishi|Mirage G4": "2021 Mitsubishi Mirage G4 ES in Starlight Silver Metallic, front left.jpg",
  "Mitsubishi|Lancer SportBack": "2011 Mitsubishi Lancer (CJ MY11) SX Sportback hatchback (2011-04-22).jpg",
  "Subaru|BRZ": "2018 Subaru BRZ SE LUX Automatic 2.0.jpg",
  "Subaru|Solterra": "2026 Subaru Solterra Premium, front left, 03-15-2026.jpg",
  "Subaru|Trailseeker": "2026 Subaru Trailseeker (Prototype) at the 2025 NYC Auto Show.jpg",
  "Subaru|Uncharted": "Subaru Uncharted Auto Zuerich 2025 DSC 3071.jpg",
  "Toyota|Scion FR-S": "Scion FRS 2012 Toyotafest-100-7 (2).jpg",
  "Toyota|Scion iA": "2016 Scion iA (North America).jpg",
  "Toyota|Yaris iA": "2017 Toyota Yaris iA sedan in Blue, front left.jpg",
  "Toyota|Scion iM": "2016 Scion iM in Spring Green, front right, 2024-10-04.jpg",
  "Toyota|Scion iQ": "2012 Scion iQ -- NHTSA 2.JPG",
  "Volkswagen|R32": "2008 Volkswagen Golf R32 Front.jpg",
  "Volkswagen|Jetta GLI": "Volkswagen Jetta VII GLI IMG 3138.jpg",
  "Volkswagen|Golf SportWagen": "2015 Volkswagen Golf Sportwagen TDI, Front Left, 11-21-2021.jpg",
  "Volvo|V40": "1998 Volvo V40 CD 2.0 Front.jpg",
  "Volvo|XC70": "2008 Volvo XC70 in Seashell Metallic, front left, 03-25-2023.jpg",
  "Volvo|V60CC": "2019 Volvo V60 Cross Country D4 Automatic AWD Front.jpg",
  "Volvo|V90CC": "Volvo V90 Cross Country IMG 3500.jpg",
  "Volvo|S60CC": "Volvo S60 Cross Country fl.jpg",
  "BMW|323iC": "2004 BMW 325Ci (E46 MY04) coupe (2015-07-24) 01 (cropped).jpg",
  "BMW|323is": "2004 BMW 325Ci (E46 MY04) coupe (2015-07-24) 01 (cropped).jpg",
  "BMW|325Ci": "2004 BMW 325Ci (E46 MY04) coupe (2015-07-24) 01 (cropped).jpg",
  "BMW|328Ci": "2004 BMW 325Ci (E46 MY04) coupe (2015-07-24) 01 (cropped).jpg",
  "BMW|328iC": "2004 BMW 325Ci (E46 MY04) coupe (2015-07-24) 01 (cropped).jpg",
  "BMW|328iS": "2004 BMW 325Ci (E46 MY04) coupe (2015-07-24) 01 (cropped).jpg",
  "BMW|330Ci": "2004 BMW 325Ci (E46 MY04) coupe (2015-07-24) 01 (cropped).jpg",
  "BMW|335i": "2006-2010 BMW 335i (E92) coupe (2011-07-17) 02.jpg",
  "BMW|335is": "2006-2010 BMW 335i (E92) coupe (2011-07-17) 02.jpg",
  "BMW|335xi": "2006-2010 BMW 335i (E92) coupe (2011-07-17) 02.jpg",
  "BMW|328d": "2013 BMW 328i (F30) M Sport sedan (2018-11-02) 02.jpg",
  "BMW|328xi": "2013 BMW 328i (F30) M Sport sedan (2018-11-02) 02.jpg",
  "BMW|335d": "2013 BMW 328i (F30) M Sport sedan (2018-11-02) 02.jpg",
  "BMW|340i": "2013 BMW 328i (F30) M Sport sedan (2018-11-02) 02.jpg",
  "BMW|ActiveHybrid 3": "2013 BMW 328i (F30) M Sport sedan (2018-11-02) 02.jpg",
  "BMW|330e": "2018 BMW 330e M Sport Shadow Edition 2.0 Front.jpg",
  "BMW|525xi": "2008 BMW 528i -- NHTSA 01 (cropped).jpg",
  "BMW|528xi": "2008 BMW 528i -- NHTSA 01 (cropped).jpg",
  "BMW|530xi": "2008 BMW 528i -- NHTSA 01 (cropped).jpg",
  "BMW|535xi": "2008 BMW 528i -- NHTSA 01 (cropped).jpg",
  "BMW|545i": "2008 BMW 528i -- NHTSA 01 (cropped).jpg",
  "BMW|550i": "BMW 550i (F10) – Frontansicht (2), 17. Juli 2011, Mettmann.jpg",
  "BMW|ActiveHybrid 5": "2013 BMW ActiveHybrid 5.jpg",
  "BMW|525iA": "BMW E39 LCI 530i Titanium Silver (1).jpg",
  "BMW|530iA": "BMW E39 LCI 530i Titanium Silver (1).jpg",
  "BMW|540iA": "BMW E39 LCI 530i Titanium Silver (1).jpg",
  "BMW|745i": "BMW 745i 2 -- 04-22-2010.jpg",
  "BMW|745Li": "BMW 745i 2 -- 04-22-2010.jpg",
  "BMW|760Li": "BMW 745i 2 -- 04-22-2010.jpg",
  "BMW|740Li": "2008-2011 BMW 740Li (F02) sedan (2017-11-28) 02.jpg",
  "BMW|750Li": "2008-2011 BMW 740Li (F02) sedan (2017-11-28) 02.jpg",
  "BMW|750xi": "2008-2011 BMW 740Li (F02) sedan (2017-11-28) 02.jpg",
  "BMW|750Lxi": "2008-2011 BMW 740Li (F02) sedan (2017-11-28) 02.jpg",
  "BMW|ActiveHybrid 7": "BMW ActiveHybrid 7 L (F02) – Frontansicht, 26. Juni 2011, Ratingen.jpg",
  "BMW|750i, B7": "BMW Alpina B7 BiTurbo Limousine Long.jpg",
  "BMW|750i, Alpina B7": "BMW Alpina B7 BiTurbo Limousine Long.jpg",
  "BMW|750Li, Alpina B7": "BMW Alpina B7 BiTurbo Limousine Long.jpg",
  "BMW|750Lxi, Alpina B7": "BMW Alpina B7 BiTurbo Limousine Long.jpg",
  "BMW|750xi, Alpina B7": "BMW Alpina B7 BiTurbo Limousine Long.jpg",
  "BMW|Alpina": "BMW Alpina B7 BiTurbo Limousine Long.jpg",
  "BMW|645Ci": "2008 BMW 650i (E63 MY08) coupe (2015-07-16) 01.jpg",
  "BMW|645i": "2008 BMW 650i (E63 MY08) coupe (2015-07-16) 01.jpg",
  "BMW|650xi": "2008 BMW 650i (E63 MY08) coupe (2015-07-16) 01.jpg",
  "BMW|640i": "BMW F13 650i xDrive Coupé Individual IAA 2011.JPG",
  "BMW|640xi": "BMW F13 650i xDrive Coupé Individual IAA 2011.JPG",
  "BMW|650i, B6": "BMW F13 650i xDrive Coupé Individual IAA 2011.JPG",
  "BMW|650i, Alpina B6": "BMW F13 650i xDrive Coupé Individual IAA 2011.JPG",
};

/** "BMW 335i" and "BMW M340i" are versions of the 3 Series. */
function bmwArticle(model) {
  const digit = model.match(/^(?:M)?(\d)\d\d/)?.[1] || model.match(/^ActiveHybrid (\d)/)?.[1];
  return digit ? `BMW ${digit} Series` : null;
}

function articleFor(make, model) {
  return ARTICLES[`${make}|${model}`] || (make === "BMW" && bmwArticle(model)) ||
    (VehicleResearch.modelKey(model).startsWith(VehicleResearch.modelKey(make)) ? model : `${make} ${model}`);
}

async function api(host, params) {
  const q = new URLSearchParams({ action: "query", format: "json", formatversion: "2", ...params });
  for (let attempt = 1; ; attempt += 1) {
    const res = await fetch(`https://${host}/w/api.php?${q}`, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
    if (res.ok) return (await res.json()).query || {};
    if (attempt === 3) throw new Error(`${host} returned ${res.status}`);
    await new Promise((r) => setTimeout(r, 5000 * attempt));
  }
}

const chunks = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
const plain = (html) => String(html || "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
/** Title asked for → title answered, through MediaWiki's normalized and redirect lists. */
function resolver(query) {
  const next = new Map([...(query.normalized || []), ...(query.redirects || [])].map((r) => [r.from, r.to]));
  return (title) => { let t = title; for (let i = 0; i < 4 && next.has(t); i += 1) t = next.get(t); return t; };
}

const missing = new Map();
for (const { claimed: { make, model } } of buyerCars) {
  const k = key(make, model);
  if (!PHOTOS.photos[k]) missing.set(k, { make, model, count: (missing.get(k)?.count || 0) + 1 });
}

const lead = new Map(); // article asked for → { file, article }
for (const titles of chunks([...new Set([...missing.values()].map((m) => articleFor(m.make, m.model)))], 50)) {
  const query = await api("en.wikipedia.org", { redirects: "1", prop: "pageimages", piprop: "name", pilicense: "free", pilimit: "50", titles: titles.join("|") });
  const resolve = resolver(query);
  const pages = new Map((query.pages || []).map((p) => [p.title, p]));
  for (const title of titles) {
    const page = pages.get(resolve(title));
    if (page?.pageimage) lead.set(title, { file: page.pageimage, article: page.title });
  }
}

const picks = new Map();
for (const [k, m] of missing) {
  const article = articleFor(m.make, m.model);
  const hit = lead.get(article);
  const file = FILES[`${m.make}|${m.model}`] || hit?.file;
  if (file) picks.set(k, { file: file.replace(/_/g, " "), article: hit?.article || article });
}

const info = new Map();
for (const files of chunks([...new Set([...picks.values()].map((p) => p.file))], 50)) {
  const query = await api("commons.wikimedia.org", {
    prop: "imageinfo", iiprop: "url|mime|extmetadata", iiurlwidth: "330", iiextmetadatafilter: "Artist|LicenseShortName", titles: files.map((f) => `File:${f}`).join("|"),
  });
  const resolve = resolver(query);
  const pages = new Map((query.pages || []).map((p) => [p.title, p]));
  for (const file of files) info.set(file, pages.get(resolve(`File:${file}`))?.imageinfo?.[0]);
}

const photos = {};
const without = [];
for (const [k, m] of [...missing].sort(([a], [b]) => a.localeCompare(b))) {
  const pick = picks.get(k);
  const ii = pick && info.get(pick.file);
  const license = plain(ii?.extmetadata?.LicenseShortName?.value);
  if (!ii?.thumburl || !/^image\/(jpeg|png|webp)$/.test(ii.mime) || !FREE_LICENSE.test(license)) {
    without.push(`${m.make} ${m.model} (${m.count})`);
    continue;
  }
  const url = ii.thumburl.replace(/\?.*$/, "").replace("://thumb.wikimedia.org/", "://upload.wikimedia.org/");
  photos[k] = [url, pick.file.replace(/ /g, "_"), plain(ii.extmetadata?.Artist?.value) || "Unknown author", license, pick.article];
}

await writeFile(OUT, `/**\n * Generated by tools/build_more_photos.mjs on ${new Date().toISOString().slice(0, 10)}. Do not edit by hand.\n` +
  ` * ${Object.keys(photos).length} models that data/photos.js has no photo for. Same rows: [image URL, Commons file, author, license, Wikipedia article].\n */\n` +
  `export const MORE_PHOTOS = ${JSON.stringify(photos).replace(/\],"/g, '],\n"')};\n`, "utf8");
console.log(`Wrote data/photos-more.js: ${Object.keys(photos).length} of ${missing.size} models.`);
if (without.length) console.log(`No photo: ${without.join(", ")}`);
