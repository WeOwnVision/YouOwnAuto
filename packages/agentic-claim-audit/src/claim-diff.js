/**
 * Deterministic Claim-Diff & NHTSA Telemetry Normalizer (MIT License)
 *
 * Zero-dependency browser/Node ES module for the Open Agentic Web.
 * Compares unverified seller/listing assertions against authoritative NHTSA
 * vPIC, Recalls, and Consumer Complaints records without relying on LLM guesswork.
 */

import { compareAwd } from "./vin-evidence.js";

export class ClaimDiffEngine {
  /**
   * Normalize drivetrain strings across dealer listings and NHTSA vPIC DriveType values.
   *
   * @param {string|null|undefined} value
   * @returns {string}
   */
  static normalizeDrivetrain(value) {
    const raw = String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
    if (!raw) return "";
    if (/(awd|all[- ]?wheel|4wd|4x4|4-wheel|quattro|xdrive|4matic|symmetrical)/.test(raw)) {
      return "AWD/4WD";
    }
    if (/(fwd|front[- ]?wheel|4x2|2wd)/.test(raw)) {
      return "FWD/2WD";
    }
    if (/(rwd|rear[- ]?wheel)/.test(raw)) {
      return "RWD";
    }
    return raw.toUpperCase();
  }

  /**
   * Normalize fuel/powertrain strings.
   *
   * @param {string|null|undefined} value
   * @returns {string}
   */
  static normalizeFuel(value) {
    const raw = String(value || "").trim().toLowerCase();
    if (!raw) return "";
    if (/(plug-in|phev|hybrid)/.test(raw)) return "Hybrid";
    if (/(electric|bev|\bev\b)/.test(raw)) return "Electric";
    if (/(gasoline|gas|petrol|unleaded)/.test(raw)) return "Gasoline";
    if (/diesel/.test(raw)) return "Diesel";
    return raw;
  }

  /**
   * Parse engine displacement in liters rounded to 1 decimal place (e.g. "2.9988L" -> 3.0).
   *
   * @param {string|number|null|undefined} value
   * @returns {number|null}
   */
  static parseDisplacementL(value) {
    if (value === null || value === undefined || value === "") return null;
    const match = String(value).match(/(\d+(?:\.\d+)?)/);
    if (!match) return null;
    const num = Number.parseFloat(match[1]);
    if (!Number.isFinite(num) || num <= 0 || num > 15) return null;
    return Math.round(num * 10) / 10;
  }

  /**
   * Validate ISO 3779 17-character VIN syntax and 9th-position check digit.
   *
   * @param {string} vin
   * @returns {{ valid: boolean, normalized: string, reason?: string }}
   */
  static validateVin(vin) {
    const normalized = String(vin || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (normalized.length !== 17) {
      return { valid: false, normalized, reason: `VIN must be 17 characters (got ${normalized.length}).` };
    }
    if (/[IOQ]/.test(normalized)) {
      return { valid: false, normalized, reason: "VIN cannot contain letters I, O, or Q." };
    }
    const map = {
      A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8,
      J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9,
      S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9,
      "0": 0, "1": 1, "2": 2, "3": 3, "4": 4, "5": 5, "6": 6, "7": 7, "8": 8, "9": 9,
    };
    const weights = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];
    let sum = 0;
    for (let i = 0; i < 17; i += 1) {
      if (i === 8) continue;
      const val = map[normalized[i]];
      if (val === undefined) {
        return { valid: false, normalized, reason: `Invalid VIN character at position ${i + 1}.` };
      }
      sum += val * weights[i];
    }
    const rem = sum % 11;
    const expected = rem === 10 ? "X" : String(rem);
    if (normalized[8] !== expected) {
      return {
        valid: false,
        normalized,
        reason: `ISO 3779 check digit mismatch at position 9 (got ${normalized[8]}, expected ${expected}).`,
      };
    }
    return { valid: true, normalized };
  }

