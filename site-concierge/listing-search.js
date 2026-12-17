/**
 * Agent tools over the synthetic used-car listings (buyer/demo.js):
 *
 *   searchListings(args, cars)  many cars, short rows: filter, sort, page, plus a summary of all matches
 *   getListing(args, cars)      one car, full record: VIN, every repainted or replaced panel, engine,
 *                               and how its price compares with the same model in neighbouring years
 *
 * Pure functions over a car list, so tests can call them without a page. They return only what the
 * seller states (claimed drivetrain, damage record, engine). The audit demo's hidden drivetrain
 * outcome is never on a car object and is never read here.
 */
import { LEVELS, PARTS, PART_LABELS } from "./buyer/damage.js";

export const BODY_STYLES = ["SUV", "SEDAN", "HATCHBACK", "COUPE", "CONVERTIBLE", "WAGON", "PICKUP", "MINIVAN"];
export const DRIVETRAINS = ["FWD", "RWD", "AWD", "4WD"];
export const FUELS = ["Gasoline", "Hybrid", "Plug-in hybrid", "Electric"];
export const SORTS = ["recommended", "price_asc", "price_desc", "year_desc", "mileage_asc", "mpg_desc"];
const DEFAULT_LIMIT = 8;
const MAX_LIMIT = 20;
const NOTE = "Synthetic hackathon sample listings from a fictional dealer, not real cars for sale. Drivetrain, engine and damage are what the seller states.";

const MAKE_ALIASES = { chevy: "chevrolet", vw: "volkswagen", benz: "mercedesbenz", mercedes: "mercedesbenz" };
const norm = (s) => String(s ?? "").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]/g, "");
const median = (sorted) => (sorted.length ? sorted[Math.floor(sorted.length / 2)] : null);
const title = (c) => `${c.claimed.year} ${c.claimed.make} ${c.claimed.model}`;
const state = (c) => c.city.split(", ").at(-1);
const listingUrl = (id) => `./listing.html?id=${encodeURIComponent(id)}`;
const int = (v) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Math.round(Number(v)) : null);

/** Same model name, or one written with extra words ("Silverado 1500" for "Silverado"). */
function sameModel(carModel, asked) {
  const a = norm(carModel);
  const b = norm(asked);
  return a === b || (a.length >= 3 && b.startsWith(a)) || (b.length >= 3 && a.startsWith(b));
}

function panels(bodyWork = {}) {
  const repainted = PARTS.filter((p) => bodyWork[p] === "painted");
  const replaced = PARTS.filter((p) => bodyWork[p] === "replaced");
  return { repainted, replaced };
}

/** The short row a search returns for one car. */
function row(c) {
  const { repainted, replaced } = panels(c.bodyWork);
  return {
    id: c.id,
    title: title(c),
    year: c.claimed.year,
    make: c.claimed.make,
    model: c.claimed.model,
    bodyStyle: c.bodyStyle,
    price: c.askingPrice,
    mileage: c.mileage,
    city: c.city,
    claimedDrivetrain: c.claimed.drivetrain,
    engine: c.engine?.label || null,
    fuel: c.engine?.fuel || null,
    // Combined fuel economy of the engine: EPA lab tests through EPA's label equations.
    mpg: c.engine?.mpg?.combined || null,
    litersPer100km: c.engine?.mpg?.litersPer100km || null,
    damage: c.damageLevel,
    repaintedPanels: repainted.length,
    replacedPanels: replaced.length,
    url: listingUrl(c.id),
  };
}

