import { App } from "./script.js";
import { driveLabel } from "./drive-label.js";

const CLAIMED_SCHEMA = {
  type: "object",
  additionalProperties: false,
  description: "Optional seller claims to diff against NHTSA factory data.",
  properties: {
    year: { type: "integer", minimum: 1980, maximum: 2030 },
    make: { type: "string", maxLength: 40 },
    model: { type: "string", maxLength: 60 },
    trim: { type: "string", maxLength: 60 },
    drivetrain: { type: "string", maxLength: 30 },
    engineDisplacementL: { type: "number", minimum: 0.5, maximum: 12 },
    fuelType: { type: "string", maxLength: 30 },
    claimsZeroRecalls: { type: "boolean" },
  },
};

export const AUDIT_VIN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["vin"],
  properties: {
    vin: {
      type: "string",
      minLength: 1,
      maxLength: 32,
      description: "17-character ISO 3779 VIN (no I, O, or Q).",
    },
    claimed: CLAIMED_SCHEMA,
  },
};

export const BATCH_AUDIT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: {
    items: {
      type: "array",
      minItems: 1,
      maxItems: 5,
      description: "Up to 5 VIN audit items to verify in one call.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["vin"],
        properties: {
          vin: { type: "string", minLength: 1, maxLength: 32 },
          claimed: CLAIMED_SCHEMA,
        },
      },
    },
  },
};

class AuditNodeActions {
  static registerActions(actions) {
    actions.register(driveLabel);
    actions.register({
      name: "audit_vin_live",
      description:
        "Decode one 17-character VIN via live NHTSA vPIC, fetch Recalls, Complaints, 5-Star SafetyRatings, and EPA FuelEconomy.gov MPG/annual fuel cost, and run deterministic ClaimDiff.",
      effect: "read",
      inputSchema: AUDIT_VIN_SCHEMA,
      execute: (args) => App.page.auditVinLive(args),
    });

    actions.register({
      name: "batch_audit_vins",
      description:
        "Verify up to 5 VINs in parallel against NHTSA vPIC, Recalls, Complaints, 5-Star SafetyRatings, FuelEconomy.gov, and ClaimDiff in a single call.",
      effect: "read",
      inputSchema: BATCH_AUDIT_SCHEMA,
      execute: (args) => App.page.batchAuditVins(args),
    });
  }
}

export const registerActions = AuditNodeActions.registerActions;