  /**
   * Extract plain decoded fields from a raw NHTSA vPIC DecodeVinValues Results[0] object.
   *
   * @param {Record<string, string>} vpicRow
   * @returns {object}
   */
  static extractVpicSummary(vpicRow) {
    const r = vpicRow || {};
    return {
      vin: r.VIN || "",
      errorCode: String(r.ErrorCode || ""),
      errorText: r.ErrorText || "",
      year: r.ModelYear ? Number(r.ModelYear) : null,
      make: (r.Make || "").trim(),
      model: (r.Model || "").trim(),
      trim: (r.Trim || "").trim(),
      series: (r.Series || "").trim(),
      drivetrain: (r.DriveType || "").trim(),
      bodyClass: (r.BodyClass || "").trim(),
      fuelType: (r.FuelTypePrimary || "").trim(),
      displacementL: ClaimDiffEngine.parseDisplacementL(r.DisplacementL),
      cylinders: r.EngineCylinders ? Number(r.EngineCylinders) : null,
      transmission: (r.TransmissionStyle || "").trim(),
      plantCountry: (r.PlantCountry || "").trim(),
    };
  }

  /**
   * Aggregate raw NHTSA Consumer Complaints records into empirical component failure telemetry.
   *
   * @param {Array<object>} results
   * @returns {object}
   */
  static aggregateComplaints(results) {
    const rows = Array.isArray(results) ? results : [];
    const componentCounts = new Map();
    let crashes = 0;
    let fires = 0;
    let injuries = 0;
    let deaths = 0;

    for (const row of rows) {
      if (row.crash === "Y" || row.crash === true) crashes += 1;
      if (row.fire === "Y" || row.fire === true) fires += 1;
      injuries += Number(row.numberOfInjuries || 0);
      deaths += Number(row.numberOfDeaths || 0);

      const rawComp = String(row.components || "OTHER");
      const parts = rawComp.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
      const seenInRow = new Set();
      for (const part of parts.length ? parts : ["OTHER"]) {
        const key = part.toUpperCase();
        if (seenInRow.has(key)) continue;
        seenInRow.add(key);
        componentCounts.set(key, (componentCounts.get(key) || 0) + 1);
      }
    }

    const topComponents = Array.from(componentCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([component, count]) => ({ component, count }));

    const recentSamples = rows.slice(0, 3).map((row) => ({
      odiNumber: row.odiNumber || "",
      dateOfIncident: row.dateOfIncident || "",
      components: row.components || "",
      summary: String(row.summary || "").slice(0, 260),
    }));

    return {
      totalComplaints: rows.length,
      crashes,
      fires,
      injuries,
      deaths,
      topComponents,
      recentSamples,
    };
  }

  /**
   * Summarize raw NHTSA Recalls records, distinguishing OTA vs hardware remedies and park-it alerts.
   *
   * @param {Array<object>} results
   * @returns {object}
   */
  static summarizeRecalls(results) {
    const rows = Array.isArray(results) ? results : [];
    let otaCount = 0;
    let parkItCount = 0;
    let parkOutsideCount = 0;

    const campaigns = rows.map((row) => {
      const ota = Boolean(row.overTheAirUpdate);
      const parkIt = Boolean(row.parkIt);
      const parkOutside = Boolean(row.parkOutSide);
      if (ota) otaCount += 1;
      if (parkIt) parkItCount += 1;
      if (parkOutside) parkOutsideCount += 1;
      return {
        campaignNumber: row.NHTSACampaignNumber || "",
        reportDate: row.ReportReceivedDate || "",
        component: row.Component || "",
        summary: String(row.Summary || "").slice(0, 240),
        consequence: String(row.Consequence || "").slice(0, 180),
        remedy: String(row.Remedy || "").slice(0, 180),
        overTheAirUpdate: ota,
        parkIt,
        parkOutside,
      };
    });

    return {
      totalRecalls: rows.length,
      otaCount,
      hardwareRecallCount: rows.length - otaCount,
      parkItCount,
      parkOutsideCount,
      campaigns: campaigns.slice(0, 8),
    };
  }

