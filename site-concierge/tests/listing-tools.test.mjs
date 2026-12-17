import test from "node:test";
import assert from "node:assert/strict";
import { buyerCars, sampleBatch } from "../buyer/demo.js";
import { getListing, searchListings } from "../listing-search.js";

const search = args => searchListings(args, buyerCars);
const get = args => getListing(args, buyerCars);
const RESULT_CAP = 65536;

test("search_listings applies every filter, sorts by price and says the listings are synthetic", () => {
  const r = search({ bodyStyle: "SUV", fuel: "Hybrid", maxPrice: 25000, maxDamage: "minor", minYear: 2018 });
  assert.equal(r.ok, true);
  assert.equal(r.synthetic, true);
  assert.match(r.note, /synthetic/i);
  assert.ok(r.total > 3, "hybrid SUVs under $25k: " + r.total);
  assert.equal(r.shown, Math.min(8, r.total));
  assert.deepEqual(r.filters.sort(), ["bodyStyle", "fuel", "maxDamage", "maxPrice", "minYear"]);
  for (const row of r.results) {
    assert.equal(row.bodyStyle, "SUV");
    assert.equal(row.fuel, "Hybrid");
    assert.ok(row.price <= 25000 && row.year >= 2018);
    assert.ok(["none", "minor"].includes(row.damage));
    assert.match(row.url, /^\.\/listing\.html\?id=/);
  }
  const prices = r.results.map(row => row.price);
  assert.deepEqual(prices, [...prices].sort((a, b) => a - b));
  assert.ok(r.summary.price.min <= r.summary.price.median && r.summary.price.median <= r.summary.price.max);
  assert.equal(Object.values(r.summary.damage).reduce((a, b) => a + b, 0), r.total);
});

test("search_listings pages, caps the limit and keeps results small", () => {
  const first = search({ make: "Toyota", model: "RAV4", sort: "year_desc", limit: 5 });
  const second = search({ make: "Toyota", model: "RAV4", sort: "year_desc", limit: 5, offset: 5 });
  assert.equal(first.total, second.total);
  assert.equal(first.more, true);
  assert.equal(new Set([...first.results, ...second.results].map(r => r.id)).size, 10);
  assert.ok(first.results.at(-1).year >= second.results[0].year);
  const all = search({ limit: 500 });
  assert.equal(all.shown, 20);
  assert.equal(all.total, buyerCars.length);
  assert.ok(JSON.stringify(all).length < RESULT_CAP / 4, "20 rows: " + JSON.stringify(all).length);
});

test("search_listings understands everyday names and other filters", () => {
  // An exact model name wins over longer ones; a longer everyday name still finds the model.
  assert.ok(search({ make: "Toyota", model: "RAV4", limit: 20 }).results.every(r => r.model === "RAV4"));
  assert.ok(search({ make: "Toyota", model: "rav4 prime" }).results.every(r => r.model === "RAV4 Prime"));
  assert.ok(search({ make: "Toyota", model: "Supra 3.0 Premium" }).results.every(r => r.model === "Supra"));
  assert.ok(search({ make: "chevy", model: "Silverado 1500" }).results.every(r => r.make === "Chevrolet" && r.model === "Silverado"));
  assert.ok(search({ make: "Chevy", model: "Silverado 1500" }).total > 20);
  assert.ok(search({ make: "mercedes" }).results.every(r => r.make === "Mercedes-Benz"));
  assert.ok(search({ state: "oh" }).results.every(r => r.city.endsWith(", OH")));
  assert.ok(search({ drivetrain: "4WD", bodyStyle: "PICKUP" }).results.every(r => r.claimedDrivetrain === "4WD"));
  assert.ok(search({ maxMileage: 20000, sort: "mileage_asc" }).results.every(r => r.mileage <= 20000));
  assert.ok(search({ query: "Camry" }).results.every(r => r.model.includes("Camry")));
});

