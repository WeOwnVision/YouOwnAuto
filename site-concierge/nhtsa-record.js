// NHTSA's recall and owner complaint counts of a listing's model year (data/nhtsa-counts.js), for
// cards and for the agent's choice, where the live records would take too long to load.
import { VehicleResearch } from "./lib/vehicle-research.js";

let loading = null;
/** Loads the counts once. @returns {Promise<(car) => object|null>} the record of a listing's model year */
export function loadRecords() {
  loading ??= import("./data/nhtsa-counts.js").then(({ NHTSA_COUNTS: { date, models } }) => ({ claimed: { make, model, year } }) => {
    const row = models[`${VehicleResearch.normalizeMake(make)}|${VehicleResearch.modelKey(model)}`]?.[year];
    if (!row) return null;
    const [recalls, urgent, complaints, crashes, fires, hurt] = row;
    return { recalls, urgent, complaints, crashes, fires, hurt, date };
  }).catch(() => () => null);
  return loading;
}

/** "8 recalls · 1,116 owner complaints" */
export function recordText(record) {
  if (!record) return "";
  const count = (n, word) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
  return `${count(record.recalls, "recall")} · ${count(record.complaints, "owner complaint")}`;
}
