import test from "node:test";
import assert from "node:assert/strict";
import { buyerCars, inventory } from "../buyer/demo.js";
import { PARTS, LEVELS } from "../buyer/damage.js";
import { BODY_STYLES, vinOf } from "../lib/vin-evidence.js";

const share = (list, test) => list.filter(test).length / list.length;
const find = (make, model, year) => buyerCars.find(c => c.claimed.make === make && c.claimed.model === model && c.claimed.year === year);

test("every sample listing has a valid VIN, a known body style and a US city with a state", () => {
  assert.ok(buyerCars.length > 7000);
  assert.equal(new Set(buyerCars.map(c => c.id)).size, buyerCars.length);
  for (const car of buyerCars) {
    assert.ok(vinOf(car.vin), car.id);
    assert.ok(BODY_STYLES.includes(car.bodyStyle), car.id + " " + car.bodyStyle);
    assert.match(car.city, /^[A-Za-z. ]+, [A-Z]{2}$/, car.id);
  }
  assert.ok(new Set(buyerCars.map(c => c.city.split(", ")[1])).size >= 45, "listings span most US states");
  assert.ok(new Set(buyerCars.map(c => c.city)).size >= 80);
});

test("the market covers every body style and a realistic mix of drivetrains", () => {
  const styles = new Set(buyerCars.map(c => c.bodyStyle));
  for (const style of ["SUV", "SEDAN", "PICKUP", "MINIVAN", "HATCHBACK", "COUPE", "CONVERTIBLE", "WAGON"]) assert.ok(styles.has(style), style);
  const drives = Object.groupBy(buyerCars, c => c.claimed.drivetrain);
  for (const drive of ["FWD", "RWD", "AWD", "4WD"]) assert.ok(drives[drive]?.length > 400, drive);
  assert.ok(share(buyerCars, c => c.claimed.drivetrain === "AWD") < 0.6, "not everything claims AWD");
  // Pickups are mostly rear-wheel or 4WD, never front-wheel by default.
  const pickups = buyerCars.filter(c => c.bodyStyle === "PICKUP" && c.id.startsWith("D"));
  assert.ok(share(pickups, c => c.claimed.drivetrain === "4WD" || c.claimed.drivetrain === "RWD") > 0.6);
});

test("asking prices and mileage are realistic and the ceiling is not the old $22,000", () => {
  const prices = buyerCars.map(c => c.askingPrice).sort((a, b) => a - b);
  assert.ok(prices[0] >= 1995, "no giveaway prices");
  assert.ok(prices.at(-1) > 100000 && prices.at(-1) < 260000, "luxury and sports cars exceed $100k, nothing absurd");
  const median = prices[Math.floor(prices.length / 2)];
  assert.ok(median > 9000 && median < 20000, "median of one listing per model-year: " + median);
  for (const car of buyerCars) {
    assert.ok(car.mileage >= 500 && car.mileage <= 275000, car.id);
    if (car.claimed.year === 2026) assert.ok(car.mileage < 12000, car.id);
  }
  // Newer model years cost clearly more than older ones across the whole market.
  const middle = year => { const p = buyerCars.filter(c => c.claimed.year === year).map(c => c.askingPrice).sort((x, y) => x - y); return p[Math.floor(p.length / 2)]; };
  assert.ok(middle(2023) > middle(2018) && middle(2018) > middle(2012) && middle(2012) > middle(2005));
  assert.ok(middle(2023) > 2 * middle(2012));
  // A pickup, a sports coupe and a sedan no longer cost the same.
  assert.ok(find("Porsche", "911", 2022).askingPrice > 5 * find("Toyota", "Camry", 2022).askingPrice);
});

