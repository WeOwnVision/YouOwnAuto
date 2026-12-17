// Synthetic damage records and the 13-part body map used by the listing diagram.
// Deterministic: the same car always gets the same record. No Math.random.

// Order matches the diagram: front to rear, left side first.
export const PARTS = [
  "frontBumper", "hood", "roof", "trunk", "rearBumper",
  "fenderFL", "fenderFR", "doorFL", "doorFR", "doorRL", "doorRR", "quarterRL", "quarterRR"
];

export const PART_LABELS = {
  frontBumper: "Front bumper", hood: "Hood", roof: "Roof", trunk: "Trunk / tailgate", rearBumper: "Rear bumper",
  fenderFL: "Front left fender", fenderFR: "Front right fender",
  doorFL: "Front left door", doorFR: "Front right door",
  doorRL: "Rear left door", doorRR: "Rear right door",
  quarterRL: "Rear left quarter panel", quarterRR: "Rear right quarter panel"
};

// Parts that are not listed in bodyWork are original factory panels.
export const STATUS_LABELS = { painted: "Repainted", replaced: "Replaced" };
export const LEVELS = ["none", "minor", "moderate", "major"];
export const LEVEL_LABELS = { none: "No damage", minor: "Minor damage", moderate: "Moderate damage", major: "Major damage" };

const ZONES = {
  front: ["frontBumper", "hood", "fenderFL", "fenderFR"],
  rear: ["rearBumper", "trunk", "quarterRL", "quarterRR"],
  left: ["fenderFL", "doorFL", "doorRL", "quarterRL"],
  right: ["fenderFR", "doorFR", "doorRR", "quarterRR"]
};
const ZONE_NAMES = Object.keys(ZONES);

// Mulberry-style integer hash. Returns [0,1).
export function unit(a, b = 0, c = 0) {
  let x = Math.imul(a | 0, 73856093) ^ Math.imul(b | 0, 19349663) ^ Math.imul(c | 0, 83492791);
  x = Math.imul(x ^ (x >>> 15), 2246822519);
  x ^= x >>> 13;
  x = Math.imul(x, 3266489917);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

// Take n distinct items from a list in a stable order that depends only on the seed.
function pick(list, n, rnd, salt) {
  const pool = [...list];
  const out = [];
  while (out.length < n && pool.length) out.push(pool.splice(Math.floor(rnd(salt + out.length) * pool.length), 1)[0]);
  return out;
}

/**
 * Damage level and the repainted/replaced parts for one car.
 * Targets about 60% of cars with no damage or minor damage overall.
 * Older cars are somewhat more likely to carry a record.
 * @param {(salt:number)=>number} rnd stable random source for this car
 * @param {number} age model-year age in years
 */
export function damageFor(rnd, age) {
  const none = Math.min(0.46, Math.max(0.26, 0.46 - 0.009 * age));
  const minor = 0.21;
  const major = 0.08 + 0.004 * age;
  const roll = rnd(1);
  const level = roll < none ? "none" : roll < none + minor ? "minor" : roll < 1 - major ? "moderate" : "major";
  const bodyWork = {};
  if (level === "none") return { damageLevel: level, bodyWork };

  const zone = ZONE_NAMES[Math.floor(rnd(2) * ZONE_NAMES.length)];
  if (level === "minor") {
    for (const part of pick(ZONES[zone], 1 + Math.floor(rnd(3) * 2), rnd, 10)) bodyWork[part] = "painted";
  } else if (level === "moderate") {
    const parts = pick(ZONES[zone], 2 + Math.floor(rnd(3) * 2), rnd, 20);
    for (const part of parts) bodyWork[part] = "painted";
    if (rnd(4) < 0.45) bodyWork[parts[0]] = "replaced";
    if (rnd(5) < 0.3) {
      const other = ZONE_NAMES.filter(name => name !== zone);
      bodyWork[pick(ZONES[other[Math.floor(rnd(6) * other.length)]], 1, rnd, 30)[0]] ??= "painted";
    }
  } else {
    const parts = pick(ZONES[zone], 3 + Math.floor(rnd(3) * 2), rnd, 40);
    const replaced = 1 + Math.floor(rnd(7) * 3);
    parts.forEach((part, i) => { bodyWork[part] = i < replaced ? "replaced" : "painted"; });
    const other = ZONE_NAMES.filter(name => name !== zone);
    for (const part of pick(ZONES[other[Math.floor(rnd(8) * other.length)]], 2, rnd, 50)) bodyWork[part] ??= "painted";
    if (rnd(9) < 0.15) bodyWork.roof = rnd(11) < 0.5 ? "replaced" : "painted";
  }
  return { damageLevel: level, bodyWork };
}

// How much the damage record lowers the asking price.
export const DAMAGE_PRICE = { none: 1, minor: 0.98, moderate: 0.91, major: 0.8 };
