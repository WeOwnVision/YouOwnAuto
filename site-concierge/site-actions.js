// Registers YourOwnAuto operations with the browser agent runtime.
// VIN decoding and seller-claim checks are intentionally NOT local agent tools here:
// the agent delegates them cross-origin to the YourOwnAuto NHTSA Audit Node via its configured partner URL and consent card.
import { App } from "./script.js";
import { VehicleResearch } from "./lib/vehicle-research.js";
import { BODY_STYLES, DRIVETRAINS, FUELS, PRIORITIES, SORTS, getListing, searchListings, matchModels } from "./listing-search.js";
import { loadRecords } from "./nhtsa-record.js";

// The sample listings are generated on first use, not on page load (about 9,000 cars).
const sampleCars = () => import("./buyer/demo.js").then((m) => m.buyerCars);

let receiptRecorder = null;

export function setReceiptRecorder(fn) {
  receiptRecorder = fn;
}

function wrapAction(name, fn) {
  return async (args) => {
    const result = await fn(args);
    try {
      receiptRecorder?.(name, args, result);
    } catch {
      // Recorder errors must not break action execution.
    }
    return result;
  };
}

const MODEL_YEAR = {
  make: { type: "string", minLength: 1, maxLength: 40, description: "Brand, e.g. Toyota." },
  model: { type: "string", minLength: 1, maxLength: 60, description: "Model name as listed by website_list_models, e.g. RAV4." },
  year: { type: "integer", minimum: 1981, maximum: 2030, description: "Model year." },
};

class ResearchActions {
  static registerActions(actions) {
    actions.register({
      name: "get_site_state",
      description:
        "Read what the page shows now: selected model year, compare list with version, saved reports, partner node link, data sources and what this site cannot do.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: wrapAction("website_get_site_state", () => App.page.getState()),
    });

    actions.register({
      name: "list_models",
      description: "List a brand's cars, SUVs and trucks with the model years NHTSA has for each.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["make"],
        properties: { make: MODEL_YEAR.make },
      },
      execute: wrapAction("website_list_models", (args) => App.page.listModelsCompact(args)),
    });