test("undamaged reference models land within 12% of the researched used prices", () => {
  // [make, model, year, researched asking price, source]
  const anchors = [
    ["Honda", "Accord", 2021, 23000, "iSeeCars 5-year-old Accord"],
    ["Ford", "F-150", 2023, 40000, "CarWhere 3-year-old F-150"],
    ["Porsche", "911", 2021, 187800, "CarWhere 5-year-old 911"],
    ["Infiniti", "QX80", 2021, 28800, "CarWhere 5-year-old QX80"],
    ["BMW", "X5", 2021, 36000, "CarWhere X5 five-year loss"]
  ];
  for (const [make, model, year, target, source] of anchors) {
    const car = find(make, model, year);
    assert.equal(car.damageLevel, "none", source);
    assert.ok(Math.abs(car.askingPrice / target - 1) < 0.12, `${source}: ${car.askingPrice} vs ${target}`);
  }
});

test("about 60% of cars have no damage or only minor damage, and the part map is consistent", () => {
  const all = [...buyerCars, ...inventory];
  const mild = share(all, c => c.damageLevel === "none" || c.damageLevel === "minor");
  assert.ok(mild > 0.57 && mild < 0.64, "none+minor share: " + mild);
  for (const level of LEVELS) assert.ok(all.some(c => c.damageLevel === level), level);
  for (const car of all) {
    assert.ok(LEVELS.includes(car.damageLevel), car.id);
    const parts = Object.entries(car.bodyWork);
    assert.ok(parts.every(([part, status]) => PARTS.includes(part) && ["painted", "replaced"].includes(status)), car.id);
    if (car.damageLevel === "none") assert.equal(parts.length, 0, car.id);
    else assert.ok(parts.length > 0, car.id);
    if (car.damageLevel === "minor") assert.ok(parts.length <= 2 && parts.every(([, s]) => s === "painted"), car.id);
    if (car.damageLevel === "major") assert.ok(parts.some(([, s]) => s === "replaced") && parts.length >= 4, car.id);
  }
});

test("damage lowers the price: major records sell for less per mile than clean sedans of the same years", () => {
  const avg = list => list.reduce((s, c) => s + c.askingPrice / c.mileage, 0) / list.length;
  const cars = buyerCars.filter(c => c.claimed.year >= 2018 && c.claimed.year <= 2022 && c.bodyStyle === "SEDAN" && c.id.startsWith("D"));
  const clean = cars.filter(c => c.damageLevel === "none");
  const major = cars.filter(c => c.damageLevel === "major");
  assert.ok(clean.length > 30 && major.length > 10);
  assert.ok(avg(major) < avg(clean) * 0.95);
});

test("popular models have several listings per model year and rare models only a few", () => {
  const perYear = (make, model) => Object.values(Object.groupBy(buyerCars.filter(c => c.claimed.make === make && c.claimed.model === model && c.claimed.year >= 2018 && c.claimed.year <= 2023), c => c.claimed.year)).map(l => l.length);
  for (const [make, model] of [["Toyota", "RAV4"], ["Toyota", "Camry"], ["Ford", "F-150"], ["Honda", "Civic"]]) {
    const counts = perYear(make, model);
    assert.equal(counts.length, 6, model);
    assert.ok(counts.every(n => n >= 5), model + " " + counts);
  }
  const rare = perYear("Alfa Romeo", "Stelvio").concat(perYear("Maserati", "Ghibli"));
  assert.ok(rare.every(n => n <= 1));
  // Share of the market by tier: the best sellers are a big part of it, rare models a small one.
  const share = names => buyerCars.filter(c => names.has(c.claimed.make + "|" + c.claimed.model)).length / buyerCars.length;
  assert.ok(share(new Set(["Toyota|Camry", "Toyota|RAV4", "Ford|F-150", "Honda|Civic", "Honda|CR-V", "Chevrolet|Silverado"])) > 0.05);
  assert.ok(buyerCars.length > 8000 && buyerCars.length < 10500, "total " + buyerCars.length);
});

