// The engine data built from EPA's Test Car List (tools/build_tcl.mjs, tools/build_engines.mjs).
// EPA fills cells that do not apply with placeholders: an electric car gets 99.999, 0.1, 1 or 0.001 L,
// and a rating that was not reported is 1 or 999 hp. None of them may reach a listing.
import test from "node:test";
import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { buyerCars } from "../buyer/demo.js";
import { enginesFor } from "../buyer/engines.js";
import { engineOptions } from "../lib/engine-options.js";
import { VehicleResearch } from "../lib/vehicle-research.js";

const MAX_LITERS = 10; // the largest real engine in the list is the 8.4 L Dodge Viper
const MIN_LITERS = 0.6; // BMW i3 range extender
const years = (await readdir(new URL("../data/tcl/", import.meta.url))).map(f => parseInt(f)).sort();
const tcl = await Promise.all(years.map(async y => (await import(`../data/tcl/${y}.js`)).TCL));
const tested = tcl.flatMap(({ year, makes }) => Object.entries(makes).flatMap(([make, rows]) =>
  rows.map(([model, hp, liters, cylinders]) => ({ year, make, model, hp, liters, cylinders, id: `${year} ${make} ${model}: ${liters} L, ${hp} hp` }))));

const plausiblePower = (hp, liters) => hp >= 38 && hp !== 999 && (!liters || hp / liters >= 30);

test("no listing shows a placeholder engine size or an electric car with a displacement", () => {
  for (const { id, claimed, engine: e } of buyerCars) {
    if (!e) continue;
    const text = `${id} ${claimed.year} ${claimed.make} ${claimed.model}: ${e.label} ${e.fuel}`;
    if (e.fuel === "Electric") assert.ok(e.liters === 0 && /^Electric/.test(e.label), text);
    else assert.ok(e.liters >= MIN_LITERS && e.liters <= MAX_LITERS, text);
  }
});

test("no listing shows a power that is not believable", () => {
  for (const { id, claimed, engine: e } of buyerCars) {
    if (!e) continue;
    const text = `${id} ${claimed.year} ${claimed.make} ${claimed.model}: ${e.label}`;
    if (e.hp === null) assert.doesNotMatch(e.label, /hp|null|undefined/, text);
    else assert.ok(plausiblePower(e.hp, e.liters) && e.label.endsWith(` · ${e.hp} hp`), text);
  }
});

test("battery and fuel-cell cars are electric in every model year", () => {
  for (const [make, model, year] of [["Nissan", "Leaf", 2011], ["Nissan", "Leaf", 2024], ["Nissan", "Ariya Hatchback", 2023],
    ["Chevrolet", "Bolt EV", 2021], ["Rivian", "R1S", 2023], ["Rivian", "R1T", 2025], ["Volkswagen", "e-Golf", 2018],
    ["Audi", "e-tron", 2019], ["Tesla", "Model 3", 2022], ["Toyota", "Mirai", 2021]]) {
    const list = enginesFor(make, model, year);
    assert.ok(list.length, `${year} ${make} ${model}`);
    for (const e of list) assert.ok(e.fuel === "Electric" && e.liters === 0 && e.mpg === null, `${year} ${make} ${model}: ${e.label} ${e.fuel}`);
  }
  // A plug-in hybrid is tested on electricity too, but it keeps its engine.
  assert.ok(enginesFor("Chevrolet", "Volt", 2014).every(e => e.liters === 1.4));
  // So does the i3 with a range extender ("REX"), which also charges from a plug.
  for (const year of [2015, 2018]) assert.deepEqual(enginesFor("BMW", "i3", year).filter(e => e.liters).map(e => [e.liters, e.fuel]), [[0.6, "Plug-in hybrid"]]);
});

test("the bundled test cars hold no placeholder, and an unknown power is 0", () => {
  assert.ok(tested.length > 20000);
  for (const t of tested) {
    assert.ok(t.liters === 0 || (t.liters >= MIN_LITERS && t.liters <= MAX_LITERS), t.id);
    assert.ok(t.hp === 0 || plausiblePower(t.hp, t.liters), t.id);
  }
});

