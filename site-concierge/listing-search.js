/**
 * Agent tools over the synthetic used-car listings (buyer/demo.js):
 *
 *   searchListings(args, cars)  many cars, short rows: filter, sort, page, plus a summary of all matches
 *   matchModels(args, cars)  many models, one row each: the car the agent would pick, mpg, NHTSA counts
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
export const PRIORITIES = ["balanced", "fuel", "reliability", "fuel_and_reliability"];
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

// How good a car is, counted in model years: 10,000 miles weigh as much as one model year, minor
// damage as one and a half, and every repainted or replaced panel a little more.
const DAMAGE_YEARS = { none: 0, minor: 1.5, moderate: 4, major: 7 };
const workedPanels = (c) => { const { repainted, replaced } = panels(c.bodyWork); return repainted.length + replaced.length; };
const condition = (c) => c.claimed.year - c.mileage / 10000 - (DAMAGE_YEARS[c.damageLevel] ?? 0) - workedPanels(c) * 0.1;
// "recommended": the best condition first; the cheaper car wins a tie.
export const byRecommended = (a, b) => condition(b) - condition(a) || a.askingPrice - b.askingPrice;

/** Listings of the same model within one model year of this car, the car included. */
const similarCars = (c, cars) => cars.filter((x) => x.claimed.make === c.claimed.make && x.claimed.model === c.claimed.model && Math.abs(x.claimed.year - c.claimed.year) <= 1);
const usd = (n) => "$" + Math.round(n).toLocaleString("en-US");
const whole = (n) => Math.round(n).toLocaleString("en-US");

/** Owner complaints per year on the road, so an older model year is not worse only for being older. */
const complaintRate = (r) => r.complaints / Math.max(1, Number(r.date.slice(0, 4)) - r.year + 1);

// Fuel for five years of average US driving (12,000 miles a year) at about $3.20 a gallon.
const fiveYearFuel = (mpg) => (60000 / mpg) * 3.2;
const mpgOf = (c) => c.engine?.mpg?.combined || null;

/**
 * The one listing to look at first, with the facts behind the choice. Every match is weighed:
 * its condition (above), its price (10% cheaper counts as one model year), five years of fuel against
 * the usual mpg of the matches (counted like price, at most two model years), and what NHTSA has on
 * its model year against the other model years among the matches: twice the owner complaints a year
 * count as 0.7 model years, a "do not drive" or "park outside" recall as half a year.
 * @param record (car) => NHTSA record of its model year or null, see nhtsa-record.js
 */
function choose(matches, cars, record) {
  const nhtsa = new Map(matches.map((c) => { const r = record(c); return [c, r && { ...r, year: c.claimed.year }]; }));
  const rates = [...new Map([...nhtsa.values()].filter(Boolean).map((r) => [r.year, complaintRate(r)])).values()].sort((a, b) => a - b);
  const usual = median(rates);
  const usualMpg = median(matches.map(mpgOf).filter(Boolean).sort((a, b) => a - b));
  // No mpg figure (electric, or not tested by EPA) counts neither for nor against a car.
  const fuel = (c) => (mpgOf(c) ? Math.max(-2, Math.min(2, ((fiveYearFuel(mpgOf(c)) - fiveYearFuel(usualMpg)) / c.askingPrice) * 10)) : 0);
  const worth = (c) => {
    const r = nhtsa.get(c);
    // Ten complaints are added on both sides, so small counts do not swing the choice.
    const doublings = r ? Math.log2((complaintRate(r) + 10) / (usual + 10)) : 0;
    return condition(c) - Math.log(c.askingPrice) * 10 - fuel(c) - Math.max(-2, Math.min(2, doublings)) * 0.7 - (r?.urgent ? 0.5 : 0);
  };
  const ranked = matches.map((c) => ({ c, value: worth(c) })).sort((a, b) => b.value - a.value || a.c.id.localeCompare(b.c.id));
  const { c } = ranked[0];

  const reasons = [{ none: "no damage", minor: "only minor damage" }[c.damageLevel] || `${c.damageLevel} damage, priced in`];
  const near = similarCars(c, cars);
  if (near.length > 2) {
    const price = median(near.map((x) => x.askingPrice).sort((a, b) => a - b));
    const miles = median(near.map((x) => x.mileage).sort((a, b) => a - b));
    const percent = Math.round((c.askingPrice / price - 1) * 100);
    const fewer = Math.round((miles - c.mileage) / 1000) * 1000;
    if (fewer >= 3000) reasons.push(`${whole(fewer)} fewer miles than similar cars`);
    else if (fewer <= -10000) reasons.push(`${whole(-fewer)} more miles than similar cars`);
    reasons.push(Math.abs(percent) < 3 ? "a usual price for its age" : `${Math.abs(percent)}% ${percent < 0 ? "under" : "over"} the median price of ${near.length} similar cars`);
  }
  if (mpgOf(c)) {
    const more = mpgOf(c) - usualMpg;
    reasons.push(`${mpgOf(c)} mpg${Math.abs(more) >= 2 ? `, ${Math.abs(more)} ${more > 0 ? "more" : "less"} than the usual ${usualMpg} here` : ""}`);
  }
  const r = nhtsa.get(c);
  // The best car of another model year, and what choosing this one gains and costs.
  const other = ranked.find((x) => x.c.claimed.year !== c.claimed.year)?.c;
  let insteadOf = null;
  if (other) {
    const than = nhtsa.get(other);
    const parts = [];
    const miles = other.mileage - c.mileage, price = other.askingPrice - c.askingPrice;
    if (Math.abs(miles) >= 1000) parts.push(`${whole(Math.abs(miles))} ${miles > 0 ? "fewer" : "more"} miles`);
    if (Math.abs(price) >= 100) parts.push(`${usd(Math.abs(price))} ${price > 0 ? "less" : "more"}`);
    if (other.damageLevel !== c.damageLevel) parts.push(LEVELS.indexOf(c.damageLevel) < LEVELS.indexOf(other.damageLevel) ? "less damage" : "more damage");
    const mpg = mpgOf(c) && mpgOf(other) ? mpgOf(c) - mpgOf(other) : 0;
    if (Math.abs(mpg) >= 2) parts.push(`${Math.abs(mpg)} mpg ${mpg > 0 ? "better" : "worse"}`);
    if (r && than && r.complaints !== than.complaints) parts.push(`${r.complaints < than.complaints ? "fewer" : "more"} owner complaints for its year`);
    insteadOf = { ...row(other), compared: parts };
  }
  return {
    ...row(c),
    reasons,
    nhtsa: r && { modelYear: r.year, recalls: r.recalls, doNotDriveOrParkOutside: r.urgent, ownerComplaints: r.complaints, asOf: r.date },
    insteadOf,
  };
}