test("recommended puts newer, less driven cars first inside the budget", () => {
  const r = search({ make: "Toyota", model: "Corolla", maxPrice: 20000, maxDamage: "minor", sort: "recommended", limit: 5 });
  const cheapest = search({ make: "Toyota", model: "Corolla", maxPrice: 20000, maxDamage: "minor", limit: 5 });
  assert.ok(r.results.every(x => x.price <= 20000));
  assert.ok(r.results[0].year > cheapest.results[0].year + 5, r.results[0].year + " vs " + cheapest.results[0].year);
  const score = x => x.year - x.mileage / 15000 - (x.damage === "minor" ? 0.5 : 0);
  for (let i = 1; i < r.results.length; i++) assert.ok(score(r.results[i - 1]) >= score(r.results[i]));
});

test("fuel economy: minMpg keeps efficient cars and mpg_desc puts the best first", () => {
  const r = search({ bodyStyle: "SUV", minMpg: 35, sort: "mpg_desc", limit: 10 });
  assert.ok(r.total > 0);
  assert.ok(r.results.every(x => x.mpg >= 35 && x.litersPer100km > 0));
  for (let i = 1; i < r.results.length; i++) assert.ok(r.results[i - 1].mpg >= r.results[i].mpg);
  const one = getListing({ id: r.results[0].id }, buyerCars);
  assert.equal(one.listing.engineDetail.fuelEconomy.combined, r.results[0].mpg);
  assert.match(one.listing.engineDetail.fuelEconomy.note, /EPA lab tests/);
});

test("an empty search says which filter to relax, and an unknown model lists the make's models", () => {
  const r = search({ make: "Porsche", model: "911", maxPrice: 20000 });
  assert.equal(r.total, 0);
  assert.equal(r.summary, undefined);
  assert.equal(r.relax[0].filter, "maxPrice");
  assert.ok(r.relax[0].matches > 0);
  const unknown = search({ make: "Toyota", model: "Zephyrator" });
  assert.match(unknown.reason, /No listings of the model/);
  assert.ok(unknown.modelsOfMake.includes("RAV4"));
  assert.match(search({ make: "Yugo" }).reason, /No listings of the make/);
});

test("get_listing returns the full record, the panel list and the price against the same model", () => {
  const [row] = search({ make: "Toyota", model: "RAV4", minYear: 2021, maxYear: 2021, maxDamage: "major", sort: "price_desc", limit: 1 }).results;
  const r = get({ id: row.id });
  assert.equal(r.ok, true);
  assert.equal(r.synthetic, true);
  const car = buyerCars.find(c => c.id === row.id);
  assert.equal(r.listing.vin, car.vin);
  assert.equal(r.listing.price, car.askingPrice);
  assert.equal(r.listing.damageRecord.repainted.length + r.listing.damageRecord.replaced.length + r.listing.damageRecord.originalPanels, 13);
  assert.equal(r.listing.damageRecord.repainted.length, Object.values(car.bodyWork).filter(s => s === "painted").length);
  assert.match(r.listing.modelPage, /model\.html\?make=TOYOTA&model=RAV4&year=2021/);
  assert.ok(r.market.sameModelYearListings >= 5);
  assert.ok(r.market.priceRange.min <= car.askingPrice && car.askingPrice <= r.market.priceRange.max);
  assert.equal(typeof r.market.priceVsMedianPercent, "number");
  assert.ok(r.market.cheaperSameYear.every(x => x.price < car.askingPrice && x.year === 2021));
  // By VIN, any case, gives the same car.
  assert.equal(get({ vin: car.vin.toLowerCase() }).listing.id, car.id);
  assert.equal(get({ id: "D0-1999" }).ok, false);
  assert.match(get({}).reason, /website_search_listings/);
});

test("neither tool leaks the audit demo's hidden drivetrain outcome", async () => {
  // Scenario cars whose seller claims AWD while the sample VIN record says 2WD.
  const scenario = buyerCars.filter(c => c.id.startsWith("S"));
  const { audits } = await sampleBatch(scenario.map(c => c.vin));
  const overstated = scenario.filter((c, i) => audits[i].decoded.drivetrain === "4x2").slice(0, 5);
  assert.ok(overstated.length);
  for (const car of overstated) {
    const one = get({ id: car.id });
    assert.equal(one.listing.claimedDrivetrain, "AWD");
    assert.doesNotMatch(JSON.stringify(one), /4x2|truth|"drive"/);
  }
  assert.doesNotMatch(JSON.stringify(search({ make: overstated[0].claimed.make, limit: 20 })), /4x2|truth|"drive"/);
});