test("cars that really have little power keep it", () => {
  const has = (year, model, hp) => assert.ok(tested.some(t => t.year === year && t.model === model && t.hp === hp), `${year} ${model} ${hp} hp`);
  has(2000, "METRO", 55);
  has(2000, "INSIGHT", 67);
  has(2011, "smart fortwo electric drive", 41);
  has(2014, "i-MiEV", 66);
  has(2018, "I3 REX", 38);
});

test("an engine with an unknown power keeps its size and mpg, and gives way to the same engine with a rating", async () => {
  // EPA lists 1 hp for the 2026 Bronco Sport 1.5. It comes last, so a listing seldom picks it.
  const bronco = enginesFor("Ford", "Bronco Sport", 2026);
  assert.deepEqual([bronco.at(-1).label, bronco.at(-1).hp], ["1.5 L 3-cyl", null]);
  assert.ok(bronco[0].hp > 200 && bronco.at(-1).mpg.combined > 20);
  // The Kona is sold with an engine and as an electric car; EPA lists 37 hp for the electric one.
  const kona = await engineOptions({ make: "Hyundai", model: "Kona", year: 2021 });
  assert.deepEqual(kona.filter(o => o.kind === "Electric").map(o => [o.label, o.hp]), [["Electric", 0]]);
  assert.ok(kona.some(o => o.liters === 2 && o.hp === 147));
  const cClass = (await engineOptions({ make: "Mercedes-Benz", model: "C-Class", year: 2021 })).filter(o => o.liters === 2);
  assert.ok(cClass.length && cClass.every(o => o.hp > 200), JSON.stringify(cClass.map(o => o.label)));
});

test("the live report leaves an unknown power empty", () => {
  const row = (hp, displacementL = 0) => ({ model: "X", hp, displacementL, cylinders: displacementL ? 4 : 0, transmission: "Automatic", gears: 1, drive: "F" });
  assert.equal(VehicleResearch.horsepowerFor({ epaModel: "X" }, [row(0)]), null);
  assert.equal(VehicleResearch.horsepowerFor({ epaModel: "X" }, [row(0), row(201)]), "201");
  const [motor] = VehicleResearch.powertrainsFromTestCars([row(0)]);
  assert.deepEqual([motor.engine, motor.horsepower], ["electric", null]);
});

test("the builder reads placeholders as not applicable or unknown", async () => {
  const { compact } = await import("../../tools/build_tcl.mjs");
  const head = ["Represented Test Veh Make", "Represented Test Veh Model", "Test Veh Displacement (L)", "Rated Horsepower",
    "# of Cylinders and Rotors", "Tested Transmission Type", "# of Gears", "Drive System Code", "Test Procedure Cd",
    "Test Fuel Type Cd", "RND_ADJ_FE", "Equivalent Test Weight (lbs.)"];
  const car = (model, liters, hp, cylinders, fuel, weight) => ["TEST", model, liters, hp, cylinders, "Automatic", "1", "F", "2", fuel, "30", weight];
  const { TEST } = compact([head,
    car("Battery", "99.998999999999995", "147", "", "62", "4000"),
    car("Battery small", "0.1", "134", "", "62", "3750"),
    car("Fuel cell", "1E-3", "999", "", "50", "4500"),
    car("Plug-in", "2", "180", "", "62", "4500"),
    car("Plug-in", "2", "180", "", "61", "4500"),
    car("Volt", "1.4", "84", "4", "62", "4000"),
    car("Unrated", "1.984", "1", "4", "61", "3500"),
    car("Metro", "1", "55", "3", "61", "2125")], 2020);
  assert.deepEqual(Object.fromEntries(TEST.map(([model, hp, liters]) => [model, [hp, liters]])), {
    Battery: [147, 0], "Battery small": [134, 0], "Fuel cell": [0, 0], "Plug-in": [180, 2], Volt: [84, 1.4], Unrated: [0, 2], Metro: [55, 1]
  });
});
