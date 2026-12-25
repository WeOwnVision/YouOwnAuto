import { BRANDS, SITE_META } from "./data/brands.js";
import { CATALOG } from "./data/catalog.js";
import { LISTINGS } from "./data/listings.js";
import { DynamicPeerResolver } from "./lib/dynamic-peer-resolver.js";
import { NhtsaAuditor } from "./lib/nhtsa-auditor.js";
import { ORIGINS } from "./lib/origins.config.js";
import { OfflineStore } from "./lib/store.js";
import { VehicleResearch } from "./lib/vehicle-research.js";
import { countOf, countText, loadRecords, partial } from "./nhtsa-record.js";
import { yearGap, yearPhoto } from "./year-photos.js";
import { VinScanner } from "./lib/vin-scanner.js";

const FORMAT_CURRENCY = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const FORMAT_INT = new Intl.NumberFormat("en-US");

const MAX_REPORTS = 12;
const MAX_CATALOGS = 8;
const CATALOG_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const REPORT_TTL_MS = 24 * 60 * 60 * 1000;
const NO_EPA_TTL_MS = 10 * 60 * 1000;
const MAX_COMPARE = VehicleResearch.MAX_COMPARE;
const MODELS_PAGE = 48; // cards per "Show more" step on the All models page
const EMPTY_MODEL_FILTER = { query: "", make: "", type: "", year: "", status: "" };

const VERDICT_LABELS = {
  VERIFIED_CLEAN: "Claims verified",
  CLAIM_MISMATCH: "Claim mismatch",
  CAUTION_TELEMETRY: "Claims verified · safety caution",
};

/** Stable cache key for one model year. */
export function reportKey(item = {}) {
  return `${VehicleResearch.normalizeMake(item.make)}|${VehicleResearch.modelKey(item.model)}|${Number(item.year)}`;
}

/** [2027, 2026, 2001, 2000] → "2000–2001, 2026–2027". */
export function yearRanges(years = []) {
  const sorted = [...years].sort((a, b) => a - b);
  const parts = [];
  let start = null;
  let prev = null;
  for (const y of sorted) {
    if (start === null) {
      start = y;
    } else if (y !== prev + 1) {
      parts.push(start === prev ? `${start}` : `${start}–${prev}`);
      start = y;
    }
    prev = y;
  }
  if (start !== null) parts.push(start === prev ? `${start}` : `${start}–${prev}`);
  return parts.join(", ");
}