/** Each active filter as a test, so a search can also say which one removed every car. */
function filters(args, cars = []) {
  const f = {};
  const q = norm(args.query);
  if (q) f.query = (c) => norm(`${c.claimed.make} ${c.claimed.model} ${c.claimed.year} ${c.city} ${c.engine?.label || ""} ${c.engine?.fuel || ""} ${c.id}`).includes(q);
  if (args.make) {
    const make = MAKE_ALIASES[norm(args.make)] || norm(args.make);
    // "Mercedes" finds Mercedes-Benz, "Land" does not stand alone (3 letters at least).
    f.make = (c) => norm(c.claimed.make) === make || (make.length >= 3 && norm(c.claimed.make).startsWith(make));
  }
  if (args.model) {
    // "RAV4" means the RAV4, not also the RAV4 Prime; a longer or shorter name is the fallback.
    const exact = cars.some((c) => norm(c.claimed.model) === norm(args.model));
    f.model = exact ? (c) => norm(c.claimed.model) === norm(args.model) : (c) => sameModel(c.claimed.model, args.model);
  }
  if (args.bodyStyle) f.bodyStyle = (c) => c.bodyStyle === String(args.bodyStyle).toUpperCase();
  const minYear = int(args.minYear), maxYear = int(args.maxYear);
  if (minYear !== null) f.minYear = (c) => c.claimed.year >= minYear;
  if (maxYear !== null) f.maxYear = (c) => c.claimed.year <= maxYear;
  const minPrice = int(args.minPrice), maxPrice = int(args.maxPrice), maxMileage = int(args.maxMileage), minMpg = int(args.minMpg);
  if (minPrice !== null) f.minPrice = (c) => c.askingPrice >= minPrice;
  if (maxPrice !== null) f.maxPrice = (c) => c.askingPrice <= maxPrice;
  if (maxMileage !== null) f.maxMileage = (c) => c.mileage <= maxMileage;
  if (minMpg !== null) f.minMpg = (c) => (c.engine?.mpg?.combined || 0) >= minMpg;
  if (args.drivetrain) {
    const drive = String(args.drivetrain).toUpperCase();
    f.drivetrain = (c) => c.claimed.drivetrain === drive;
  }
  if (args.fuel) f.fuel = (c) => norm(c.engine?.fuel) === norm(args.fuel);
  if (args.maxDamage) {
    const worst = LEVELS.indexOf(String(args.maxDamage).toLowerCase());
    if (worst >= 0) f.maxDamage = (c) => LEVELS.indexOf(c.damageLevel) <= worst;
  }
  if (args.state) f.state = (c) => state(c) === String(args.state).toUpperCase();
  return f;
}

// "recommended": newer and less driven first. 15,000 miles count as about one model year,
// a damage step as half a year; the cheaper car wins a tie.
const score = (c) => c.claimed.year - c.mileage / 15000 - LEVELS.indexOf(c.damageLevel) * 0.5;
const SORTERS = {
  recommended: (a, b) => score(b) - score(a) || a.askingPrice - b.askingPrice,
  price_asc: (a, b) => a.askingPrice - b.askingPrice || b.claimed.year - a.claimed.year,
  price_desc: (a, b) => b.askingPrice - a.askingPrice,
  year_desc: (a, b) => b.claimed.year - a.claimed.year || a.askingPrice - b.askingPrice,
  mileage_asc: (a, b) => a.mileage - b.mileage || a.askingPrice - b.askingPrice,
  // Cars without a figure (electric, or no EPA test) go last.
  mpg_desc: (a, b) => (b.engine?.mpg?.combined || 0) - (a.engine?.mpg?.combined || 0) || a.askingPrice - b.askingPrice,
};

/** Price, mileage and damage spread of all matches, and the models that appear most. */
function summarize(list) {
  const prices = list.map((c) => c.askingPrice).sort((a, b) => a - b);
  const miles = list.map((c) => c.mileage).sort((a, b) => a - b);
  const models = Object.entries(Object.groupBy(list, (c) => `${c.claimed.make} ${c.claimed.model}`))
    .map(([name, cars]) => ({ name, listings: cars.length }))
    .sort((a, b) => b.listings - a.listings || a.name.localeCompare(b.name))
    .slice(0, 8);
  const damage = Object.fromEntries(LEVELS.map((l) => [l, list.filter((c) => c.damageLevel === l).length]));
  return { price: { min: prices[0], median: median(prices), max: prices.at(-1) }, medianMileage: median(miles), damage, topModels: models };
}

/**
 * website_search_listings. Every filter is optional; all given filters must match.
 * @param {object} args see the action's inputSchema in site-actions.js
 * @param {Array} cars the listing objects (buyerCars)
 */
