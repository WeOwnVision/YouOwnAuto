import test from "node:test";
import assert from "node:assert/strict";
import { ProvenanceGuard } from "../lib/provenance-guard.js";
import { TraceBus } from "../runtime/trace.js";

const VIN = "2HKRW1H50JH000001";

test("ProvenanceGuard never lets receipt.args or failed ok:false results self-confirm a VIN", () => {
  const guard = new ProvenanceGuard();

  // Tool failed (ok: false), even though args contained the VIN.
  const failedReport = guard.verifyResponse(`Checked ${VIN}: VERIFIED_CLEAN.`, {
    receipts: [
      {
        tool: "website_audit_vin_live",
        args: { vin: VIN },
        result: { ok: false, reason: `vPIC could not decode ${VIN}` },
      },
    ],
    remoteResults: [],
    toolCalls: [
      {
        tool: "website_audit_vin_live",
        status: "ok",
        resultPreview: JSON.stringify({ ok: false, reason: `vPIC could not decode ${VIN}` }),
      },
    ],
  });
  assert.equal(failedReport.status, "HALLUCINATION_DETECTED");
  assert.deepEqual(failedReport.ungroundedTokens, [VIN, "VERIFIED_CLEAN"]);
  assert.equal(failedReport.sourcesCount, 0);

  // Even when another read succeeded, args of a tool cannot confirm an unreturned VIN.
  const mixedReport = guard.verifyResponse(`Checked ${VIN}.`, {
    receipts: [
      {
        tool: "website_get_site_state",
        args: { hintVin: VIN },
        result: { ok: true, brand: "YourOwnAuto" },
      },
    ],
    remoteResults: [],
    toolCalls: [],
  });
  assert.equal(mixedReport.status, "HALLUCINATION_DETECTED");
  assert.deepEqual(mixedReport.ungroundedTokens, [VIN]);
});

test("ProvenanceGuard flags UNVERIFIED_NUMBER when tool receipts lack that metric", () => {
  const guard = new ProvenanceGuard();
  const report = guard.verifyResponse(
    "This car has 0 recalls, 45 MPG, a 5-star rating, and costs $18,500.",
    {
      receipts: [
        {
          tool: "website_get_site_state",
          args: {},
          result: { ok: true, brand: "YourOwnAuto" },
        },
      ],
      remoteResults: [],
      toolCalls: [],
    }
  );
  assert.equal(report.status, "UNVERIFIED_NUMBER");
  assert.equal(report.unverifiedNumbers.length, 4);
  assert.deepEqual(
    report.unverifiedNumbers.map((n) => n.kind),
    ["recalls", "mpg", "stars", "prices"]
  );
});

test("ProvenanceGuard flags MISMATCHED_METRIC when reply contradicts verified tool numbers", () => {
  const guard = new ProvenanceGuard();
  const researchReceipt = {
    tool: "website_research_model",
    args: { make: "Honda", model: "CR-V", year: 2018 },
    result: {
      ok: true,
      recalls: { total: 3, overTheAir: 0, hardware: 3, campaigns: [] },
      complaints: { total: 142, crashes: 2, fires: 0 },
      safetyRatings: [{ description: "AWD", overall: "5", front: "5", side: "5", rollover: "4" }],
      fuelEconomy: [{ combinedMpg: 29, cityMpg: 27, highwayMpg: 33, annualFuelCostUsd: 1650 }],
    },
  };

  // Fabricated recall count ("0 recalls" vs actual 3)
  const wrongRecalls = guard.verifyResponse("The 2018 CR-V has 0 recalls and 29 MPG.", {
    receipts: [researchReceipt],
    remoteResults: [],
    toolCalls: [],
  });
  assert.equal(wrongRecalls.status, "MISMATCHED_METRIC");
  assert.equal(wrongRecalls.mismatchedMetrics[0].kind, "recalls");
  assert.equal(wrongRecalls.mismatchedMetrics[0].value, 0);

  // Fabricated MPG ("45 MPG" vs actual 27/29/33)
  const wrongMpg = guard.verifyResponse("The 2018 CR-V has 3 recalls and gets 45 MPG.", {
    receipts: [researchReceipt],
    remoteResults: [],
    toolCalls: [],
  });
  assert.equal(wrongMpg.status, "MISMATCHED_METRIC");
  assert.equal(wrongMpg.mismatchedMetrics[0].kind, "mpg");
  assert.equal(wrongMpg.mismatchedMetrics[0].value, 45);

  // Fabricated star rating ("3-star" vs actual 5 / 4)
  const wrongStars = guard.verifyResponse("It earned a 3-star crash rating with 3 recalls.", {
    receipts: [researchReceipt],
    remoteResults: [],
    toolCalls: [],
  });
  assert.equal(wrongStars.status, "MISMATCHED_METRIC");
  assert.equal(wrongStars.mismatchedMetrics[0].kind, "stars");
});