    actions.register({
      name: "search_models",
      description:
        "Search the models of every brand at once by name, body type and model year, e.g. all 2022 pickups or models named like \"CX\".",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          query: { type: "string", maxLength: 40, description: "Part of a brand or model name." },
          make: MODEL_YEAR.make,
          type: { type: "string", enum: ["car", "mpv", "truck"], description: "car, mpv (SUV or van) or truck (U.S. light-truck class: pickups and some SUVs)." },
          year: MODEL_YEAR.year,
          current: { type: "boolean", description: "true: still sold; false: discontinued." },
        },
      },
      execute: wrapAction("website_search_models", (args) => App.page.searchModelsCompact(args)),
    });

    actions.register({
      name: "research_model",
      description:
        "Research one model year and show it on the page: recalls, owner complaints, crash-test ratings, EPA MPG and fuel cost, a concern level, and vehicle specifications (specs): engine, horsepower, transmission, drive, fuel, EPA class, electric range, length, width, height, wheelbase, curb weight and safety equipment. Use it for any question about a model year's specs or horsepower. combinedMpgEstimate appears only when EPA's live record gave no mpg: an estimate from EPA lab tests.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["make", "model", "year"],
        properties: MODEL_YEAR,
      },
      execute: wrapAction("website_research_model", async (args) => {
        const report = await App.page.researchModel(args, true);
        const compact = VehicleResearch.compactReport(report);
        return report.fuelEstimate ? { ...compact, combinedMpgEstimate: report.fuelEstimate } : compact;
      }),
    });

    actions.register({
      name: "get_model_photos",
      description:
        "Freely licensed photos of a model from its Wikipedia article (Wikimedia Commons), each with author, license and Commons page; the photos closest to the given model year come first. Also returns the link to the model page.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["make", "model"],
        properties: {
          make: MODEL_YEAR.make,
          model: MODEL_YEAR.model,
          year: { ...MODEL_YEAR.year, description: "Optional model year: photos closest to it come first." },
          limit: { type: "integer", minimum: 1, maximum: 12, description: "How many photos, default 6." },
        },
      },
      execute: wrapAction("website_get_model_photos", (args) => App.page.modelPhotosCompact(args)),
    });

    actions.register({
      name: "open_model_page",
      description:
        "Show a model's own page: photo gallery, every model year and the full report with specifications. On that model's page it switches to the given year; elsewhere it puts a link to the page at the top of the report and returns the URL to give the visitor.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["make", "model"],
        properties: {
          make: MODEL_YEAR.make,
          model: MODEL_YEAR.model,
          year: { ...MODEL_YEAR.year, description: "Optional model year to open." },
        },
      },
      execute: wrapAction("website_open_model_page", (args) => App.page.openModelPage(args)),
    });

    actions.register({
      name: "compare_models",
      description: "Compare 2 to 4 model years side by side on recalls, complaints, crash ratings, MPG and fuel cost. combinedMpgEstimate appears only when EPA's live record gave no mpg: an estimate from EPA lab tests.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["items"],
        properties: {
          items: {
            type: "array",
            minItems: 2,
            maxItems: 4,
            items: { type: "object", additionalProperties: false, required: ["make", "model", "year"], properties: MODEL_YEAR },
          },
        },
      },
      execute: wrapAction("website_compare_models", (args) => App.page.compareModels(args, true)),
    });

    actions.register({
      name: "match_models",
      description:
        "Start here to recommend cars: the models with SYNTHETIC sample listings that fit the buyer's needs, each with the one car to look at first, its mpg (EPA lab estimate) and NHTSA recalls and owner complaints of its model year.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          bodyStyle: { type: "string", enum: BODY_STYLES },
          maxPrice: { type: "integer", minimum: 0, description: "USD." },
          drivetrain: { type: "string", enum: DRIVETRAINS },
          fuel: { type: "string", enum: FUELS },
          minMpg: { type: "integer", minimum: 1, maximum: 150 },
          minYear: { type: "integer", minimum: 2000, maximum: 2026 },
          priority: { type: "string", enum: PRIORITIES, description: "fuel: best mpg first. reliability: few owner complaints for how common the model is." },
          limit: { type: "integer", minimum: 1, maximum: 20, description: "Default 12." },
        },
      },
      execute: wrapAction("website_match_models", async (args) => matchModels(args, await sampleCars(), await loadRecords())),
    });

    actions.register({
      name: "search_listings",
      description:
        "Search the site's SYNTHETIC used-car sample listings (fictional dealer). All filters optional. Returns short rows (id, price, mileage, city, seller-claimed drivetrain, engine, fuel, damage level, link) and a summary of all matches; when nothing matches, which filter to relax.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          query: { type: "string", maxLength: 60, description: "Words in make, model, city or engine." },
          make: MODEL_YEAR.make,
          model: MODEL_YEAR.model,
          bodyStyle: { type: "string", enum: BODY_STYLES },
          minYear: { type: "integer", minimum: 2000, maximum: 2026 },
          maxYear: { type: "integer", minimum: 2000, maximum: 2026 },
          minPrice: { type: "integer", minimum: 0 },
          maxPrice: { type: "integer", minimum: 0, description: "USD." },
          maxMileage: { type: "integer", minimum: 0 },
          minMpg: { type: "integer", minimum: 1, maximum: 150, description: "Combined miles per US gallon; electric cars have no mpg." },
          drivetrain: { type: "string", enum: DRIVETRAINS, description: "As the seller claims it." },
          fuel: { type: "string", enum: FUELS },
          maxDamage: { type: "string", enum: ["none", "minor", "moderate", "major"], description: "Worst damage record allowed." },
          state: { type: "string", minLength: 2, maxLength: 2, description: "US state code, e.g. OH." },
          sort: { type: "string", enum: SORTS, description: "Default price_asc. recommended: newer, fewer miles and less damage first; also returns pick, the one listing to look at first, weighing year, mileage, damage, price, mpg and the model year's NHTSA record, with reasons. mpg_desc: best fuel economy first." },
          limit: { type: "integer", minimum: 1, maximum: 20, description: "Default 8." },
          offset: { type: "integer", minimum: 0, description: "For the next page." },
        },
      },
      execute: wrapAction("website_search_listings", async (args) => searchListings(args, await sampleCars(), await loadRecords())),
    });

    actions.register({
      name: "get_listing",
      description:
        "One SYNTHETIC sample listing in full, by id from website_search_listings or by VIN: VIN, engine detail, every repainted or replaced panel, links, and how its price compares with the same model in neighbouring years.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "string", maxLength: 24, description: "Listing id, e.g. D926-2021-3." },
          vin: { type: "string", minLength: 17, maxLength: 17 },
        },
      },
      execute: wrapAction("website_get_listing", async (args) => getListing(args, await sampleCars())),
    });

    actions.register({
      name: "manage_compare",
      description: "Call only when the visitor asks to add, remove or clear model years in the page's compare list.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["action"],
        properties: {
          action: { type: "string", enum: ["add", "remove", "clear"] },
          ...MODEL_YEAR,
        },
      },
      execute: wrapAction("website_manage_compare", (args) => App.page.manageCompare(args)),
    });

    actions.register({
      name: "inspect_peer_agent",
      description:
        "Inspect an external Open Agentic Web site's agent-manifest.json, .network.json, links.json, CORS headers and bridge readiness.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["url"],
        properties: {
          url: { type: "string", minLength: 8, maxLength: 300, description: "Public http(s) URL of the peer site." },
        },
      },
      execute: wrapAction("website_inspect_peer_agent", (args) => App.page.inspectPeerAgent(args.url, false)),
    });
  }
}

export const registerActions = ResearchActions.registerActions;