const SORTERS = {
  recommended: byRecommended,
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
 * @param {Function} record NHTSA record of a car's model year (nhtsa-record.js), for the pick
 */
export function searchListings(args = {}, cars = [], record = () => null) {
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
  if (matches.length) {
    out.summary = summarize(matches);
    if (sort === "recommended") out.pick = choose(matches, cars, record);
  } else if (tests.length) {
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

// Owner complaints a year on the road, for how common the model is among the listings (a stand-in for
// sales, which NHTSA does not publish). Model years under three years old have had no time to collect any.
function complaintLoad(own, record) {
  const years = new Map(own.map((c) => [c.claimed.year, c]));
  const rates = [];
  for (const [year, c] of years) {
    const r = record(c);
    const age = r ? Number(r.date.slice(0, 4)) - year : 0;
    if (age >= 3 && age <= 14) rates.push(complaintRate({ ...r, year }));
  }
  if (rates.length < 3) return null;
  return median(rates.sort((a, b) => a - b)) / (own.length / years.size);
}

/**
 * website_match_models: which models to consider for a buyer's needs, before choosing a car.
 * One row per model that has a matching listing: the car the agent would pick (the same choice as
 * searchListings with sort "recommended"), its mpg and NHTSA's counts for its model year.
 * Order: how common the model is, how many match, and how new and little driven the pick is;
 * priority "fuel" puts mpg first, "reliability" the models with few owner complaints for how common they are.
 */
export function matchModels(args = {}, cars = [], record = () => null) {
  const active = filters({ maxDamage: "minor", ...args }, cars);
  const tests = Object.values(active);
  const priority = PRIORITIES.includes(args.priority) ? args.priority : "balanced";
  const rows = [];
  for (const own of Map.groupBy(cars, (c) => c.claimed.make + "|" + c.claimed.model).values()) {
    const matches = own.filter((c) => tests.every((t) => t(c)));
    if (!matches.length) continue;
    const { id, make, model, bodyStyle, year, price, mileage, claimedDrivetrain, fuel, mpg, damage, nhtsa, url } = choose(matches, own, record);
    const car = matches.find((c) => c.id === id);
    const known = record(car);
    // Electric cars have no mpg and need a charger, so they come up when asked for or on other merits.
    const economy = mpg || 22;
    const load = priority.includes("reliability") ? complaintLoad(own, record) : null;
    const score = Math.log2(1 + matches.length) + Math.log2(1 + own.length) + condition(car) / 8 +
      (priority.includes("fuel") ? economy / 4 : economy / 20) -
      (priority.includes("reliability") ? Math.log2((load ?? 60) + 2) * 1.5 : 0) - (known?.urgent ? 1 : 0);
    rows.push({ score, row: { make, model, bodyStyle, listings: matches.length, pick: { id, year, price, mileage, claimedDrivetrain, fuel, mpg, damage, url }, nhtsa } });
  }
  rows.sort((a, b) => b.score - a.score || a.row.model.localeCompare(b.row.model));
  const limit = Math.min(MAX_LIMIT, Math.max(1, int(args.limit) ?? 12));
  return {
    ok: true,
    synthetic: true,
    note: NOTE + " mpg is an estimate from EPA lab tests. NHTSA counts cover every US car of the pick's model year; popular models collect more.",
    filters: Object.keys(active),
    priority,
    total: rows.length,
    models: rows.slice(0, limit).map((r) => r.row),
  };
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