/** Engine and trim names of photos taken outside the US. */
const OTHER_MARKET = /i-VT?E[CT]|VVT-I|diesel|D-?4D|CDTi|TDCi|TDI|_wagon_\(|e-?HEV|arri%C3%A8re|arrière|rear|interior/i;

/** "FUEL/PROPULSION SYSTEM" → "fuel / propulsion system". */
const sentence = (text) => String(text).toLowerCase().replace(/\s*[/:]\s*/g, " / ");

export class CarProofResearchPage {
  constructor() {
    this.brands = BRANDS;
    // All models page
    this.view = "research"; // "research" | "models"
    this.autoReveal = true; // scroll to new results (the model page turns it off for its first report)
    this.modelsFilter = { ...EMPTY_MODEL_FILTER };
    this.modelsLimit = MODELS_PAGE;
    this.photos = null; // "MAKE|modelkey" → [url, file, author, license, article], loaded on demand
    this.photosLoading = null;
    this.modelPageView = null; // set by model-page.js on model.html
    // Listing state, kept from the listings version (empty unless data/listings.js is filled).
    this.listings = LISTINGS.map((item) => ({ ...item, claimed: { ...item.claimed } }));
    this.shortlistIds = [];
    this.shortlistVersion = 0;
    this.auditCache = new Map(); // VIN → full VIN audit
    this.selection = { make: "", model: "", year: null };
    this.catalogs = new Map(); // MAKE → { savedAt, catalog }
    this.reportCache = new Map(); // reportKey → report
    this.current = null; // { kind: "model", report } | { kind: "vin", audit }
    this.compareItems = [];
    this.compareVersion = 0;
    this.latestComparison = null;
    this.latestPeerInspection = null;
    this.traceLog = [];
    this.queryHistory = [];
    this.bound = false;
    this.onTrace = (stage, target, detail) => this.recordTrace(stage, target, detail);
    this.hydrateFromStorage();
    // Bundled model catalog (npm run build:catalog): every brand's models without NHTSA calls.
    // Fresher live catalogs restored from storage are kept.
    VehicleResearch.seedCatalog(CATALOG);
    // Horsepower comes from the bundled EPA Test Car List, one file per model year (tools/build_tcl.mjs).
    VehicleResearch.setTestCarLoader((year) => import(`./data/tcl/${year}.js`).then((m) => m.TCL));
  }

  // ---------------------------------------------------------------------------
  // Persistence
  // ---------------------------------------------------------------------------

  hydrateFromStorage() {
    const saved = OfflineStore.load();
    if (!saved) return;
    const now = Date.now();
    if (Array.isArray(saved.catalogs)) {
      for (const [make, entry] of saved.catalogs) {
        if (entry?.catalog?.ok && entry.catalog.source === "live" && now - Number(entry.savedAt || 0) < CATALOG_TTL_MS) {
          this.catalogs.set(make, entry);
          VehicleResearch.catalogCache.set(make, entry.catalog);
        }
      }
    }
    if (Array.isArray(saved.reports)) {
      for (const [key, report] of saved.reports) {
        if (key && report?.ok) this.reportCache.set(key, report);
      }
    }
    if (Array.isArray(saved.compareItems)) {
      this.compareItems = saved.compareItems
        .filter((i) => i && i.make && i.model && Number.isInteger(Number(i.year)))
        .slice(0, MAX_COMPARE);
    }
    if (Number.isInteger(saved.compareVersion) && saved.compareVersion >= 0) {
      this.compareVersion = saved.compareVersion;
    }
    if (saved.selection && typeof saved.selection === "object") {
      this.selection = {
        make: String(saved.selection.make || ""),
        model: String(saved.selection.model || ""),
        year: saved.selection.year ? Number(saved.selection.year) : null,
      };
    }
    if (saved.currentKey && this.reportCache.has(saved.currentKey)) {
      this.current = { kind: "model", report: this.reportCache.get(saved.currentKey) };
    }
    if (Array.isArray(saved.shortlistIds)) {
      const validIds = new Set(this.listings.map((l) => l.id));
      this.shortlistIds = saved.shortlistIds.filter((id) => validIds.has(id));
    }
    if (Number.isInteger(saved.shortlistVersion) && saved.shortlistVersion >= 0) {
      this.shortlistVersion = saved.shortlistVersion;
    }
    if (Array.isArray(saved.auditEntries)) {
      for (const [vin, audit] of saved.auditEntries) {
        if (vin && audit?.ok) this.auditCache.set(vin, audit);
      }
    }
    if (Array.isArray(saved.traceLog)) this.traceLog = saved.traceLog.slice(0, 18);
    if (Array.isArray(saved.queryHistory)) this.queryHistory = saved.queryHistory.slice(0, 15);
  }

  persistToStorage() {
    OfflineStore.save({
      catalogs: Array.from(this.catalogs.entries()).slice(-MAX_CATALOGS),
      reports: Array.from(this.reportCache.entries()).slice(-MAX_REPORTS),
      compareItems: this.compareItems,
      compareVersion: this.compareVersion,
      selection: this.selection,
      currentKey: this.current?.kind === "model" ? reportKey(this.current.report.vehicle) : null,
      shortlistIds: this.shortlistIds,
      shortlistVersion: this.shortlistVersion,
      auditEntries: Array.from(this.auditCache.entries()).slice(-25),
      traceLog: this.traceLog,
      queryHistory: this.queryHistory,
    });
  }

  // ---------------------------------------------------------------------------
  // Page API (App.page) — used by the UI, site-actions.js and tests
  // ---------------------------------------------------------------------------

  brandFor(make) {
    const norm = VehicleResearch.normalizeMake(make);
    return this.brands.find((b) => b.make === norm) || null;
  }

  displayMake(make) {
    const brand = this.brandFor(make);
    if (brand) return brand.name;
    return String(make || "")
      .toLowerCase()
      .replace(/\b[a-z]/g, (c) => c.toUpperCase());
  }

  vehicleLabel(v) {
    return v ? `${v.year} ${this.displayMake(v.make)} ${v.model}` : "";
  }

  listMakes() {
    return {
      ok: true,
      makes: this.brands.map((b) => b.name),
      note: "Any other make NHTSA knows can also be researched by name.",
    };
  }

  /** Full catalog for a make: { ok, make, models: [{ model, years, firstYear, lastYear }] }. */
  async listModels(params = {}, updateUi = false) {
    const make = VehicleResearch.normalizeMake(params.make);
    const catalog = await VehicleResearch.listModelsForMake(make, { onTrace: this.onTrace });
    if (catalog.ok && catalog.source === "live" && !this.catalogs.has(catalog.make)) {
      this.catalogs.set(catalog.make, { savedAt: Date.now(), catalog });
      this.persistToStorage();
    }
    if (updateUi) {
      if (catalog.ok) {
        this.selection = { make: catalog.make, model: "", year: null };
        this.persistToStorage();
      }
      this.renderTraceLog();
    }
    return catalog;
  }

  /**
   * Search the models of every brand at once (bundled catalog plus brands looked up live).
   * filters: { query, make, type: "car" | "mpv" | "truck", year, current: true | false, limit, offset }
   * → { ok, totalMatches, count, offset, makes, models: [{ make, model, types, years, firstYear, lastYear, current }] }
   */
  listAllModels(filters = {}) {
    return VehicleResearch.searchCatalog(filters);
  }

  /** What the bundled catalog holds, for headings such as "1,240 models from 39 brands". */
  catalogInfo() {
    const all = VehicleResearch.searchCatalog({ limit: 1 });
    return {
      generatedAt: CATALOG?.generatedAt || null,
      yearRange: CATALOG?.yearRange || null,
      brandCount: all.makes,
      modelCount: all.totalMatches,
      bodyTypes: VehicleResearch.BODY_TYPES,
    };
  }

  /** Agent-sized search: years as ranges, at most 60 rows. */
  searchModelsCompact(filters = {}) {
    const res = this.listAllModels({ ...filters, limit: Math.min(Number(filters.limit) || 40, 60) });
    if (!res.ok) return res;
    return {
      ok: true,
      totalMatches: res.totalMatches,
      shown: res.count,
      catalogDate: CATALOG?.generatedAt || null,
      models: res.models.map((m) => ({
        make: m.make,
        model: m.model,
        type: m.types.map((t) => VehicleResearch.BODY_TYPES[t]).join(", "),
        years: yearRanges(m.years),
      })),
    };
  }

  /** Same catalog with years written as ranges, small enough for an agent tool. */
  async listModelsCompact(params = {}) {
    const catalog = await this.listModels(params, false);
    if (!catalog.ok) return catalog;
    return {
      ok: true,
      make: catalog.make,
      modelCount: catalog.modelCount,
      models: catalog.models.map((m) => ({ model: m.model, years: yearRanges(m.years) })),
    };
  }

  async listYears(params = {}) {
    return VehicleResearch.listYears(params.make, params.model, { onTrace: this.onTrace });
  }

  /** The catalog entry for make + model ("cx5" finds "CX-5"), or an ok:false answer the agent can use. */
  async findCatalogModel(params = {}) {
    const catalog = await this.listModels({ make: params.make }, false);
    if (!catalog.ok) return catalog;
    const key = VehicleResearch.modelKey(params.model);
    const entry = catalog.models.find((m) => VehicleResearch.modelKey(m.model) === key);
    if (entry) return { ok: true, make: catalog.make, entry };
    const close = catalog.models
      .filter((m) => key && (VehicleResearch.modelKey(m.model).includes(key) || key.includes(VehicleResearch.modelKey(m.model))))
      .slice(0, 8)
      .map((m) => m.model);
    return {
      ok: false,
      field: "model",
      reason: `${this.displayMake(catalog.make)} has no model "${params.model}" in the catalog.`,
      ...(close.length ? { suggestions: close } : {}),
    };
  }

  /** Absolute link to the model page, for agents and for sharing. */
  modelPageLink(make, model, year = null) {
    const base = typeof location !== "undefined" && location.href ? location.href : "http://localhost/";
    return new URL(modelPageUrl(make, model, year), base).href;
  }

  /**
   * Agent tool website_get_model_photos: freely licensed photos of a model from Wikipedia /
   * Wikimedia Commons, the bundled cover first, closest to the model year next.
   */
  async modelPhotosCompact(params = {}) {
    const found = await this.findCatalogModel(params);
    if (!found.ok) return found;
    const { make, entry } = found;
    const year = Number(params.year) || null;
    const limit = Math.min(Math.max(Number(params.limit) || 6, 1), 12);
    await this.loadPhotos();
    const { modelGallery } = await import("./gallery.js");
    let gallery;
    try {
      gallery = await modelGallery({ brandName: this.displayMake(make), model: entry.model, year, cover: this.photoFor(make, entry.model), limit });
    } catch (err) {
      return { ok: false, reason: `Could not reach Wikipedia for photos (${err.message}).` };
    }
    return {
      ok: true,
      make,
      model: entry.model,
      year,
      modelPage: this.modelPageLink(make, entry.model, year),
      article: gallery.article,
      articleUrl: gallery.article ? `https://en.wikipedia.org/wiki/${encodeURIComponent(gallery.article.replace(/ /g, "_"))}` : null,
      photos: gallery.photos.map((p) => ({
        image: p.url,
        largeImage: p.large,
        credit: p.credit,
        commonsPage: p.fileUrl,
        ...(p.caption ? { caption: p.caption } : {}),
        yearInFileName: yearInFileName(p.name),
      })),
      note: gallery.photos.length
        ? "Photos come from the model's Wikipedia article and can show other generations or markets. Always give each photo's credit and Commons page."
        : "No freely licensed photo of this model was found on Wikipedia.",
    };
  }

  /**
   * Agent tool website_open_model_page. On the model page of the same model it switches the
   * year in place; anywhere else it puts a link to the model page at the top of the report
   * (opening another page would end the conversation, so the visitor clicks it).
   */
  async openModelPage(params = {}) {
    const found = await this.findCatalogModel(params);
    if (!found.ok) return found;
    const { make, entry } = found;
    const year = Number(params.year) || null;
    if (year && !entry.years.includes(year)) {
      return { ok: false, field: "year", reason: `The ${this.displayMake(make)} ${entry.model} has no ${year} model year. Years: ${yearRanges(entry.years)}.` };
    }
    const url = this.modelPageLink(make, entry.model, year);
    const view = this.modelPageView;
    if (view && view.make === make && VehicleResearch.modelKey(view.entry?.model) === VehicleResearch.modelKey(entry.model)) {
      if (year && year !== view.year) await view.chooseYear(year);
      return { ok: true, shown: "on this page", make, model: entry.model, year: view.year, url };
    }
    this.showModelPageLink(make, entry.model, year, url);
    return {
      ok: true,
      shown: "as a link at the top of the report",
      make,
      model: entry.model,
      year,
      url,
      note: "Give the visitor this link: opening it shows the photo gallery, every model year and the full report with specifications.",
    };
  }

  /** "Open the 2019 Toyota RAV4 model page →" above the report. */
  showModelPageLink(make, model, year, url) {
    const section = this.el("report-section");
    if (!section) return;
    const old = this.el("model-page-cta");
    if (old) old.remove();
    const box = this.node("p", "model-page-cta");
    box.id = "model-page-cta";
    this.modelPageCtaKey = `${make}|${VehicleResearch.modelKey(model)}`;
    const link = this.node("a", "", `Open the ${year ? `${year} ` : ""}${this.displayMake(make)} ${model} model page →`);
    link.href = url;
    box.append(link, this.node("span", "muted", " Photo gallery, every model year and the full report with specifications."));
    const heading = this.el("report-heading");
    if (!this.current && heading) heading.textContent = "Model page";
    section.hidden = false;
    if (heading && typeof heading.after === "function") heading.after(box);
    else section.append(box);
    this.reveal("report-section");
  }

  getCachedReport(params = {}) {
    const report = this.reportCache.get(reportKey(params));
    if (!report) {
      return { ok: false, reason: `No saved report for ${params.year} ${params.make} ${params.model}.` };
    }
    return { ...report, fromCache: true };
  }

  /** Research one model year. updateUi shows the report on the page. */
  async researchModel(params = {}, updateUi = false) {
    const key = reportKey(params);
    const cached = this.reportCache.get(key);
    // A report with no mpg from EPA, or with part of an answer missing, is asked again sooner.
    const p = cached?.provenance || {};
    const ttl = cached && (!cached.fuelEconomy || p.recallsDegraded || p.complaintsDegraded || p.safetyDegraded || p.fuelDegraded) ? Math.min(REPORT_TTL_MS, NO_EPA_TTL_MS) : REPORT_TTL_MS;
    const fresh = cached && Date.now() - Date.parse(cached.provenance?.researchedAt || 0) < ttl;
    let report;
    if (fresh && !params.refresh) {
      report = { ...cached, fromCache: true };
    } else {
      if (updateUi) this.setOpenFeedback(`Reading NHTSA and EPA records for the ${params.year} ${this.displayMake(params.make)} ${params.model}…`);
      report = await VehicleResearch.researchModel(params, { onTrace: this.onTrace });
      if (report.ok) {
        const storeKey = reportKey(report.vehicle);
        this.reportCache.delete(storeKey);
        this.reportCache.set(storeKey, report);
      } else if (cached && /Could not reach/.test(report.reason || "")) {
        report = { ...cached, fromCache: true, offline: true };
      }
    }
    if (report.ok && !report.fuelEconomy) report.fuelEstimate = await this.fuelEstimate(report.vehicle);

    if (updateUi) {
      if (report.ok) {
        this.selection = { make: report.vehicle.make, model: report.vehicle.model, year: report.vehicle.year };
        this.current = { kind: "model", report };
        await this.loadCounts();
        this.setOpenFeedback("");
        this.renderReport();
        this.revealReport();
      } else {
        this.setOpenFeedback(report.reason);
      }
      this.renderTraceLog();
    }
    this.persistToStorage();
    return report;
  }

  /** Combined mpg {min, max} from EPA's lab tests, for when fueleconomy.gov gives none. */
  async fuelEstimate({ make, model, year }) {
    try {
      return (await import("./buyer/engines.js")).estimatedMpg(make, model, year);
    } catch {
      return null;
    }
  }

  async compareModels(params = {}, updateUi = false) {
    const items = Array.isArray(params.items) && params.items.length ? params.items : this.compareItems;
    if (updateUi) this.setCompareFeedback(`Researching ${items.length} model years…`);
    const result = await VehicleResearch.compareModels(items, {
      research: (item) => this.researchModel(item, false),
    });
    for (const row of result.rows || []) {
      const estimate = row.ok && !row.combinedMpg ? await this.fuelEstimate(row.vehicle) : null;
      if (estimate) row.combinedMpgEstimate = estimate;
    }
    if (updateUi) {
      await this.loadCounts();
      this.latestComparison = result;
      this.setCompareFeedback(result.ok ? "" : result.reason);
      this.renderCompare();
      this.renderCompareTable();
      this.renderTraceLog();
    }
    return result;
  }

  manageCompare(params = {}) {
    const action = params.action;
    if (!["add", "remove", "clear"].includes(action)) {
      return { ok: false, reason: 'action must be "add", "remove", or "clear".', field: "action" };
    }
    if (action === "clear") {
      this.compareItems = [];
    } else {
      const make = VehicleResearch.normalizeMake(params.make);
      const model = VehicleResearch.cleanModelName(params.model);
      const yearCheck = VehicleResearch.validateYear(params.year);
      if (!make || !model) return { ok: false, reason: "make and model are required.", field: !make ? "make" : "model" };
      if (!yearCheck.ok) return yearCheck;
      const item = { make, model, year: yearCheck.year };
      const key = reportKey(item);
      const exists = this.compareItems.some((i) => reportKey(i) === key);
      if (action === "add" && !exists) {
        if (this.compareItems.length >= MAX_COMPARE) {
          return { ok: false, reason: `The compare list holds at most ${MAX_COMPARE} model years. Remove one first.`, field: "action" };
        }
        this.compareItems = [...this.compareItems, item];
      } else if (action === "remove") {
        this.compareItems = this.compareItems.filter((i) => reportKey(i) !== key);
      }
    }
    this.compareVersion += 1;
    this.latestComparison = null;
    this.persistToStorage();
    this.renderCompare();
    this.renderCompareTable();
    return { ok: true, compareItems: [...this.compareItems], compareVersion: this.compareVersion };
  }

  // ---------------------------------------------------------------------------
  // Listing functions, kept from the listings version. They work on data/listings.js,
  // which is empty, so searchListings returns no results until listings are added.
  // ---------------------------------------------------------------------------

  catalogIds() {
    return this.listings.map((item) => item.id);
  }

  searchListings(criteria = {}) {
    return NhtsaAuditor.searchListings(this.listings, criteria, this.auditCache);
  }

  getCachedAudit(vinOrId = "") {
    const raw = String(vinOrId || "").trim();
    const byId = this.listings.find((l) => l.id === raw);
    const vin = (byId ? byId.vin : raw).toUpperCase();
    if (!vin) {
      return { ok: false, reason: "Provide a VIN or listingId.", field: "vin" };
    }
    const cached = this.auditCache.get(vin);
    if (!cached) {
      return { ok: false, reason: `No cached local audit found for ${vin}. Ask YourOwnAuto NHTSA Audit Node to verify it live.` };
    }
    return { ...cached, fromOfflineCache: true };
  }

  manageShortlist(params = {}) {
    const action = params.action;
    if (action !== "add" && action !== "remove" && action !== "clear") {
      return { ok: false, reason: 'action must be "add", "remove", or "clear".', field: "action" };
    }
    if (action === "clear") {
      this.shortlistIds = [];
      this.shortlistVersion += 1;
      this.persistToStorage();
      return { ok: true, shortlistIds: [], shortlistVersion: this.shortlistVersion };
    }
    const listingId = String(params.listingId || "").trim();
    if (!this.listings.some((item) => item.id === listingId)) {
      return { ok: false, reason: `Unknown listingId "${listingId}".`, field: "listingId" };
    }
    if (action === "add" && !this.shortlistIds.includes(listingId)) {
      this.shortlistIds = [...this.shortlistIds, listingId];
      this.shortlistVersion += 1;
    } else if (action === "remove" && this.shortlistIds.includes(listingId)) {
      this.shortlistIds = this.shortlistIds.filter((id) => id !== listingId);
      this.shortlistVersion += 1;
    }
    this.persistToStorage();
    return { ok: true, shortlistIds: [...this.shortlistIds], shortlistVersion: this.shortlistVersion };
  }

  /**
   * Direct VIN audit for the page's own VIN box (the assistant delegates VINs to the audit node).
   * Accepts { vin, claimed } or, as before, { listingId } for a listing in data/listings.js.
   * Falls back to the cached audit when NHTSA cannot be reached.
   */
  async auditVinLive(params = {}, updateUi = false) {
    const listing = params.listingId
      ? this.listings.find((item) => item.id === params.listingId)
      : this.listings.find((item) => item.vin === String(params.vin || "").trim().toUpperCase());
    const vin = String(params.vin || listing?.vin || "").trim().toUpperCase();
    const claimed = params.claimed || listing?.claimed || {};
    let audit = await NhtsaAuditor.auditVinLive({ vin, claimed }, { onTrace: this.onTrace });
    if (audit.ok) {
      audit = { ...audit, listingId: listing?.id || null, askingPrice: listing?.askingPrice ?? null };
      this.auditCache.delete(audit.vin);
      this.auditCache.set(audit.vin, audit);
      this.persistToStorage();
    } else if (vin && this.auditCache.has(vin) && /Could not reach|HTTP/.test(audit.reason || "")) {
      audit = { ...this.auditCache.get(vin), fromOfflineCache: true };
    }
    if (updateUi) {
      if (audit.ok) {
        this.current = { kind: "vin", audit };
        const make = VehicleResearch.normalizeMake(audit.decoded.make);
        this.selection = { make, model: audit.decoded.model, year: audit.decoded.year };
        if (!audit.fuelEconomy) audit.fuelEstimate = await this.fuelEstimate(this.selection);
        await this.loadCounts();
        this.renderReport();
        this.revealReport();
      }
      this.renderTraceLog();
      this.persistToStorage();
    }
    return audit;
  }

  async inspectPeerAgent(url, updateUi = false) {
    let target;
    try {
      target = DynamicPeerResolver.parseTarget(url);
    } catch (err) {
      return { ok: false, reason: err.message, field: "url" };
    }
    if (!updateUi && typeof window !== "undefined" && typeof window.confirm === "function") {
      const sameOrigin = target.origin === window.location?.origin;
      if (!sameOrigin && !window.confirm(`Inspect external Open Agentic Web site ${target.origin} (reads agent-manifest.json and links.json)?`)) {
        return { ok: false, reason: "Visitor declined external peer inspection.", field: "url", origin: target.origin };
      }
    }
    this.recordTrace("Dynamic Peer Resolver", target.manifestUrl, `Inspecting manifest on ${target.origin}`);
    const report = await DynamicPeerResolver.inspect(url);
    const result = report.ok ? report : { ok: false, reason: report.error, field: "url", origin: report.origin };
    if (updateUi) {
      this.latestPeerInspection = result;
      this.persistToStorage();
      this.renderPeerPanel();
      this.renderTraceLog();
    }
    return result;
  }

  getState() {
    const current = this.current
      ? this.current.kind === "model"
        ? { kind: "model", vehicle: this.current.report.vehicle, concernLevel: this.current.report.concern.level }
        : {
            kind: "vin",
            vin: this.current.audit.vin,
            vehicle: { make: this.current.audit.decoded.make, model: this.current.audit.decoded.model, year: this.current.audit.decoded.year },
            claimVerdict: this.current.audit.claimDiff.verdict,
          }
      : null;
    const auditLink = this.el("audit-node-link");
    return {
      site: "Vehicle model research. Listings on this site are synthetic sample data, not real cars for sale.",
      scope: SITE_META.scope,
      view: this.view === "models" ? "All models page" : "Research page",
      brandsOnPage: this.brands.map((b) => b.name),
      modelCatalog: { date: CATALOG?.generatedAt || null, brands: Object.keys(CATALOG?.makes || {}).length },
      selection: { ...this.selection },
      shownOnPage: current,
      compareList: [...this.compareItems],
      compareVersion: this.compareVersion,
      savedReports: Array.from(this.reportCache.values()).map((r) => this.vehicleLabel(r.vehicle)),
      partnerNodes: [
        {
          name: "YourOwnAuto NHTSA Audit Node",
          pageUrl: auditLink?.getAttribute?.("href") || ORIGINS.auditNodePageUrl,
          networkUrl: ORIGINS.auditNodeNetworkUrl,
          purpose: "Decodes a VIN and checks a seller's claims about it.",
        },
      ],
      publicDataSources: SITE_META.publicDataSources.map((s) => `${s.name}: ${s.purpose}`),
      unsupportedCapabilities: SITE_META.unsupportedCapabilities,
    };
  }

  appendQueryHistory(query, reply, provenance = null) {
    const entry = {
      at: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      query: String(query || "").slice(0, 200),
      reply: String(reply || "").slice(0, 500),
      provenanceStatus: provenance?.status || "UNKNOWN",
    };
    this.queryHistory = [entry, ...this.queryHistory].slice(0, 15);
    this.persistToStorage();
    this.renderQueryHistory();
  }

  clearQueryHistory() {
    this.queryHistory = [];
    this.persistToStorage();
    this.renderQueryHistory();
  }

  recordTrace(stage, target, detail) {
    this.traceLog = [{ at: new Date().toISOString().slice(11, 19), stage, target, detail }, ...this.traceLog].slice(0, 18);
  }

  // ---------------------------------------------------------------------------
  // UI wiring
  // ---------------------------------------------------------------------------

  init() {
    if (this.bound) return;
    this.bound = true;
    const auditLink = this.el("audit-node-link");
    if (auditLink) {
      auditLink.href = ORIGINS.auditNodePageUrl;
      auditLink.textContent = ORIGINS.auditNodeNetworkUrl;
    }
    this.bindEvents();
    this.renderReport();
    if (this.current) void this.loadCounts().then(() => this.renderReport());
    this.renderCompare();
    this.renderCompareTable();
    this.renderPeerPanel();
    this.renderTraceLog();
    this.renderQueryHistory();
    this.renderModelFilters();
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      const fromHash = () => this.showView(window.location?.hash === "#all-models" ? "models" : "research", { fromHash: true });
      window.addEventListener("hashchange", fromHash);
      if (window.location?.hash === "#all-models") fromHash();
    }
  }

  el(id) {
    try {
      return document.getElementById(id);
    } catch {
      return null;
    }
  }

  node(tag, className = "", text = "") {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== "") node.textContent = text;
    return node;
  }

  on(id, event, handler) {
    const node = this.el(id);
    if (node) node.addEventListener(event, handler);
  }

  bindEvents() {
    this.on("open-input-form", "submit", async (event) => {
      event.preventDefault();
      const button = this.el("check-btn");
      if (button) button.disabled = true;
      try {
        await this.handleOpenBarSubmit();
      } finally {
        if (button) button.disabled = false;
      }
    });
    const photoBtn = this.el("vin-photo-btn");
    const photoInput = this.el("vin-photo-input");
    if (photoBtn && photoInput) {
      photoBtn.addEventListener("click", () => photoInput.click());
      photoInput.addEventListener("change", () => {
        const file = photoInput.files?.[0];
        if (file) void this.handlePhotoUpload(file);
        photoInput.value = "";
      });
    }
    this.on("demo-chip-1", "click", () => void this.runDemoScenario("research"));
    this.on("demo-chip-2", "click", () => void this.runDemoScenario("compare"));
    this.on("compare-run", "click", () => void this.compareModels({}, true));
    this.on("compare-clear", "click", () => {
      this.manageCompare({ action: "clear" });
      if (this.current) this.renderReport();
    });
    this.on("history-clear", "click", () => this.clearQueryHistory());

    // All models page
    this.on("nav-research", "click", (event) => {
      event?.preventDefault?.();
      this.showView("research");
    });
    this.on("nav-models", "click", (event) => {
      event?.preventDefault?.();
      this.showView("models");
    });
    this.on("models-filters", "submit", (event) => event?.preventDefault?.());
    this.on("models-search", "input", () => this.setModelFilter({ query: this.el("models-search")?.value || "" }));
    for (const field of ["make", "type", "year", "status"]) {
      this.on(`models-${field}`, "change", () => this.setModelFilter({ [field]: this.el(`models-${field}`)?.value || "" }));
    }
    this.on("models-reset", "click", () => {
      this.modelsFilter = { ...EMPTY_MODEL_FILTER };
      this.modelsLimit = MODELS_PAGE;
      const search = this.el("models-search");
      if (search) search.value = "";
      this.renderModelFilters();
      this.renderAllModels();
    });
    this.on("models-more", "click", () => {
      this.modelsLimit += MODELS_PAGE;
      this.renderAllModels();
    });
  }

  async handlePhotoUpload(file) {
    this.setOpenFeedback(`Scanning "${file.name}" for a VIN barcode…`);
    const scan = await VinScanner.scanImageFile(file);
    if (!scan.ok) {
      this.setOpenFeedback(scan.reason);
      return;
    }
    const input = this.el("open-input");
    if (input) input.value = scan.vin;
    this.setOpenFeedback(`Found VIN ${scan.vin} (${scan.format}). Decoding with NHTSA…`);
    const result = await this.auditVinLive({ vin: scan.vin }, true);
    this.setOpenFeedback(result.ok ? this.vinSummary(result) : result.reason);
  }

  vinSummary(audit) {
    const v = audit.decoded;
    const claims = audit.claimDiff.fields.length ? ` · ${VERDICT_LABELS[audit.claimDiff.verdict] || audit.claimDiff.verdict}` : "";
    return `VIN ${audit.vin}: ${v.year} ${this.displayMake(v.make)} ${v.model}${v.trim ? ` ${v.trim}` : ""}${claims}.`;
  }

  /** Reads "2019 Mazda CX-5" style text: { make, model, year } or null. */
  parseVehicleText(text) {
    const raw = String(text || "").trim();
    const yearMatch = raw.match(/\b(19[89]\d|20[0-3]\d)\b/);
    const lower = raw.toLowerCase();
    const brand = [...this.brands]
      .sort((a, b) => b.name.length - a.name.length)
      .find((b) => new RegExp(`(^|\\s)${b.name.toLowerCase().replace(/[-\s]/g, "[-\\s]?")}(\\s|$)`).test(lower));
    if (!brand) return null;
    const model = raw
      .replace(yearMatch ? yearMatch[0] : "", " ")
      .replace(new RegExp(brand.name.replace(/[-\s]/g, "[-\\s]?"), "i"), " ")
      .replace(/\s+/g, " ")
      .trim();
    return { make: brand.make, model, year: yearMatch ? Number(yearMatch[1]) : null };
  }

  parseQuickListingClaims(text) {
    const claims = {};
    if (/\bawd\b|all[- ]wheel/i.test(text)) claims.drivetrain = "AWD";
    else if (/\b4wd\b|4x4/i.test(text)) claims.drivetrain = "4WD";
    else if (/\bfwd\b|front[- ]wheel|4x2/i.test(text)) claims.drivetrain = "FWD";
    else if (/\brwd\b|rear[- ]wheel/i.test(text)) claims.drivetrain = "RWD";
    const yearMatch = text.match(/\b(199\d|20[0-3]\d)\b/);
    if (yearMatch) claims.year = Number(yearMatch[1]);
    const engine = text.match(/\b(\d\.\d)\s?l\b/i);
    if (engine) claims.engineDisplacementL = Number(engine[1]);
    if (/\b(no|zero)\s+recalls?\b|recall[- ]free/i.test(text)) claims.claimsZeroRecalls = true;
    return claims;
  }

  async handleOpenBarSubmit() {
    const raw = String(this.el("open-input")?.value || "").trim();
    if (!raw) {
      this.setOpenFeedback("Type a model and year, or paste a VIN or a listing.");
      return;
    }
    if (/^https?:\/\//i.test(raw) || /^[\w-]+(\.[\w-]+)+(:\d+)?(\/|$)/i.test(raw)) {
      this.setOpenFeedback(`Inspecting agentic manifest at ${raw}…`);
      const result = await this.inspectPeerAgent(raw, true);
      this.setOpenFeedback(
        result.ok
          ? `Connected: ${result.brand} (${result.primaryNetwork?.agents?.length || 0} agent(s), ${result.actions?.agentTools?.length || 0} tools).`
          : result.reason
      );
      return;
    }
    const extracted = VinScanner.extractFromText(raw);
    if (extracted.found && extracted.vin) {
      const claimed = this.parseQuickListingClaims(raw.replace(extracted.vin, " "));
      const hasClaims = Object.keys(claimed).length > 0;
      this.setOpenFeedback(`Decoding VIN ${extracted.vin}${hasClaims ? " and checking the listing's claims" : ""}…`);
      const result = await this.auditVinLive({ vin: extracted.vin, claimed }, true);
      this.setOpenFeedback(result.ok ? this.vinSummary(result) : result.reason);
      return;
    }
    // "cr-v 2019", "2020 RAV4 vs CR-V": models of the catalog, with or without their brand.
    const { vehiclesIn } = await import("./buyer/model-records.js");
    const cars = vehiclesIn(raw);
    if (cars.length > 1) {
      await this.compareCars(cars);
      return;
    }
    const vehicle = cars[0] || this.parseVehicleText(raw);
    if (vehicle?.model && vehicle.year) {
      const report = await this.researchModel(vehicle, true);
      if (report.ok && vehicle.assumed) this.setOpenFeedback(`No year given, so this is the ${vehicle.year} model year. Add a year for another one.`);
      return;
    }
    if (vehicle && !vehicle.model) {
      this.openAllModels({ make: vehicle.make });
      return;
    }
    this.setOpenFeedback('That car was not found. Try a model and year like "2019 Mazda CX-5", or paste a 17-character VIN.');
  }

  async runDemoScenario(name) {
    if (name === "research") {
      await this.researchModel({ make: "MAZDA", model: "CX-5", year: 2019 }, true);
    } else if (name === "compare") {
      await this.compareCars([{ make: "TOYOTA", model: "RAV4", year: 2020 }, { make: "HONDA", model: "CR-V", year: 2020 }]);
    }
  }

  setOpenFeedback(text) {
    const node = this.el("open-input-feedback");
    if (node) node.textContent = text;
  }

  setCompareFeedback(text) {
    const node = this.el("compare-feedback");
    if (node) node.textContent = text;
  }

  reveal(id) {
    if (!this.autoReveal) return;
    if (this.view === "models" && !String(id).startsWith("models") && id !== "view-models") this.showView("research");
    const node = this.el(id);
    if (!node) return;
    if (typeof node.scrollIntoView === "function") node.scrollIntoView({ behavior: "smooth", block: "start" });
    const base = String(node.className || "").replace(/\s*panel-flash\b/g, "");
    node.className = base;
    void node.offsetWidth; // restart the highlight animation
    node.className = `${base} panel-flash`;
  }

  revealReport() {
    this.reveal("report-section");
  }

  // ---------------------------------------------------------------------------
  // All models page
  // ---------------------------------------------------------------------------

  /** Switch between the research page and the All models page. */
  showView(view, opts = {}) {
    const next = view === "models" ? "models" : "research";
    this.view = next;
    const research = this.el("view-research");
    const models = this.el("view-models");
    if (research) research.hidden = next !== "research";
    if (models) models.hidden = next !== "models";
    this.el("nav-research")?.setAttribute("aria-current", next === "research" ? "page" : "false");
    this.el("nav-models")?.setAttribute("aria-current", next === "models" ? "page" : "false");
    if (!opts.fromHash && typeof window !== "undefined" && window.history?.replaceState) {
      window.history.replaceState(null, "", next === "models" ? "#all-models" : "#research");
    }
    if (next === "models") {
      this.renderModelFilters(); // brands looked up live since the page opened appear too
      this.renderAllModels();
      void this.loadPhotos().then(() => this.view === "models" && this.renderAllModels());
    }
    return { ok: true, view: next };
  }

  /** Load data/photos.js and photos-more.js once (about 230 KB), only when a page needs photos. */
  loadPhotos() {
    if (this.photos) return Promise.resolve(this.photos);
    if (!this.photosLoading) {
      this.photosLoading = Promise.all([import("./data/photos.js"), import("./data/photos-more.js")])
        .then(([m, more]) => (this.photos = { ...more.MORE_PHOTOS, ...m.PHOTOS?.photos }))
        .catch(() => (this.photos = {}));
    }
    return this.photosLoading;
  }

  photoKey(make, model) {
    return `${VehicleResearch.normalizeMake(make)}|${VehicleResearch.modelKey(model)}`;
  }

  /** Photo and credit for a model, or null. Call loadPhotos() first. */
  photoFor(make, model) {
    const row = this.photos?.[this.photoKey(make, model)];
    if (!row) return null;
    const [url, file, author, license, article] = row;
    return {
      url,
      author,
      license,
      article,
      fileUrl: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file.replace(/ /g, "_"))}`,
      articleUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent(article.replace(/ /g, "_"))}`,
    };
  }

  /** Open the All models page with filters, e.g. { make: "FORD", type: "mpv" }. */
  openAllModels(filters = {}) {
    this.modelsFilter = { ...EMPTY_MODEL_FILTER, ...filters };
    this.modelsLimit = MODELS_PAGE;
    const search = this.el("models-search");
    if (search) search.value = this.modelsFilter.query || "";
    return this.showView("models");
  }

  setModelFilter(change) {
    this.modelsFilter = { ...this.modelsFilter, ...change };
    this.modelsLimit = MODELS_PAGE;
    this.renderAllModels();
  }

  /** Filters of the All models page → listAllModels() filters. */
  modelSearchParams(limit = this.modelsLimit) {
    const f = this.modelsFilter;
    return {
      query: f.query,
      make: f.make,
      type: f.type,
      year: f.year ? Number(f.year) : null,
      current: f.status === "current" ? true : f.status === "discontinued" ? false : undefined,
      limit,
    };
  }

  /** Open a model from the All models page: newest year, straight to its report. */
  async researchFromCatalog(make, model, year) {
    this.showView("research");
    this.selection = { make, model, year };
    return this.researchModel({ make, model, year }, true);
  }

  renderModelFilters() {
    const fill = (id, options, value) => {
      const sel = this.el(id);
      if (!sel) return;
      sel.replaceChildren(...options.map(([label, v]) => new Option(label, v)));
      sel.value = value;
    };
    const makes = [...new Set([...VehicleResearch.catalogCache.values()].filter((c) => c?.ok).map((c) => c.make))].sort();
    fill("models-make", [["All brands", ""], ...makes.map((m) => [this.displayMake(m), m])], this.modelsFilter.make);
    fill(
      "models-type",
      [["All types", ""], ...Object.entries(VehicleResearch.BODY_TYPES).map(([k, label]) => [label, k])],
      this.modelsFilter.type
    );
    const range = CATALOG?.yearRange || { from: VehicleResearch.FIRST_YEAR, to: VehicleResearch.lastYear() };
    const years = [];
    for (let y = range.to; y >= range.from; y -= 1) years.push([String(y), String(y)]);
    fill("models-year", [["Any year", ""], ...years], this.modelsFilter.year);
    fill(
      "models-status",
      [["Any status", ""], ["Still sold", "current"], ["Discontinued", "discontinued"]],
      this.modelsFilter.status
    );
  }

  renderAllModels() {
    const grid = this.el("models-grid");
    if (!grid) return null;
    const res = this.listAllModels(this.modelSearchParams());
    const countEl = this.el("models-count");
    const more = this.el("models-more");
    if (!res.ok) {
      grid.replaceChildren(this.node("p", "alert-line", res.reason));
      if (more) more.hidden = true;
      return res;
    }
    if (countEl) {
      const total = `${FORMAT_INT.format(res.totalMatches)} model${res.totalMatches === 1 ? "" : "s"} from ${res.makes} brand${res.makes === 1 ? "" : "s"}`;
      countEl.textContent = res.count < res.totalMatches ? `${total} · showing ${res.count}` : total;
    }
    if (more) more.hidden = res.count >= res.totalMatches;
    if (!res.models.length) {
      grid.replaceChildren(this.node("p", "muted", "No model matches these filters. Try another spelling or press Reset."));
      return res;
    }
    grid.replaceChildren(...res.models.map((m) => this.modelCard(m)));
    return res;
  }

  modelCard(m) {
    const card = this.node("article", "model-card");
    card.setAttribute("data-make", m.make);
    card.setAttribute("data-model", m.model);
    const photo = this.photoFor(m.make, m.model);
    const figure = this.node("figure", "model-figure");
    if (photo) {
      const img = this.node("img", "model-photo");
      img.src = photo.url;
      img.alt = `${this.displayMake(m.make)} ${m.model}`;
      img.loading = "lazy";
      img.addEventListener("error", () => {
        img.hidden = true;
      });
      const credit = this.node("figcaption", "photo-credit");
      const link = this.node("a", "", `${photo.author}, ${photo.license}`);
      link.href = photo.fileUrl;
      link.target = "_blank";
      link.rel = "noopener";
      credit.append("Photo: ", link);
      figure.append(img, credit);
    } else {
      figure.append(this.brandBadge(m.make, "model-photo-fallback"));
    }
    const types = (m.types || []).map((t) => VehicleResearch.BODY_TYPES[t]).filter(Boolean).join(" · ");
    const body = this.node("div", "model-card-body");
    const title = this.node("h3", "model-card-title");
    const titleLink = this.node("a", "model-card-link", m.model);
    titleLink.href = modelPageUrl(m.make, m.model);
    title.append(titleLink);
    body.append(
      this.node("p", "model-card-make", this.displayMake(m.make)),
      title,
      this.node("p", "model-card-meta", [types, yearRanges(m.years)].filter(Boolean).join(" · ")),
      this.node("span", m.current ? "status-badge status-current" : "status-badge status-past", m.current ? "Still sold" : "Discontinued")
    );
    const year = this.modelsFilter.year && m.years.includes(Number(this.modelsFilter.year)) ? Number(this.modelsFilter.year) : m.lastYear;
    // The whole card opens the model page; the button opens it on the chosen year.
    const btn = this.node("a", "btn-dark btn-small", `Research ${year}`);
    btn.href = modelPageUrl(m.make, m.model, year);
    body.append(btn);
    const photoLink = this.node("a", "model-figure-link");
    photoLink.href = modelPageUrl(m.make, m.model);
    photoLink.setAttribute("tabindex", "-1");
    photoLink.setAttribute("aria-hidden", "true");
    photoLink.append(figure);
    card.append(photoLink, body);
    return card;
  }

  /** Brand logo or initials, used where a model has no photo. */
  brandBadge(make, className) {
    const brand = this.brandFor(make);
    const box = this.node("div", className);
    if (brand?.logoUrl) {
      const img = this.node("img", "brand-logo");
      img.src = brand.logoUrl;
      img.alt = "";
      img.width = 48;
      img.height = 48;
      box.append(img);
    } else {
      box.append(this.node("span", "brand-initials", brand?.initials || String(make).slice(0, 2)));
    }
    box.setAttribute("aria-hidden", "true");
    return box;
  }

  // ---------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------

  /** NHTSA's own counts by model year, the reserve for what the live search misses. */
  async loadCounts() {
    this.counts ??= await loadRecords();
  }

  /** Compare these model years and show the table: the box, the example and "+ Compare" all end here. */
  async compareCars(cars) {
    this.manageCompare({ action: "clear" });
    for (const car of cars) this.manageCompare({ action: "add", ...car });
    this.reveal("compare-section");
    return this.compareModels({}, true);
  }

  /** A photo near the model year, else the model's one photo. near: false when it can be another generation. */
  async carPhoto({ make, model, year }) {
    this.yearPhotos ??= import("./data/photos-by-year.js").then((m) => m.YEAR_PHOTOS).catch(() => null);
    const [byYear] = await Promise.all([this.yearPhotos, this.loadPhotos()]);
    const rows = byYear?.photos[this.photoKey(make, model)] || [];
    // Within a year, file names of other markets go last: there the older generation can still be on sale.
    const far = (row) => yearGap(year, row) + (OTHER_MARKET.test(row[3]) ? 0.5 : 0);
    const best = rows.reduce((a, b) => (!a || far(b) < far(a) ? b : a), null);
    if (best && yearGap(year, best) <= 2) return { ...yearPhoto(best, byYear.credits), near: true };
    const photo = this.photoFor(make, model);
    return photo && { ...photo, near: false };
  }

  carFigure(vehicle) {
    const figure = this.node("figure", "car-card-photo");
    figure.append(this.brandBadge(vehicle.make, "model-photo-fallback"));
    void this.carPhoto(vehicle).then((photo) => {
      if (!photo) return;
      const img = this.node("img", "model-photo");
      img.src = photo.url;
      img.alt = `${this.displayMake(vehicle.make)} ${vehicle.model}`;
      const credit = this.node("figcaption", "photo-credit");
      const link = this.node("a", "", `${photo.author}, ${photo.license}`);
      link.href = photo.fileUrl;
      link.target = "_blank";
      link.rel = "noopener";
      credit.append(photo.near ? "Photo: " : "Photo of the model, maybe of another year: ", link);
      img.addEventListener("error", () => figure.replaceChildren(this.brandBadge(vehicle.make, "model-photo-fallback")));
      figure.replaceChildren(img, credit);
    });
    return figure;
  }

  /** The four facts of one model year, from a model report or a VIN audit. */
  carFacts(r, vehicle) {
    const saved = this.counts?.({ claimed: vehicle });
    // The live search misses some names (a C-Class recall filed under C300) or answers in part: then the saved count.
    const count = (live, kept, name) => countText(countOf(r, name, live, kept));
    const range = (values) => {
      const list = values.map(Number).filter((n) => n > 0);
      return list.length ? (Math.min(...list) === Math.max(...list) ? String(list[0]) : `${Math.min(...list)}–${Math.max(...list)}`) : "";
    };
    const tests = r.safetyRatings?.variants || (r.safetyRatings ? [r.safetyRatings] : []);
    const stars = Math.max(0, ...tests.map((v) => Number(v.overallRating)).filter(Number.isFinite));
    const fuel = r.fuelEconomy?.variants || (r.fuelEconomy ? [r.fuelEconomy] : []);
    const estimate = r.fuelEstimate && range([r.fuelEstimate.min, r.fuelEstimate.max]);
    const recalls = r.recallSummary, urgent = (recalls.parkItCount || 0) + (recalls.parkOutsideCount || 0) || (countOf(r, "Recalls", recalls.totalRecalls, saved?.recalls).saved ? saved?.urgent || 0 : 0);
    return [
      ["Recalls", count(recalls.totalRecalls, saved?.recalls, "Recalls"), urgent ? `${urgent} say do not drive or park outside` : "", urgent > 0],
      ["Owner complaints", count(r.complaintSummary.totalComplaints, saved?.complaints, "Complaints"), ""],
      ["Crash tests", stars ? `${stars} of 5` : partial(r, "Crash tests") ? "No answer" : "Not rated", stars ? "stars, best version" : ""],
      ["Fuel economy", range(fuel.map((v) => v.combinedMpg)) || estimate || "No figure", range(fuel.map((v) => v.combinedMpg)) ? "mpg combined" : estimate ? "mpg, estimate from EPA lab tests" : ""],
    ];
  }

  /** The short answer about one car. The model page has the full report. */
  renderReport() {
    const section = this.el("report-section");
    const body = this.el("report-body");
    const heading = this.el("report-heading");
    if (!body) return;
    const audit = this.current?.kind === "vin" ? this.current.audit : null;
    const r = audit || this.current?.report;
    const v = audit ? { make: VehicleResearch.normalizeMake(audit.decoded.make), model: audit.decoded.model, year: Number(audit.decoded.year) } : r?.vehicle;
    // A model-page link left by the assistant goes away once another model is shown.
    if (this.modelPageCtaKey && v && this.modelPageCtaKey !== `${v.make}|${VehicleResearch.modelKey(v.model)}`) {
      this.el("model-page-cta")?.remove();
      this.modelPageCtaKey = null;
    }
    if (section) section.hidden = !r && !this.modelPageCtaKey;
    if (!r) {
      body.replaceChildren();
      return;
    }
    if (heading) heading.textContent = this.vehicleLabel(v) + (audit ? ` · VIN ${audit.vin}` : "");

    const info = this.node("div", "car-card-info");
    if (audit) {
      const d = audit.decoded;
      info.append(this.node("p", "car-card-vin", [d.trim, d.drivetrain, d.displacementL ? `${d.displacementL} L${d.cylinders ? ` ${d.cylinders}-cylinder` : ""}` : "", d.fuelType, d.plantCountry ? `built in ${String(d.plantCountry).toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\bUsa\b/, "USA").replace(/^United States.*/, "the USA")}` : ""].filter(Boolean).join(" · ")));
      info.append(audit.claimDiff.fields.length ? this.claimBlock(audit.claimDiff)
        : this.node("p", "muted", "To check what a seller says, paste the listing text together with the VIN."));
    }
    const facts = this.node("dl", "car-facts");
    for (const [label, value, note, alert] of this.carFacts(r, v)) {
      const box = this.node("div", alert ? "is-alert" : "");
      const dd = this.node("dd", "", value);
      if (note) dd.append(this.node("small", "", note));
      box.append(this.node("dt", "", label), dd);
      facts.append(box);
    }
    const top = !partial(r, "Complaints") && r.complaintSummary.topComponents?.[0]?.component;
    info.append(
      facts,
      this.node("p", "muted", `${top ? `Most complaints are about: ${sentence(top)}. ` : ""}Counts cover every US ${this.vehicleLabel(v)}, not one car, and popular models collect more.${r.fromCache ? ` Read ${new Date(r.provenance.researchedAt).toLocaleDateString("en-US")}.` : ""}`),
      this.cardActions(v)
    );
    const card = this.node("div", "car-card");
    card.append(this.carFigure(v), info);
    body.replaceChildren(card);
  }

  cardActions(vehicle) {
    const row = this.node("div", "report-actions");
    const full = this.node("a", "btn-dark", "Full report →");
    full.href = modelPageUrl(vehicle.make, vehicle.model, vehicle.year);
    const key = reportKey(vehicle);
    const added = this.compareItems.some((i) => reportKey(i) === key);
    const compare = this.node("button", added ? "btn-secondary active" : "btn-secondary", added ? "In comparison" : "+ Compare");
    compare.type = "button";
    compare.addEventListener("click", () => {
      const res = this.manageCompare({ action: added ? "remove" : "add", ...vehicle });
      if (!res.ok) this.setOpenFeedback(res.reason);
      this.renderReport();
      if (!added && res.ok && this.compareItems.length > 1) void this.compareModels({}, true);
    });
    row.append(full, compare);
    if (this.brandFor(vehicle.make)) {
      const cars = this.node("a", "car-card-listings", "Sample listings →");
      cars.href = `./listings.html?${new URLSearchParams({ make: this.displayMake(vehicle.make), model: vehicle.model })}`;
      row.append(cars);
    }
    return row;
  }

  claimBlock(claimDiff) {
    const box = this.node("div", "claims");
    box.append(this.node("p", `verdict-badge verdict-${claimDiff.verdict.toLowerCase()}`, VERDICT_LABELS[claimDiff.verdict] || claimDiff.verdict));
    const ul = this.node("ul", "diff-list");
    for (const f of claimDiff.fields) {
      ul.append(this.node("li", `diff-row diff-${f.status}`, `${f.status === "verified" ? "✓" : f.status === "mismatch" ? "✗" : "?"} ${f.label}: ${f.detail}`));
    }
    box.append(ul);
    return box;
  }

  renderCompare() {
    const section = this.el("compare-section");
    const list = this.el("compare-list");
    const run = this.el("compare-run");
    if (section) section.hidden = !this.compareItems.length && !this.latestComparison?.ok;
    if (run) run.hidden = this.compareItems.length < 2 || !!this.latestComparison?.ok;
    if (!list) return;
    list.hidden = !!this.latestComparison?.ok; // the table names the cars
    list.replaceChildren(
      ...this.compareItems.map((item) => {
        const li = this.node("li", "compare-item");
        const btn = this.node("button", "btn-link", "Remove");
        btn.type = "button";
        btn.setAttribute("aria-label", `Remove the ${this.vehicleLabel(item)}`);
        btn.addEventListener("click", () => {
          this.manageCompare({ action: "remove", ...item });
          if (this.current) this.renderReport();
        });
        li.append(this.node("span", "", this.vehicleLabel(item)), btn);
        return li;
      })
    );
    if (this.compareItems.length === 1) list.append(this.node("li", "muted", "Check another car and press + Compare."));
  }

  /** One column per car, one row per fact. */
  renderCompareTable() {
    const host = this.el("compare-table");
    if (!host) return;
    const res = this.latestComparison;
    if (!res?.ok) {
      host.replaceChildren();
      return;
    }
    const range = (r, fmt = (x) => x) => (r ? (r.min === r.max ? fmt(r.min) : `${fmt(r.min)}–${fmt(r.max)}`) : "–");
    const saved = (r) => this.counts?.({ claimed: r.vehicle });
    const recalls = (r) => countOf(r, "Recalls", r.totalRecalls, saved(r)?.recalls);
    const complaints = (r) => countOf(r, "Complaints", r.totalComplaints, saved(r)?.complaints);
    // Crashes and fires come from the complaints, so from the same source as their count.
    const reported = (r) => (complaints(r).saved ? saved(r) : complaints(r).value === null ? null : r);
    const rows = [
      ["Recalls", (r) => countText(recalls(r)) + (r.parkItRecalls ? ` (${r.parkItRecalls} do not drive)` : "")],
      ["Owner complaints", (r) => countText(complaints(r))],
      ["Most complaints", (r) => (r.topComplaintArea && !partial(r, "Complaints") ? sentence(r.topComplaintArea).replace(/^./, (c) => c.toUpperCase()) : "–")],
      ["Crashes / fires reported", (r) => (reported(r) ? `${reported(r).crashes} / ${reported(r).fires}` : "–")],
      ["Crash tests", (r) => (r.bestOverallSafety ? `${r.bestOverallSafety} of 5 stars` : partial(r, "Crash tests") ? "No answer" : "Not rated")],
      ["Combined mpg", (r) => (r.combinedMpgEstimate ? `${range(r.combinedMpgEstimate)} est.` : range(r.combinedMpg))],
      ["Fuel cost a year", (r) => range(r.annualFuelCostUsd, (x) => FORMAT_CURRENCY.format(x))],
    ].filter(([, value]) => res.rows.some((r) => r.ok && value(r) !== "–"));
    const table = this.node("table", "data-table compare-cars");
    const head = this.node("tr");
    head.append(this.node("td"));
    for (const { vehicle: v } of res.rows) {
      const th = this.node("th");
      th.setAttribute("scope", "col");
      const link = this.node("a", "", this.vehicleLabel(v));
      link.href = modelPageUrl(v.make, v.model, v.year);
      th.append(link);
      head.append(th);
    }
    table.append(head);
    rows.forEach(([label, value], i) => {
      const tr = this.node("tr");
      const th = this.node("th", "", label);
      th.setAttribute("scope", "row");
      tr.append(th);
      for (const r of res.rows) tr.append(this.node("td", "", r.ok ? String(value(r)) : i ? "–" : `No answer: ${r.reason}`));
      table.append(tr);
    });
    const wrap = this.node("div", "table-wrap");
    wrap.append(table);
    host.replaceChildren(
      wrap,
      this.node("p", "muted", res.rows.some((r) => r.combinedMpgEstimate) ? `${res.note} est.: estimate from EPA lab tests, because EPA's live record gave no mpg.` : res.note)
    );
  }

  renderPeerPanel() {
    const body = this.el("peer-panel-body");
    if (!body) return;
    const p = this.latestPeerInspection;
    if (!p) {
      body.replaceChildren(this.node("p", "muted", `Linked partner: ${ORIGINS.auditNodeNetworkUrl}. Paste any agentic site URL in the box above to inspect it.`));
      return;
    }
    if (!p.ok) {
      body.replaceChildren(this.node("p", "alert-line", `Peer check failed: ${p.reason}`));
      return;
    }
    body.replaceChildren(
      this.node(
        "p",
        "",
        `${p.brand} · Network: ${p.primaryNetwork?.name || "N/A"} · Front agent: ${p.primaryNetwork?.frontMan || "N/A"} · CORS: ${p.corsHeaderObserved || "same-origin"} · Bridge: ${p.actions?.bridgePath || "none"}`
      ),
      this.node("p", "telemetry-line", `Declared tools: ${(p.actions?.agentTools || []).join(", ") || "None"}`)
    );
  }

  renderTraceLog() {
    const list = this.el("trace-log");
    if (!list) return;
    if (!this.traceLog.length) {
      list.replaceChildren(this.node("li", "muted", "No network calls yet."));
      return;
    }
    list.replaceChildren(...this.traceLog.map((e) => this.node("li", "", `[${e.at}] ${e.stage}: ${e.detail}`)));
  }

  renderQueryHistory() {
    const list = this.el("history-list");
    if (!list) return;
    if (!this.queryHistory.length) {
      list.replaceChildren(this.node("li", "muted", "Questions you ask the assistant are saved in this browser."));
      return;
    }
    list.replaceChildren(
      ...this.queryHistory.map((i) => this.node("li", "history-item", `[${i.at}] [${i.provenanceStatus}] Q: ${i.query} → ${i.reply}`))
    );
  }
}

/** Link to the model page, e.g. model.html?make=TOYOTA&model=RAV4&year=2020 */
/** First 4-digit year in a Commons file name, or null (same rule as gallery.js). */
function yearInFileName(name) {
  const m = String(name || "").match(/(?:^|[^0-9])((?:19|20)[0-9]{2})(?:[^0-9]|$)/);
  return m ? Number(m[1]) : null;
}

export function modelPageUrl(make, model, year = null) {
  const q = new URLSearchParams({ make: VehicleResearch.normalizeMake(make), model });
  if (year) q.set("year", String(year));
  return `./model.html?${q.toString()}`;
}

export class App {
  static page = new CarProofResearchPage();
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  App.page.init();
}