test("copies of one model year differ in mileage, place, damage, price and sometimes engine and drivetrain", () => {
  const rav = buyerCars.filter(c => c.claimed.model === "RAV4" && c.claimed.year === 2021);
  assert.ok(rav.length >= 5);
  assert.equal(new Set(rav.map(c => c.vin)).size, rav.length);
  assert.ok(new Set(rav.map(c => c.mileage)).size >= rav.length - 1);
  assert.ok(new Set(rav.map(c => c.city)).size >= 3);
  assert.ok(new Set(rav.map(c => c.askingPrice)).size >= rav.length - 1);
  assert.ok(new Set(rav.map(c => c.damageLevel)).size >= 2);
  // Across the whole market the same model year does come with different engines and drivetrains.
  const mixed = Object.values(Object.groupBy(buyerCars, c => c.claimed.make + c.claimed.model + c.claimed.year)).filter(l => l.length >= 4);
  assert.ok(mixed.some(l => new Set(l.map(c => c.engine?.label)).size >= 2));
  assert.ok(mixed.some(l => new Set(l.map(c => c.claimed.drivetrain)).size >= 2));
});

test("listings carry an EPA-tested engine, a gearbox and a fuel type", () => {
  const withEngine = buyerCars.filter(c => c.engine);
  assert.ok(withEngine.length / buyerCars.length > 0.85);
  for (const c of withEngine) {
    assert.ok(c.engine.hp > 0 && c.engine.label.includes(c.engine.hp + " hp") && c.engine.transmission, c.id);
    assert.ok(["Gasoline", "Hybrid", "Plug-in hybrid", "Electric"].includes(c.engine.fuel), c.id);
    if (c.engine.fuel === "Electric") assert.equal(c.engine.liters, 0, c.id);
    else assert.ok(c.engine.liters > 0 && c.engine.label.includes(" L"), c.id);
  }
  const fuels = new Set(withEngine.map(c => c.engine.fuel));
  for (const fuel of ["Gasoline", "Hybrid", "Plug-in hybrid", "Electric"]) assert.ok(fuels.has(fuel), fuel);
  assert.ok(buyerCars.filter(c => c.claimed.model === "Model 3" && c.engine).every(c => c.engine.fuel === "Electric"));
  // The scenario cars have one too, and the hidden drivetrain truth is not exposed on any listing.
  assert.ok(inventory.every(c => c.engine));
  assert.ok(buyerCars.every(c => !("truth" in c) && !("drive" in c)));
});

test("fuel economy: EPA's label equations turn lab results into window-sticker figures", async () => {
  const { labelMpg, engineOptions } = await import("../lib/engine-options.js");
  const { enginesFor, litersPer100km } = await import("../buyer/engines.js");
  assert.equal(labelMpg(2021, 0, 40), null);
  // 2021 Aston Martin DB11 V12: lab city test 18.8 mpg, window sticker 15 city.
  assert.equal(labelMpg(2021, 18.8, 30).city, 15);
  // Known stickers within 2 mpg: 2021 Camry 2.5 (28/39/32), 2003 Corolla 1.8 (27/35/30), 2018 F-150 2.7 (20/26/22).
  const near = async (make, model, year, hp, sticker) => {
    const e = (await engineOptions({ make, model, year })).find(o => o.hp === hp);
    for (const [k, v] of Object.entries(sticker)) assert.ok(Math.abs(e.mpg[k] - v) <= 2, `${year} ${model} ${k}: ${e.mpg[k]} vs ${v}`);
  };
  await near("Toyota", "Camry", 2021, 203, { city: 28, highway: 39, combined: 32 });
  await near("Toyota", "Corolla", 2003, 130, { city: 27, highway: 35, combined: 30 });
  await near("Ford", "F-150", 2018, 400, { city: 20, highway: 26, combined: 22 });
  assert.equal(litersPer100km(30), 7.8);
  // The sample market carries the figures; electric cars have none.
  const rav4 = enginesFor("Toyota", "RAV4", 2021);
  assert.ok(rav4.every(e => e.mpg && e.mpg.combined > 20 && e.mpg.combined < 50));
  assert.ok(rav4.find(e => e.kind === "H").mpg.combined > rav4.find(e => !e.kind).mpg.combined);
  assert.ok(enginesFor("Tesla", "Model 3", 2022).every(e => e.mpg === null));
  const share = buyerCars.filter(c => c.engine?.mpg).length / buyerCars.filter(c => c.engine && c.engine.fuel !== "Electric").length;
  assert.ok(share > 0.97, "share " + share);
});