export function searchListings(args = {}, cars = []) {
  const active = filters(args, cars);
  const tests = Object.values(active);
  const matches = cars.filter((c) => tests.every((t) => t(c)));
  const sort = SORTS.includes(args.sort) ? args.sort : "price_asc";
  matches.sort(SORTERS[sort]);
  const limit = Math.min(MAX_LIMIT, Math.max(1, int(args.limit) ?? DEFAULT_LIMIT));
  const offset = Math.max(0, int(args.offset) ?? 0);
  const results = matches.slice(offset, offset + limit).map(row);
  const out = {
    ok: true,
    synthetic: true,
    note: NOTE,
    filters: Object.keys(active),
    sort,
    total: matches.length,
    offset,
    shown: results.length,
    more: offset + results.length < matches.length,
    results,
  };
  if (matches.length) out.summary = summarize(matches);
  else if (tests.length) {
    // Which single filter, if dropped, would bring cars back: lets the agent suggest what to relax.
    out.relax = Object.keys(active)
      .map((name) => ({ filter: name, matches: cars.filter((c) => Object.entries(active).every(([k, t]) => k === name || t(c))).length }))
      .filter((r) => r.matches)
      .sort((a, b) => b.matches - a.matches)
      .slice(0, 3);
    if (args.make && !cars.some(active.make)) out.reason = `No listings of the make "${args.make}".`;
    else if (args.model && !cars.some((c) => (!active.make || active.make(c)) && active.model(c))) {
      const pool = active.make ? cars.filter(active.make) : [];
      out.reason = `No listings of the model "${args.model}".`;
      if (pool.length) out.modelsOfMake = [...new Set(pool.map((c) => c.claimed.model))].sort().slice(0, 30);
    }
  }
  return out;
}

/**
 * website_get_listing: one car by id (from a search) or VIN.
 * Adds where its price stands among the same model's listings in the same and neighbouring model years.
 */
export function getListing(args = {}, cars = []) {
  const id = String(args.id || "").trim();
  const vin = String(args.vin || "").trim().toUpperCase();
  const c = cars.find((x) => (id && x.id.toUpperCase() === id.toUpperCase()) || (vin && x.vin === vin));
  if (!c) {
    return { ok: false, reason: `No sample listing with ${id ? `id "${id}"` : vin ? `VIN ${vin}` : "that id"}. Find one with website_search_listings first.` };
  }
  const { repainted, replaced } = panels(c.bodyWork);
  const siblings = cars.filter((x) => x.claimed.make === c.claimed.make && x.claimed.model === c.claimed.model);
  const sameYear = siblings.filter((x) => x.claimed.year === c.claimed.year);
  const near = siblings.filter((x) => Math.abs(x.claimed.year - c.claimed.year) <= 1);
  const prices = near.map((x) => x.askingPrice).sort((a, b) => a - b);
  const mid = median(prices);
  const cheaper = sameYear.filter((x) => x.id !== c.id && x.askingPrice < c.askingPrice)
    .sort((a, b) => a.askingPrice - b.askingPrice).slice(0, 3).map(row);
  return {
    ok: true,
    synthetic: true,
    note: NOTE,
    listing: {
      ...row(c),
      vin: c.vin,
      seller: "Lakefront Motors (fictional sample dealer)",
      engineDetail: c.engine ? { liters: c.engine.liters, cylinders: c.engine.cylinders, hp: c.engine.hp, transmission: c.engine.transmission, fuel: c.engine.fuel,
        fuelEconomy: c.engine.mpg ? { ...c.engine.mpg, note: "Estimate from EPA lab tests of this engine through EPA's label equations; usually within 1-2 mpg of the window sticker." + (c.engine.fuel === "Plug-in hybrid" ? " Running on gasoline." : "") } : null, source: "An engine EPA tested for this model year (EPA Test Car List). A sample attribute, not a VIN decode." } : null,
      damageRecord: {
        level: c.damageLevel,
        repainted: repainted.map((p) => PART_LABELS[p]),
        replaced: replaced.map((p) => PART_LABELS[p]),
        originalPanels: PARTS.length - repainted.length - replaced.length,
      },
      modelPage: `./model.html?${new URLSearchParams({ make: c.claimed.make.toUpperCase(), model: c.claimed.model, year: c.claimed.year })}`,
    },
    market: {
      sameModelYearListings: sameYear.length,
      comparedWith: `${c.claimed.make} ${c.claimed.model} ${c.claimed.year - 1}-${c.claimed.year + 1}, ${near.length} listings`,
      priceRange: { min: prices[0], median: mid, max: prices.at(-1) },
      priceVsMedianPercent: mid ? Math.round((c.askingPrice / mid - 1) * 100) : null,
      cheaperSameYear: cheaper,
    },
    nextSteps: [
      "website_research_model for this model year's recalls, complaints, crash ratings and EPA fuel economy.",
      "carproof_audit_node with the VIN and the seller's claimed drivetrain to check the claim against NHTSA, after the visitor agrees.",
    ],
  };
}