  /**
   * Deterministically diff seller/listing claims against decoded NHTSA vPIC specs and safety telemetry.
   *
   * @param {object} claimed
   * @param {object} decoded
   * @param {object} [recallSummary]
   * @param {object} [complaintSummary]
   * @returns {object}
   */
  static diffVehicleClaims(claimed, decoded, recallSummary = null, complaintSummary = null) {
    const c = claimed || {};
    const d = decoded || {};
    const fields = [];
    let mismatchCount = 0;
    let verifiedCount = 0;

    const addField = (field, label, claimedVal, decodedVal, status, detail) => {
      if (status === "mismatch") mismatchCount += 1;
      if (status === "verified") verifiedCount += 1;
      fields.push({ field, label, claimed: claimedVal ?? null, decoded: decodedVal ?? null, status, detail });
    };

    if (c.year !== undefined && c.year !== null && c.year !== "") {
      if (!d.year) {
        addField("year", "Model Year", c.year, null, "unverified", "NHTSA vPIC returned no model year.");
      } else if (Number(c.year) === Number(d.year)) {
        addField("year", "Model Year", Number(c.year), d.year, "verified", "Matches NHTSA VIN decode.");
      } else {
        addField("year", "Model Year", Number(c.year), d.year, "mismatch", `Seller claims ${c.year}, VIN decodes to ${d.year}.`);
      }
    }

    if (c.make) {
      if (!d.make) {
        addField("make", "Make", c.make, null, "unverified", "NHTSA vPIC returned no make.");
      } else if (c.make.trim().toLowerCase() === d.make.trim().toLowerCase()) {
        addField("make", "Make", c.make, d.make, "verified", "Matches NHTSA VIN decode.");
      } else {
        addField("make", "Make", c.make, d.make, "mismatch", `Seller claims ${c.make}, VIN decodes to ${d.make}.`);
      }
    }

    if (c.model) {
      if (!d.model) {
        addField("model", "Model", c.model, null, "unverified", "NHTSA vPIC returned no model.");
      } else {
        const cm = c.model.trim().toLowerCase();
        const dm = d.model.trim().toLowerCase();
        if (cm === dm || dm.includes(cm) || cm.includes(dm)) {
          addField("model", "Model", c.model, d.model, "verified", "Matches NHTSA VIN decode.");
        } else {
          addField("model", "Model", c.model, d.model, "mismatch", `Seller claims ${c.model}, VIN decodes to ${d.model}.`);
        }
      }
    }

    if (c.drivetrain) {
      const cDrive = ClaimDiffEngine.normalizeDrivetrain(c.drivetrain);
      const dDrive = ClaimDiffEngine.normalizeDrivetrain(d.drivetrain);
      if (!dDrive) {
        addField("drivetrain", "Drivetrain", c.drivetrain, null, "unverified", "NHTSA vPIC does not specify DriveType for this VIN.");
      } else if (compareAwd(c.drivetrain) === "confirmed" && compareAwd(d.drivetrain) === "unclear") {
        addField("drivetrain", "Drivetrain", c.drivetrain, d.drivetrain, "unverified", "This drive category does not explicitly confirm AWD.");
      } else if (cDrive === dDrive) {
        addField("drivetrain", "Drivetrain", c.drivetrain, d.drivetrain, "verified", `Both normalize to ${dDrive}.`);
      } else {
        addField("drivetrain", "Drivetrain", c.drivetrain, d.drivetrain, "mismatch", `Seller claims ${c.drivetrain} (${cDrive}), VIN decodes to ${d.drivetrain} (${dDrive}).`);
      }
    }

    if (c.trim) {
      if (!d.trim) {
        addField("trim", "Trim", c.trim, null, "unverified", "NHTSA vPIC did not isolate a single trim string.");
      } else {
        const ct = c.trim.trim().toLowerCase();
        const dt = d.trim.trim().toLowerCase();
        const cTokens = ct.split(/[\s,/+-]+/).filter(Boolean);
        const matches = dt === ct || dt.includes(ct) || ct.includes(dt) || cTokens.some((tok) => dt.split(/[\s,/+-]+/).includes(tok));
        if (matches) {
          addField("trim", "Trim", c.trim, d.trim, "verified", "Listing trim aligns with NHTSA trim family.");
        } else {
          addField("trim", "Trim", c.trim, d.trim, "mismatch", `Seller claims "${c.trim}", VIN decodes to "${d.trim}".`);
        }
      }
    }

    if (c.engineDisplacementL !== undefined && c.engineDisplacementL !== null && c.engineDisplacementL !== "") {
      const cDisp = ClaimDiffEngine.parseDisplacementL(c.engineDisplacementL);
      const dDisp = d.displacementL;
      if (dDisp === null) {
        addField("engineDisplacementL", "Engine Displacement", `${cDisp}L`, null, "unverified", "NHTSA vPIC returned no engine displacement.");
      } else if (Math.abs(cDisp - dDisp) <= 0.15) {
        addField("engineDisplacementL", "Engine Displacement", `${cDisp}L`, `${dDisp}L`, "verified", "Engine size matches NHTSA VIN decode.");
      } else {
        addField("engineDisplacementL", "Engine Displacement", `${cDisp}L`, `${dDisp}L`, "mismatch", `Seller claims ${cDisp}L, VIN decodes to ${dDisp}L.`);
      }
    }

    if (c.fuelType) {
      const cFuel = ClaimDiffEngine.normalizeFuel(c.fuelType);
      const dFuel = ClaimDiffEngine.normalizeFuel(d.fuelType);
      if (!dFuel) {
        addField("fuelType", "Fuel Type", c.fuelType, null, "unverified", "NHTSA vPIC returned no fuel type.");
      } else if (cFuel === dFuel) {
        addField("fuelType", "Fuel Type", c.fuelType, d.fuelType, "verified", "Matches NHTSA fuel type.");
      } else {
        addField("fuelType", "Fuel Type", c.fuelType, d.fuelType, "mismatch", `Seller claims ${c.fuelType}, VIN decodes to ${d.fuelType}.`);
      }
    }

    const alerts = [];
    if (c.claimsZeroRecalls && recallSummary && recallSummary.totalRecalls > 0) {
      mismatchCount += 1;
      fields.push({
        field: "recallsClaim",
        label: "Recall-Free Claim",
        claimed: "Zero recalls claimed",
        decoded: `${recallSummary.totalRecalls} NHTSA campaign(s)`,
        status: "mismatch",
        detail: `Listing asserts zero recalls, but NHTSA lists ${recallSummary.totalRecalls} campaign(s) for this model year.`,
      });
    }

    if (recallSummary) {
      if (recallSummary.parkItCount > 0) {
        alerts.push(`CRITICAL: ${recallSummary.parkItCount} NHTSA "Do Not Drive / Park It" recall(s) recorded.`);
      }
      if (recallSummary.hardwareRecallCount >= 5) {
        alerts.push(`High hardware recall volume (${recallSummary.hardwareRecallCount} non-OTA campaigns). Verify recall completion via dealer/NHTSA VIN check.`);
      }
    }
    if (complaintSummary) {
      if (complaintSummary.totalComplaints >= 1000) {
        alerts.push(`Elevated NHTSA owner complaint volume (${complaintSummary.totalComplaints} filings). Top component: ${complaintSummary.topComponents[0]?.component || "N/A"}.`);
      }
      if (complaintSummary.fires > 0 || complaintSummary.deaths > 0) {
        alerts.push(`Safety telemetry flags ${complaintSummary.fires} fire report(s) and ${complaintSummary.deaths} fatality report(s) in NHTSA filings.`);
      }
    }

    let verdict = "VERIFIED_CLEAN";
    if (mismatchCount > 0) {
      verdict = "CLAIM_MISMATCH";
    } else if (alerts.length > 0) {
      verdict = "CAUTION_TELEMETRY";
    }

    return {
      verdict,
      mismatchCount,
      verifiedCount,
      fields,
      alerts,
    };
  }
}
