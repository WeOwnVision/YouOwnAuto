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

/** True when a report's source gave no answer or only part of one. name: "Recalls", "Complaints" or "Crash tests". */
export const partial = (report, name) => (report?.warnings || []).some((w) => w.startsWith(`${name} unavailable`) || w.startsWith(`${name} incomplete`));

/**
 * The count to show for a model year. The live count wins, except where it found nothing or is
 * incomplete and NHTSA's shipped file has more. value null: not known.
 */
export function countOf(report, name, live, kept) {
  const missing = partial(report, name);
  if (kept > 0 && (missing ? kept >= (live || 0) : !live)) return { value: kept, saved: true, atLeast: false };
  return { value: missing && !live ? null : live || 0, saved: false, atLeast: missing && live > 0 };
}

/** countOf as text: "665", "13+" (at least 13) or "No answer". */
export const countText = ({ value, atLeast }) => (value === null ? "No answer" : value.toLocaleString("en-US") + (atLeast ? "+" : ""));

/** "8 recalls · 1,116 owner complaints" */
export function recordText(record) {
  if (!record) return "";
  const count = (n, word) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
  return `${count(record.recalls, "recall")} · ${count(record.complaints, "owner complaint")}`;
}