test("ProvenanceGuard marks accurate local, listing, and partner numeric claims GROUNDED", () => {
  const guard = new ProvenanceGuard({ frontMan: "concierge_assistant", topOrigin: "127.0.0.1:8080" });
  const bus = new TraceBus();
  guard.attachTraceBus(bus);

  bus.start("run", { input: "Research 2018 CR-V and check listing" });
  guard.recordReceipt("website_research_model", { make: "Honda", model: "CR-V", year: 2018 }, {
    ok: true,
    recalls: { total: 3, campaigns: [{ campaignNumber: "18V268000" }] },
    complaints: { total: 142 },
    safetyRatings: [{ overall: "5" }],
    fuelEconomy: [{ combinedMpg: 29, annualFuelCostUsd: 1650 }],
  });
  guard.recordReceipt("website_get_listing", { id: "C105" }, {
    ok: true,
    listing: { id: "C105", price: 20400, mpg: 29 },
  });
  bus.note("agent_result", {
    origin: "localhost:8081",
    network: "carproof_audit_node",
    agent: "vin_audit_specialist",
    text: `Audited ${VIN}: CLAIM_MISMATCH, 1 recall (18V268000), 30 MPG, 5-star.`,
  });
  bus.note("agent_result", {
    origin: "127.0.0.1:8080",
    network: "carproof_concierge",
    agent: "concierge_assistant",
    text: `Listing C105 ($20,400) for ${VIN} is CLAIM_MISMATCH. Model-year record shows 3 recalls (18V268000), 142 complaints, 5-star rating, 29 MPG ($1,650/yr).`,
  });

  assert.equal(guard.lastVerification.status, "GROUNDED");
  assert.deepEqual(guard.lastVerification.ungroundedTokens, []);
  assert.deepEqual(guard.lastVerification.unverifiedNumbers, []);
  assert.deepEqual(guard.lastVerification.mismatchedMetrics, []);
});

test("ProvenanceGuard ignores model years preceding the word recalls", () => {
  const guard = new ProvenanceGuard();
  const report = guard.verifyResponse("Reviewing the 2019 recalls summary: 2 recalls found.", {
    receipts: [
      {
        tool: "website_research_model",
        args: {},
        result: { ok: true, recalls: { total: 2 } },
      },
    ],
    remoteResults: [],
    toolCalls: [],
  });
  assert.equal(report.status, "GROUNDED");
});

test("ProvenanceGuard binds metrics per model in multi-car comparisons and catches cross-car swaps", () => {
  const guard = new ProvenanceGuard();
  const compareReceipt = {
    tool: "website_compare_models",
    args: { items: [{ make: "Honda", model: "CR-V", year: 2019 }, { make: "Toyota", model: "RAV4", year: 2019 }] },
    result: {
      ok: true,
      rows: [
        { ok: true, make: "Honda", model: "CR-V", year: 2019, totalRecalls: 3, totalComplaints: 142, combinedMpg: 29 },
        { ok: true, make: "Toyota", model: "RAV4", year: 2019, totalRecalls: 8, totalComplaints: 916, combinedMpg: 35 },
      ],
    },
  };

  const accurate = guard.verifyResponse(
    "The 2019 CR-V has 3 recalls and 29 MPG, while the 2019 RAV4 has 8 recalls and 35 MPG.",
    { receipts: [compareReceipt], remoteResults: [], toolCalls: [] }
  );
  assert.equal(accurate.status, "GROUNDED");

  const swapped = guard.verifyResponse(
    "The 2019 CR-V has 8 recalls and 35 MPG, while the 2019 RAV4 has 3 recalls and 29 MPG.",
    { receipts: [compareReceipt], remoteResults: [], toolCalls: [] }
  );
  assert.equal(swapped.status, "MISMATCHED_METRIC");
  assert.equal(swapped.mismatchedMetrics.length, 4);
  assert.equal(swapped.mismatchedMetrics[0].entity, "CR-V");
});
