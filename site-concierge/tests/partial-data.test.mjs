// NHTSA and EPA often answer only some of the queries behind one report (HTTP 504 under load).
// A partial answer must never be shown as the whole count, nor as proof that a drivetrain was not offered.
import test from "node:test";
import assert from "node:assert/strict";
import { VehicleResearch } from "../lib/vehicle-research.js";
import { countOf } from "../nhtsa-record.js";
import { claimResult } from "../listing-page.js";

VehicleResearch.RETRY_DELAY_MS = 1;
const RAV4 = { make: "Toyota", model: "RAV4", year: 2020 };
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const html = (status) => ({ ok: status < 400, status, json: async () => { throw new SyntaxError("Unexpected token '<'"); } });
const complaints = (from, n) => Array.from({ length: n }, (_, i) => ({ odiNumber: from + i, components: "ENGINE", crash: false, fire: false }));

/** A 2020 RAV4 whose record is split between "RAV4" and "RAV4 HYBRID". broken(url, attempt) returns a response or null. */
function source(broken = () => null) {
  const seen = new Map();
  const fetchImpl = async (input) => {
    const url = decodeURIComponent(String(input));
    seen.set(url, (seen.get(url) || 0) + 1);
    const bad = broken(url, seen.get(url));
    if (bad) return bad;
    if (/GetModelsForMakeYear/i.test(url)) return json({ Results: [{ Model_Name: "RAV4" }] });
    if (/products\/vehicle\/models/.test(url)) return json({ results: [{ model: "RAV4" }, { model: "RAV4 HYBRID" }] });
    if (/SafetyRatings\/VehicleId/.test(url)) return json({ Results: [{ VehicleDescription: "2020 Toyota RAV4 SUV AWD", OverallRating: "5" }] });
    if (/SafetyRatings\/.*\/model\//.test(url)) return json({ Results: [{ VehicleId: 1, VehicleDescription: "2020 Toyota RAV4 SUV AWD" }] });
    if (/SafetyRatings/.test(url)) return json({ Results: [{ Model: "RAV4" }] });
    if (/recallsByVehicle/.test(url)) return json({ results: /HYBRID/.test(url) ? [{ NHTSACampaignNumber: "B1", Component: "X" }] : [{ NHTSACampaignNumber: "A1", Component: "X" }, { NHTSACampaignNumber: "A2", Component: "X" }] });
    if (/complaintsByVehicle/.test(url)) return json({ results: /HYBRID/.test(url) ? complaints(9000, 13) : complaints(1, 52) });
    if (/menu\/make/.test(url)) return json({ menuItem: [{ value: "Toyota" }] });
    if (/menu\/model/.test(url)) return json({ menuItem: [{ value: "RAV4" }, { value: "RAV4 AWD" }] });
    if (/menu\/options/.test(url)) return json({ menuItem: [{ text: "Auto", value: /AWD/.test(url) ? "2" : "1" }] });
    if (/ws\/rest\/vehicle\/\d/.test(url)) return json({ id: url.at(-1), model: "RAV4", drive: url.endsWith("2") ? "All-Wheel Drive" : "Front-Wheel Drive", comb08: 30 });
    return json({ Results: [], results: [] });
  };
  return { fetchImpl, seen };
}
const research = (broken) => {
  VehicleResearch.recordCache.clear();
  const s = source(broken);
  return VehicleResearch.researchModel(RAV4, { fetchImpl: s.fetchImpl }).then((report) => ({ report, seen: s.seen }));
};
const warned = (report, name) => report.warnings.find((w) => w.startsWith(name)) || "";

test("a complete answer adds up every model name and carries no warning", async () => {
  const { report } = await research();
  assert.equal(report.recallSummary.totalRecalls, 3);
  assert.equal(report.complaintSummary.totalComplaints, 65);
  assert.deepEqual(report.warnings, []);
  assert.equal(report.provenance.recallsDegraded || report.provenance.complaintsDegraded || report.provenance.safetyDegraded || report.provenance.fuelDegraded, false);
});

test("one failed model name makes the count incomplete, not whole", async () => {
  const { report } = await research((url) => (/complaintsByVehicle.*model=RAV4&/.test(url) ? html(504) : null));
  assert.equal(report.complaintSummary.totalComplaints, 13);
  assert.equal(report.provenance.complaintsDegraded, true);
  assert.equal(report.provenance.recallsDegraded, false);
  assert.match(warned(report, "Complaints incomplete"), /at least 13/);
  assert.equal(report.concern.level, "UNKNOWN", "part of the record cannot prove low concern");
});

test("a failed list of model names makes both counts incomplete", async () => {
  const { report } = await research((url) => (/products\/vehicle\/models/.test(url) ? html(504) : null));
  assert.equal(report.provenance.recallsDegraded, true);
  assert.equal(report.provenance.complaintsDegraded, true);
});

test("HTTP 200 with an unreadable body is a failure, not zero", async () => {
  const { report } = await research((url) => (/recallsByVehicle/.test(url) ? html(200) : null));
  assert.equal(report.provenance.recallsDegraded, true);
  assert.match(warned(report, "Recalls"), /^Recalls unavailable/);
});

test("a short outage is retried once and leaves no trace", async () => {
  const { report, seen } = await research((url, attempt) => (/api\.nhtsa\.gov|fueleconomy/.test(url) && attempt === 1 ? html(504) : null));
  assert.equal(report.complaintSummary.totalComplaints, 65);
  assert.equal(report.recallSummary.totalRecalls, 3);
  assert.equal(report.safetyRatings.variants.length > 0, true);
  assert.deepEqual(report.warnings, []);
  assert.ok(Math.max(...seen.values()) <= 2);
});

test("crash ratings that did not load are not \"not rated\"", async () => {
  const { report } = await research((url) => (/SafetyRatings\/VehicleId/.test(url) ? html(504) : null));
  assert.equal(report.safetyRatings, null);
  assert.equal(report.provenance.safetyDegraded, true);
  assert.match(warned(report, "Crash tests"), /unavailable/);
  assert.match(VehicleResearch.comparisonRow(report).warnings.join(" "), /Crash tests unavailable/);
});

test("the yearly complaint count refuses a partial total", async () => {
  const s = source((url) => (/complaintsByVehicle.*HYBRID/.test(url) ? html(504) : null));
  assert.equal((await VehicleResearch.complaintCounts("Toyota", "RAV4", 2020, { fetchImpl: s.fetchImpl })).ok, false);
});

test("a shown count prefers the shipped total over a partial one", () => {
  const partial = { warnings: ["Complaints incomplete: at least 13."] };
  assert.deepEqual(countOf(partial, "Complaints", 13, 665), { value: 665, saved: true, atLeast: false });
  assert.deepEqual(countOf(partial, "Complaints", 700, 665), { value: 700, saved: false, atLeast: true });
  assert.deepEqual(countOf(partial, "Complaints", 13, undefined), { value: 13, saved: false, atLeast: true });
  assert.deepEqual(countOf({ warnings: ["Recalls unavailable: HTTP 504."] }, "Recalls", 0, undefined), { value: null, saved: false, atLeast: false });
  assert.deepEqual(countOf({ warnings: [] }, "Recalls", 0, 0), { value: 0, saved: false, atLeast: false });
  assert.deepEqual(countOf({ warnings: [] }, "Recalls", 6, 5), { value: 6, saved: false, atLeast: false });
  assert.deepEqual(countOf(partial, "Recalls", 0, 5), { value: 5, saved: true, atLeast: false });
});

test("\"Not offered\" needs EPA's full list, not only its lab test cars", async () => {
  const car = { drivetrain: "AWD", year: 2018, model: "CR-V" };
  const lab = { specs: { powertrains: [{ drive: "Front-Wheel Drive" }] }, provenance: {} };
  assert.equal(claimResult({ ...lab, fuelEconomy: null }, car).title, "Cannot compare yet");
  const fuel = { matchedEpaModels: ["CR-V FWD"], variants: [{ drive: "Front-Wheel Drive" }] };
  assert.equal(claimResult({ ...lab, fuelEconomy: fuel, provenance: { fuelDegraded: true } }, car).title, "Cannot compare yet");
  assert.equal(claimResult({ ...lab, fuelEconomy: fuel, provenance: { fuelDegraded: false } }, car).title, "Not offered");
  assert.equal(claimResult({ ...lab, fuelEconomy: { ...fuel, matchedEpaModels: ["CR-V FWD", "CR-V AWD"] }, provenance: { fuelDegraded: true } }, car).title, "Claim is possible");
  assert.equal(claimResult({ ...lab, fuelEconomy: fuel }, car).title, "Cannot compare yet", "a report saved before this check has no EPA status");

  const { report } = await research((url) => (/ws\/rest\/vehicle\/2$|options.*AWD/.test(url) ? html(504) : null));
  assert.equal(report.provenance.fuelDegraded, true);
});
