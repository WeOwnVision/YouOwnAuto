// The engine of a sample listing, picked from the engines EPA tested for that model year
// (data/engines.js, built by tools/build_engines.mjs from the EPA Test Car List).
// The pick is a fictional listing attribute: it is not a VIN decode and not proof of the real car.
import { ENGINES } from "../data/engines.js";

const FUEL = { E: "Electric", H: "Hybrid", P: "Plug-in hybrid", "": "Gasoline" };

function gearbox(code, electric) {
  if (electric) return "Single-speed";
  const gears = Number(code.slice(1)) || 0;
  const kind = { A: "automatic", C: "CVT", M: "manual" }[code[0]] || "automatic";
  return kind === "CVT" ? "CVT" : gears > 1 ? `${gears}-speed ${kind}` : kind[0].toUpperCase() + kind.slice(1);
}

// Miles per US gallon to litres per 100 km.
export const litersPer100km = mpg => Math.round(2352.15 / mpg) / 10;

function decode([liters, cylinders, hp, kind, box, mpg], rank, count) {
  const fuel = FUEL[kind] || "Gasoline";
  const [city, highway, combined] = Array.isArray(mpg) ? mpg : [];
  const size = kind === "E" ? "Electric" : `${liters.toFixed(1)} L${cylinders ? " " + cylinders + "-cyl" : ""}${kind ? " " + fuel.toLowerCase() : ""}`;
  return {
    // EPA lists no believable power for some cars (0 in the data).
    liters, cylinders, hp: hp || null, fuel, kind, rank: hp && count > 1 ? rank / (count - 1) : 0.5,
    transmission: gearbox(box || "A", kind === "E"),
    label: hp ? `${size} · ${hp} hp` : size,
    // EPA lab tests through EPA's label equations. For a plug-in hybrid: running on gasoline.
    mpg: combined ? { city, highway, combined, litersPer100km: litersPer100km(combined) } : null
  };
}

/** Engines EPA tested for the model year, lowest power first, unknown power last. Empty when the model has none. */
export function enginesFor(make, model, year) {
  const run = ENGINES[`${make}|${model}`]?.find(([from, to]) => year >= from && year <= to);
  if (!run) return [];
  const power = row => row[2] || Number.MAX_VALUE;
  const rows = [...run[2]].sort((a, b) => power(a) - power(b));
  return rows.map((row, i) => decode(row, i, rows.length));
}

const fold = text => String(text ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
let keys;

/**
 * Combined mpg of a model year from EPA's lab tests, lowest and highest engine: the reserve for when
 * fueleconomy.gov has no answer. Takes "HONDA" or "Honda". Null for electric cars and untested models.
 */
export function estimatedMpg(make, model, year) {
  keys ??= new Map(Object.keys(ENGINES).map(k => [k.split("|").map(fold).join("|"), k]));
  const key = keys.get(fold(make) + "|" + fold(model));
  const list = key ? enginesFor(...key.split("|"), Number(year)).map(e => e.mpg?.combined).filter(x => x > 0) : [];
  return list.length ? { min: Math.min(...list), max: Math.max(...list) } : null;
}

/** One engine of the list; common (lower-power) engines and non-hybrids come up more often. */
export function pickEngine(list, u) {
  if (!list.length) return null;
  const weights = list.map((e, i) => (1 / (1 + i * 0.6)) * (e.kind === "H" || e.kind === "P" ? 0.6 : 1));
  let x = u * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < list.length; i++) if ((x -= weights[i]) < 0) return list[i];
  return list.at(-1);
}

/** Price factor for the engine: the stronger engine of a model year costs a bit more. */
export const engineFactor = engine => !engine ? 1 : (0.96 + 0.08 * engine.rank) * (engine.kind === "H" ? 1.03 : engine.kind === "P" ? 1.05 : 1);

/** The fields a listing keeps of its engine. */
export const engineInfo = e => e ? { label: e.label, fuel: e.fuel, hp: e.hp, liters: e.liters, cylinders: e.cylinders, transmission: e.transmission, mpg: e.mpg } : null;

/** "27 city / 35 highway / 30 combined mpg · 7.8 L/100 km" for an engine; empty without figures. */
export function mpgText(engine, short = false) {
  const mpg = engine?.mpg;
  if (!mpg) return "";
  const per100 = `${mpg.litersPer100km.toFixed(1)} L/100 km${engine.fuel === "Plug-in hybrid" ? " on gasoline" : ""}`;
  return short ? `${mpg.combined} mpg · ${per100}` : `${mpg.city} city / ${mpg.highway} highway / ${mpg.combined} combined mpg · ${per100}`;
}
