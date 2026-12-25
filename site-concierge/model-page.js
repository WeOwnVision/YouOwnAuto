/**
 * Model page (model.html?make=TOYOTA&model=RAV4[&year=2020]): one model, one model year at a time.
 *
 *   Showcase        photos of the model and a summary card (crash rating, recalls, complaints, power, mpg)
 *   Model year      every year as a button, newest first; the busiest complaint year is marked
 *   Data summary    headline, findings and five coverage cards (what the public data has)
 *   Complaints      complaints per model year by system, the systems behind them, every record
 *   Safety          NHTSA 5-Star scores of each tested version, equipment, rollover risk
 *   Specs           powertrains, dimensions and weight, fuel economy
 *   About           Wikipedia description and infobox facts
 *
 * Data: NHTSA recalls and complaints (VehicleResearch.fetchRecords), NCAP, EPA, Transport Canada,
 * Wikipedia. The analysis is in research-brief.js (pure functions); this file only renders.
 * A value that is not on record is said so, never shown as "0" or "No".
 */
import { BRANDS } from "./data/brands.js";
import { VehicleResearch } from "./lib/vehicle-research.js";
import { App, modelPageUrl, yearRanges } from "./script.js";
import { enginesFor } from "./buyer/engines.js";
import {
  articleSummary,
  coverPhoto,
  fetchArticlePhotos,
  fetchGenerations,
  fetchInfoboxFacts,
  findModelArticle,
  generationForYear,
  rankGalleryFiles,
  yearInName,
} from "./gallery.js";
import * as RB from "./research-brief.js";

// Helpers live in gallery.js (shared with the agent tool); re-exported for tests.
export { yearInName, rankGalleryFiles };

const MAX_PHOTOS = 18;
const THUMBS = 3;
const ISSUES_SHOWN = 4;
const RECORDS_PAGE = 6; // records shown at first; "Show more" adds RECORDS_MORE
const RECORDS_MORE = 25;
const COUNTS_KEY = "carproof-yearcounts-v1";
const COUNTS_TTL_MS = 7 * 24 * 3600 * 1000;
const CHECKED_KEY = "carproof-checklist-v1";
const ROLE_LABEL = { safety: "Safety", costly: "Costly", info: "Info", ask: "Ask" };
const SECTIONS = ["model-hero", "years", "brief", "compare", "safety", "specs", "profile"];
const COVERAGE_ORDER = ["crash", "specs", "recalls", "complaints", "fuel"];
const INT = new Intl.NumberFormat("en-US");
const has = (v) => v !== null && v !== undefined && v !== "";
const plural = (n, one, many = one + "s") => `${INT.format(n)} ${n === 1 ? one : many}`;

/** Tiny DOM builder: h("a", { href, class: "x" }, "text", child). */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

/** A value that is not on record, written out in muted text. */
const missing = (text) => h("span", { class: "lp-missing" }, text);
const num = (text) => h("span", { class: "mp-num" }, text);

const SVG_NS = "http://www.w3.org/2000/svg";
function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  for (const c of children.flat()) if (c) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}

/** Glyphs (currentColor, 14px): incidents, coverage marks, external link. */
const ICON_PATHS = {
  crash: "M7 1l1.4 3.6L12 3l-1.6 3.6L14 8l-3.6 1.4L12 13l-3.6-1.6L7 15l-1.4-3.6L2 13l1.6-3.6L0 8l3.6-1.4L2 3l3.6 1.6z",
  fire: "M7 0c1 3 5 4.5 5 9a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5 0 2 1 3 2 3C6 5 5 2.5 7 0z",
  injury: "M5 1h4v4h4v4H9v4H5V9H1V5h4z",
  death: "M7 1a5 5 0 0 1 5 5v8H2V6a5 5 0 0 1 5-5zM6 4v2H4v2h2v4h2V8h2V6H8V4z",
  check: "M2 7.5l3 3 7-7",
  dash: "M3 7h8",
  external: "M8 1h5v5M13 1L6.5 7.5M11 9v4H1V3h4",
};
function icon(name, label = "") {
  const line = name === "check" || name === "dash" || name === "external";
  return svg(
    "svg",
    { viewBox: "0 0 14 14", width: 14, height: 14, class: `mp-icon mp-icon-${name}`, "aria-hidden": label ? null : "true", role: label ? "img" : null, "aria-label": label || null },
    svg(
      "path",
      line
        ? { d: ICON_PATHS[name], fill: "none", stroke: "currentColor", "stroke-width": 1.6, "stroke-linecap": "round", "stroke-linejoin": "round" }
        : { d: ICON_PATHS[name], fill: "currentColor" }
    )
  );
}

function incidentIcons(inc, linkTo = null) {
  const items = [
    ["crash", inc.crashes, "crash", "crashes"],
    ["fire", inc.fires, "fire", "fires"],
    ["injury", inc.injuries, "injury", "injuries"],
    ["death", inc.deaths, "death", "deaths"],
  ].filter(([, count]) => count > 0);
  if (!items.length) return null;
  const wrap = h("span", { class: "mp-incidents" });
  for (const [kind, count, one, many] of items) {
    const label = `${count} ${count === 1 ? one : many}`;
    const inner = [icon(kind), h("span", { class: "mp-num" }, String(count))];
    const attrs = { class: `mp-incident mp-incident-${kind}`, title: label, "aria-label": label };
    wrap.append(linkTo ? h("a", { ...attrs, href: linkTo }, inner) : h("span", attrs, inner));
  }
  return wrap;
}

function stars(rating) {
  const n = Number(rating);
  if (!(n >= 1 && n <= 5)) return null;
  return h("span", { class: "lp-stars", role: "img", "aria-label": `${n} out of 5 stars` }, "★".repeat(n), h("span", { class: "lp-stars-off" }, "★".repeat(5 - n)));
}

/** "FWD", "AWD", … in a crash-test version name ("2018 Honda CR-V SUV AWD"), or "". */
function driveOf(text = "") {
  const t = String(text);
  for (const [re, code] of [[/\bAWD\b|all[- ]wheel/i, "AWD"], [/\b4WD\b|\b4X4\b|4[- ]wheel/i, "4WD"], [/\bFWD\b|front[- ]wheel/i, "FWD"], [/\bRWD\b|rear[- ]wheel/i, "RWD"], [/\b2WD\b/i, "2WD"]]) {
    if (re.test(t)) return code;
  }
  return "";
}

/** Fuel type in a version name; plain names are gasoline versions. */
function fuelOf(text = "") {
  const t = String(text);
  if (/\bphev\b|plug-in|\bprime\b/i.test(t)) return "Plug-in hybrid";
  if (/hybrid|\bhev\b/i.test(t)) return "Hybrid";
  if (/electric|\bev\b|\bbev\b/i.test(t)) return "Electric";
  if (/diesel|\btdi\b/i.test(t)) return "Diesel";
  return "Gasoline";
}

/** "201–255" from values like "203" and "201–203"; null when none. */
function range(values, unit = "") {
  const all = values.flatMap((v) => String(v ?? "").split(/[–-]/)).map(Number).filter((x) => Number.isFinite(x) && x > 0);
  if (!all.length) return null;
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  return `${lo === hi ? INT.format(lo) : `${INT.format(lo)}–${INT.format(hi)}`}${unit}`;
}

/** Catalog spelling of a model NHTSA writes in capitals ("ODYSSEY" → "Odyssey"). */
function catalogName(make, model) {
  const key = VehicleResearch.modelKey(model);
  const hit = VehicleResearch.catalogCache.get(make)?.models?.find((m) => VehicleResearch.modelKey(m.model) === key);
  if (hit) return hit.model;
  return model === model.toUpperCase() && model.length > 3 ? model.charAt(0) + model.slice(1).toLowerCase() : model;
}

/** Short quote for a card. Old NHTSA complaints are all capitals; they are shown in sentence case here (the record keeps the original). */
function excerpt(text, max = 280) {
  let t = String(text || "").trim();
  const letters = t.replace(/[^A-Za-z]/g, "");
  if (letters.length > 20 && letters.replace(/[^A-Z]/g, "").length / letters.length > 0.8) {
    t = t.toLowerCase().replace(/(^|[.!?]\s+)([a-z])/g, (m, p, c) => p + c.toUpperCase()).replace(/\bi\b/g, "I");
  }
  return t.length > max ? `${t.slice(0, max).replace(/\s+\S*$/, "")}…` : t;
}

function readJson(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || "{}") || {};
  } catch {
    return {};
  }
}
function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage full or blocked: the page still works
  }
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

class ModelPage {
  constructor() {
    const q = new URLSearchParams(window.location.search);
    this.make = VehicleResearch.normalizeMake(q.get("make") || "");
    this.modelParam = q.get("model") || "";
    this.yearParam = Number(q.get("year")) || null;
    this.briefPreview = q.get("brief") === "agent-preview";
    this.brand = BRANDS.find((b) => b.make === this.make) || null;
    this.entry = null;
    this.year = null;
    this.token = 0;
    this.report = null;
    this.research_ = "loading"; // loading | ok | error
    this.analysis = null;
    this.agentBrief = null;
    this.checklist = [];
    this.counts = {}; // year → { total, systems, crashes, fires, injuries, deaths }
    this.related = null;
    this.photos = [];
    this.photoIndex = 0;
    this.photoState = "loading";
    this.article = null;
    this.generations = new Map();
    this.summary = null;
    this.infobox = null;
    this.ev = { tab: "complaints", system: "", serious: false, year: "", id: "", shown: RECORDS_PAGE };
    this.issuesAll = false;
    App.page.modelPageView = this; // lets website_open_model_page switch the year here
  }

  $(id) {
    return document.getElementById(id);
  }

  get brandName() {
    return this.brand?.name || this.make;
  }

  get title() {
    return `${this.brandName} ${this.entry.model}`;
  }

  get yearTitle() {
    return `${this.year} ${this.title}`;
  }

  get yearsNewest() {
    return [...this.entry.years].sort((a, b) => b - a);
  }

  async init() {
    this.bind();
    if (!this.make || !this.modelParam) {
      this.fail("No model was given. Open a model from the All models page.");
      return;
    }
    let catalog = VehicleResearch.catalogCache.get(this.make);
    if (!catalog?.ok) catalog = await App.page.listModels({ make: this.make }, false);
    const hit = catalog?.ok ? VehicleResearch.findModel(catalog, this.modelParam) : null;
    if (!hit?.ok) {
      this.fail(hit?.reason || catalog?.reason || `Unknown model "${this.modelParam}".`);
      return;
    }
    this.entry = hit.model;
    this.year = this.entry.years.includes(this.yearParam) ? this.yearParam : Math.max(...this.entry.years);
    this.loadCachedCounts();
    this.renderHero();
    this.renderYears();
    this.renderPhotos();
    this.renderLoading();
    void this.loadGallery();
    App.page.autoReveal = false;
    try {
      await this.research();
    } finally {
      App.page.autoReveal = true;
    }
  }

  fail(reason) {
    document.title = "Model not found — YourOwnAuto";
    this.$("model-make").textContent = "Model";
    this.$("model-title").textContent = "Model not found";
    this.$("model-meta").textContent = reason;
    this.$("model-rows").replaceChildren();
    this.$("model-actions").replaceChildren(h("a", { class: "lp-btn lp-btn-primary", href: "./index.html#all-models" }, "Browse all models"));
    this.$("gallery-main-frame").replaceChildren(h("div", { class: "lp-photo-empty" }, "No model to show"));
    for (const id of SECTIONS.slice(1)) this.$(id).hidden = true;
    this.$("lp-subnav").closest("nav").hidden = true;
  }

  status(text) {
    const el = this.$("model-feedback");
    el.textContent = text || "";
    el.hidden = !text;
  }

  // -------------------------------------------------------------------------
  // Showcase: summary card
  // -------------------------------------------------------------------------

  renderHero() {
    const e = this.entry;
    document.title = `${this.yearTitle} — YourOwnAuto`;
    this.$("model-make").textContent = this.brandName;
    this.$("model-title").textContent = this.yearTitle;
    this.$("model-meta").replaceChildren("Model years ", num(yearRanges(e.years)));
    const newest = Math.max(...[...VehicleResearch.catalogCache.values()].filter((c) => c?.ok).flatMap((c) => c.models.map((m) => Math.max(...m.years))));
    const last = Math.max(...e.years);
    const types = (e.types || []).map((t) => VehicleResearch.BODY_TYPES[t]).filter(Boolean);
    this.$("model-chips").replaceChildren(
      h("li", { class: last >= newest - 1 ? "lp-chip is-ok" : "lp-chip" }, last >= newest - 1 ? "Still sold" : `Discontinued after ${last}`),
      ...(types.length ? types.map((t) => h("li", { class: "lp-chip" }, t)) : [h("li", { class: "lp-chip is-missing" }, "Body type not listed")])
    );

    const r = this.report;
    const loading = this.research_ === "loading";
    const unknown = () => missing(loading ? "Loading…" : "Could not load");
    const variants = r?.safetyRatings?.variants || [];
    const best = Math.max(0, ...variants.map((v) => Number(v.overallRating)).filter((x) => x >= 1 && x <= 5));
    const crash = !r
      ? unknown()
      : best
        ? h("span", { class: "lp-inline" }, stars(best), num(`${best} / 5`), variants.length > 1 ? " best overall" : " overall")
        : missing(r.provenance?.safetyDegraded ? "Could not load" : variants.length ? "Not rated by NHTSA" : "Not crash-tested by NHTSA");
    const degraded = r?.provenance || {};
    const count = (value, one, isDegraded) =>
      !r ? unknown() : has(value) && value > 0 ? num((isDegraded ? "at least " : "") + plural(value, one)) : isDegraded ? missing("Could not load") : missing("None on record");
    const powertrains = r?.specs?.powertrains || [];
    const engines = this.engines();
    const hp = range(powertrains.map((p) => p.horsepower)) || range(engines.map((x) => x.hp));
    const rows = [
      ["Crash rating", crash],
      ["Recalls", count(r?.recallSummary?.totalRecalls, "campaign", degraded.recallsDegraded)],
      ["Complaints", count(r?.complaintSummary?.totalComplaints, "complaint", degraded.complaintsDegraded)],
      ["Horsepower", hp ? num(`${hp} hp`) : r ? missing("Not published") : unknown()],
      ["Fuel economy", this.economyText() || (r ? missing(this.allElectric() ? "Electric: no mpg figure" : "No EPA record") : unknown())],
    ];
    this.$("model-rows").replaceChildren(...rows.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]));
  }

  /** Engines EPA tested for this model year (Test Car List), lowest power first. */
  engines() {
    try {
      return enginesFor(this.brandName, this.entry.model, this.year);
    } catch {
      return [];
    }
  }

  allElectric() {
    const engines = this.engines();
    return engines.length > 0 && engines.every((e) => e.fuel === "Electric");
  }

  /** "26–30 mpg combined · 7.8–9.0 L/100 km" from EPA, else from EPA's lab tests; null without figures. */
  economyText() {
    const per100 = (lo, hi) => {
      const a = (235.215 / hi).toFixed(1);
      const b = (235.215 / lo).toFixed(1);
      return a === b ? `${a} L/100 km` : `${a}–${b} L/100 km`;
    };
    const epa = (this.report?.fuelEconomy?.variants || []).map((v) => Number(v.combinedMpg)).filter((x) => x > 0);
    if (epa.length) {
      const lo = Math.min(...epa);
      const hi = Math.max(...epa);
      return h("span", {}, num(`${range(epa)} mpg`), " combined · ", num(per100(lo, hi)));
    }
    const lab = this.engines().map((e) => e.mpg?.combined).filter((x) => x > 0);
    if (!lab.length) return null;
    return h(
      "span",
      { title: "Estimate from EPA lab tests, usually within 1–2 mpg of the window sticker" },
      num(`${range(lab)} mpg`),
      " combined · ",
      num(per100(Math.min(...lab), Math.max(...lab))),
      h("small", { class: "mp-dd-note" }, "EPA lab estimate")
    );
  }

  // -------------------------------------------------------------------------
  // Showcase: photos
  // -------------------------------------------------------------------------

  async loadGallery() {
    const status = this.$("gallery-status");
    try {
      await App.page.loadPhotos();
      const cover = App.page.photoFor(this.make, this.entry.model);
      if (cover) {
        this.photos = [coverPhoto(cover)];
        this.renderPhotos();
      }
      const article = cover?.article || (await findModelArticle(this.brandName, this.entry.model));
      this.article = article || null;
      if (article) {
        const [more, generations, summary] = await Promise.all([
          fetchArticlePhotos(article, this.entry.model, this.year).catch(() => []),
          fetchGenerations(article).catch(() => new Map()),
          articleSummary(article).catch(() => null),
        ]);
        this.generations = generations;
        this.summary = summary;
        const known = new Set(this.photos.map((p) => p.name));
        this.photos = [...this.photos, ...more.filter((p) => !known.has(p.name))].slice(0, MAX_PHOTOS);
        this.sortPhotos();
        await this.loadInfobox();
      }
      this.photoState = "ok";
      status.textContent = "";
    } catch (err) {
      this.photoState = this.photos.length ? "ok" : "error";
      status.textContent = this.photos.length ? "" : `Could not load photos from Wikipedia (${err.message}).`;
    }
    this.photoIndex = 0;
    this.renderPhotos();
    this.renderProfile();
  }

  /** Infobox facts of the article, and of the section of this model year's generation. */
  async loadInfobox() {
    if (!this.article) return;
    const target = generationForYear(this.generations, this.year);
    let section = null;
    if (target) for (const [index, g] of this.generations) if (g.number === target.number) { section = index; break; }
    const key = `${this.article}|${section}`;
    if (this.infobox?.key === key) return;
    try {
      this.infobox = { key, ...(await fetchInfoboxFacts(this.article, section)) };
    } catch {
      this.infobox = { key, lead: {}, generation: {} };
    }
  }

  /** Generation of a photo: its article section, else the year in its file name. */
  photoGeneration(p) {
    const bySection = this.generations.get(p.section);
    if (bySection) return bySection;
    const y = yearInName(p.name);
    return y ? generationForYear(this.generations, y) : null;
  }

  photoTag(p) {
    const g = this.photoGeneration(p);
    return g ? `${g.label}${g.start ? ` · from ${g.start}` : ""}` : "";
  }

  /** This year's generation first, then other tagged photos, closest model year first. */
  sortPhotos() {
    const target = generationForYear(this.generations, this.year);
    const ranked = rankGalleryFiles(this.photos, this.entry.model, this.year);
    const score = (p) => {
      const g = this.photoGeneration(p);
      return target && g?.number === target.number ? 0 : g ? 1 : 2;
    };
    this.photos = ranked.map((p, i) => ({ p, i })).sort((a, b) => score(a.p) - score(b.p) || a.i - b.i).map((x) => x.p);
  }

  renderPhotos() {
    const frame = this.$("gallery-main-frame");
    const main = this.photos[this.photoIndex];
    if (!main) {
      const text = this.photoState === "error" ? "Photos could not be loaded from Wikipedia" : this.photoState === "ok" ? "No photo of this model on Wikipedia" : "Loading photos…";
      const logo = this.brand?.logoUrl ? h("img", { src: this.brand.logoUrl, alt: "", class: "lp-photo-logo" }) : null;
      frame.replaceChildren(h("div", { class: "lp-photo-empty" }, logo, h("span", {}, text)));
      this.$("gallery-thumbs").replaceChildren();
      this.$("gallery-main-caption").textContent = "";
      return;
    }
    const tag = this.photoTag(main);
    const target = generationForYear(this.generations, this.year);
    frame.replaceChildren(
      h("img", {
        src: main.large || main.url,
        alt: `${this.title}${tag ? `, ${tag}` : ""}${main.caption ? `: ${main.caption}` : ""}`,
        onerror: (e) => {
          if (e.target.src !== main.url) e.target.src = main.url;
        },
      })
    );
    const thumbs = this.photos.filter((p) => p !== main).slice(0, THUMBS);
    this.$("gallery-thumbs").replaceChildren(
      ...thumbs.map((p) => {
        const label = `Show photo${this.photoTag(p) ? `: ${this.photoTag(p)}` : ""}`;
        const btn = h("button", { type: "button", class: "lp-thumb", "aria-label": label }, h("img", { src: p.url, alt: "", loading: "lazy", onerror: () => btn.remove() }));
        btn.addEventListener("click", () => {
          this.photoIndex = this.photos.indexOf(p);
          this.renderPhotos();
        });
        return btn;
      })
    );
    const match = target && this.photoGeneration(main)?.number === target.number;
    this.$("gallery-main-caption").replaceChildren(
      ...[
        tag ? h("span", { class: "lp-tag" }, tag) : "",
        match ? "Likely this model year's generation · " : "",
        "Photo: ",
        main.credit ? h("a", { href: main.fileUrl, target: "_blank", rel: "noopener" }, main.credit) : "credit not stated",
        this.article ? [" · ", h("a", { href: `https://en.wikipedia.org/wiki/${encodeURIComponent(this.article.replace(/ /g, "_"))}`, target: "_blank", rel: "noopener" }, "Wikipedia")] : "",
        this.photos.length > 1 ? [" · ", num(`${this.photoIndex + 1} of ${this.photos.length}`)] : "",
      ].flat()
    );
  }

  // -------------------------------------------------------------------------
  // Model year
  // -------------------------------------------------------------------------

  renderYears() {
    const wrap = this.$("model-year");
    const years = this.yearsNewest;
    const marks = RB.yearMarks(Object.fromEntries(years.filter((y) => this.counts[y]).map((y) => [y, this.counts[y]])));
    if (!marks.top) marks.max = null; // no complaints at all: no year to mark
    wrap.replaceChildren(
      ...years.map((y) => {
        const c = this.counts[y];
        const most = y === marks.max;
        const label = `${y}${c ? `, ${RB.n(c.total)} complaints` : ""}${most ? ", most complaints of this model's years" : ""}`;
        return h(
          "button",
          { type: "button", class: `mp-year${most ? " is-most" : ""}`, "aria-pressed": String(y === this.year), "aria-label": label, title: label, onclick: () => void this.chooseYear(y) },
          String(y)
        );
      })
    );
    const loaded = years.filter((y) => this.counts[y]).length;
    const note = this.$("years-note");
    if (years.length === 1) {
      note.textContent = "This model has one model year on record.";
    } else if (marks.max) {
      note.replaceChildren(
        h("span", { class: "mp-most-key", "aria-hidden": "true" }),
        h("strong", {}, `Most complaints: ${marks.max}`),
        ` (${RB.n(marks.top)})`,
        loaded < years.length ? ` among the ${loaded} of ${years.length} years loaded so far.` : ` of all ${years.length} model years.`,
        " Choosing a year reloads the sections below."
      );
    } else {
      note.textContent = loaded < years.length ? `Loading complaint counts for each year… Choosing a year reloads the sections below.` : "Choosing a year reloads the sections below.";
    }
  }

  bind() {
    const dialog = this.$("check");
    this.$("open-check").addEventListener("click", () => {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    });
    this.$("check-close").addEventListener("click", () => this.closeChecklist());
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) this.closeChecklist();
    });
    this.$("check-copy").addEventListener("click", () => void this.copyChecklist());
    this.$("compare-add").addEventListener("click", () => this.toggleCompare());
    this.$("issues-more").addEventListener("click", () => {
      this.issuesAll = !this.issuesAll;
      this.renderIssues();
    });
    const tabs = [this.$("tab-complaints"), this.$("tab-recalls")];
    const pick = (tab) => this.setEvidence({ tab: tab === tabs[0] ? "complaints" : "recalls", system: "", serious: false, year: "", id: "" });
    for (const tab of tabs) {
      tab.addEventListener("click", () => pick(tab));
      tab.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        const other = tabs.find((t) => t !== tab);
        if (other.disabled) return;
        pick(other);
        other.focus();
      });
    }
    this.$("ev-system").addEventListener("change", (e) => this.setEvidence({ system: e.target.value, id: "" }));
    this.$("ev-year").addEventListener("change", (e) => this.setEvidence({ year: e.target.value, id: "" }));
    this.$("ev-serious").addEventListener("change", (e) => this.setEvidence({ serious: e.target.checked, id: "" }));
    this.$("ev-more").addEventListener("click", () => {
      this.ev.shown += RECORDS_MORE;
      this.renderEvidenceList();
    });
    this.$("vin-form").addEventListener("submit", (e) => {
      e.preventDefault();
      this.lookupVin();
    });
    window.addEventListener("hashchange", () => this.applyHash(true));
    if ("IntersectionObserver" in window) {
      const links = [...this.$("lp-subnav").querySelectorAll("a")];
      const observer = new IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            if (!e.isIntersecting) continue;
            for (const a of links) a.toggleAttribute("aria-current", a.dataset.section === e.target.id);
          }
        },
        { rootMargin: "-35% 0px -60% 0px" }
      );
      for (const id of SECTIONS) observer.observe(this.$(id));
    }
  }

  closeChecklist() {
    const dialog = this.$("check");
    if (typeof dialog.close === "function" && dialog.open) dialog.close();
    else dialog.removeAttribute("open");
  }

  async chooseYear(year) {
    if (!this.entry.years.includes(year) || year === this.year) return;
    this.year = year;
    const url = new URL(window.location.href);
    url.searchParams.set("year", String(year));
    url.hash = "";
    window.history.replaceState(null, "", url);
    this.agentBrief = null;
    this.report = null;
    this.research_ = "loading";
    this.renderHero();
    this.renderYears();
    this.sortPhotos();
    this.photoIndex = 0;
    this.renderPhotos();
    this.renderLoading();
    void this.loadInfobox().then(() => this.renderProfile());
    await this.research();
  }

  // -------------------------------------------------------------------------
  // Research
  // -------------------------------------------------------------------------

  async research() {
    const token = ++this.token;
    this.status("");
    document.body.classList.add("is-loading");
    try {
      const report = await App.page.researchModel({ make: this.make, model: this.entry.model, year: this.year }, true);
      if (token !== this.token) return;
      if (!report.ok) {
        this.research_ = "error";
        this.status(report.reason);
        this.renderHero();
        this.renderLoading();
        return;
      }
      const records = await VehicleResearch.fetchRecords(report);
      if (token !== this.token) return;
      this.report = report;
      this.research_ = "ok";
      this.analysis = RB.analyzeYear(report, records);
      this.counts[this.year] = this.countsFromAnalysis(this.analysis);
      this.saveCount(this.year, this.counts[this.year]);
      this.checklist = RB.buildChecklist(this.analysis);
      this.ev = { tab: this.analysis.total ? "complaints" : "recalls", system: "", serious: false, year: "", id: "", shown: RECORDS_PAGE };
      this.issuesAll = false;
      this.related = null;
      this.status(report.warnings?.length ? report.warnings.join(" ") : "");
      this.renderAll();
      this.applyHash(false);
      void this.loadYearCounts(token);
      void this.loadRelated(token);
    } catch (err) {
      if (token !== this.token) return;
      this.research_ = "error";
      this.status(`Could not load the model-year record (${err.message}).`);
      this.renderHero();
      this.renderLoading();
    } finally {
      if (token === this.token) document.body.classList.remove("is-loading");
    }
  }

  countsFromAnalysis(a) {
    const systems = {};
    for (const s of a.systems) if (s.complaints) systems[s.system] = s.complaints;
    return { total: a.total, systems, ...a.incidents };
  }

  /** Placeholders while the model-year record loads, or after it failed. */
  renderLoading() {
    const text = (what) => (this.research_ === "error" ? `The ${what} could not be loaded. Try again later.` : `Loading ${what}…`);
    this.$("brief-title").textContent = `What do we know about the ${this.yearTitle}?`;
    this.$("brief-voice").textContent = "Data summary";
    this.$("brief-headline").textContent = text("NHTSA records");
    this.$("brief-meta").textContent = "";
    this.$("brief-findings").replaceChildren();
    this.$("brief-coverage").replaceChildren();
    this.$("safety-body").replaceChildren(h("div", { class: "lp-card lp-empty" }, text("crash-test ratings")));
    this.$("specs-body").replaceChildren(h("div", { class: "lp-card lp-empty" }, text("specifications")));
    this.updateCompareButtons();
  }

  renderAll() {
    this.renderHero();
    this.renderYears();
    this.renderBrief();
    this.renderChecklist();
    this.renderCompare();
    this.renderIssues();
    this.renderEvidence();
    this.renderSafety();
    this.renderSpecs();
    this.renderProfile();
  }

  // -------------------------------------------------------------------------
  // Data summary
  // -------------------------------------------------------------------------

  /** For the agent: replace the data summary with its own brief (serif voice). */
  showAgentBrief(brief = {}) {
    const findings = (brief.findings || []).slice(0, 3).map((f) => ({
      role: ["safety", "costly", "info"].includes(f.role) ? f.role : "info",
      text: String(f.text || ""),
      evidence: f.evidence?.href ? { label: String(f.evidence.label || "records"), href: String(f.evidence.href) } : null,
    }));
    this.agentBrief = { voice: "agent", state: findings.length ? "full" : "sparse", headline: String(brief.headline || ""), findings, preparedAt: new Date().toISOString() };
    this.renderBrief();
    return { ok: true };
  }

  renderBrief() {
    const a = this.analysis;
    const sec = this.$("brief");
    if (!a) return;
    const rules = RB.ruleBrief(a, { name: this.yearTitle, year: this.year, yearInfo: RB.yearInfo(this.counts, this.year) });
    let brief = this.agentBrief || rules;
    let preview = false;
    if (!this.agentBrief && this.briefPreview) {
      brief = { ...rules, voice: "agent" };
      preview = true;
    }
    sec.dataset.voice = brief.voice;
    sec.dataset.state = brief.state;
    this.$("brief-title").textContent = `What do we know about the ${this.yearTitle}?`;
    this.$("brief-voice").textContent = brief.voice === "agent" ? (preview ? "Agent layout preview" : "YourOwnAuto Agent") : "Data summary · written by fixed rules";
    const updated = RB.formatDate(new Date(brief.preparedAt || a.researchedAt || Date.now()));
    const based = a.recordCount ? `Based on ${RB.n(a.recordCount)} NHTSA record${a.recordCount === 1 ? "" : "s"}` : "No NHTSA recall or complaint records for this model year";
    this.$("brief-meta").textContent =
      brief.voice === "agent"
        ? [preview ? "Layout preview · text is rule-based" : "Prepared by YourOwnAuto Agent", based, `Updated ${updated}`].join(" · ")
        : [based, `Updated ${updated}`].join(" · ");
    this.$("brief-headline").textContent = brief.headline;

    const list = this.$("brief-findings");
    list.hidden = brief.state === "sparse" || !brief.findings.length;
    list.replaceChildren(
      ...brief.findings.map((f) =>
        h(
          "li",
          { class: "mp-finding", "data-role": f.role },
          h("span", { class: "mp-role-tag" }, ROLE_LABEL[f.role] || "Info"),
          h("p", {}, f.text),
          f.evidence ? h("a", { class: "mp-evidence-link", href: f.evidence.href }, `${f.evidence.label} →`) : null
        )
      )
    );
    this.renderCoverage();
  }

  /** Five cards: what the public data has for this model year. Available is tinted, missing stays neutral. */
  renderCoverage() {
    const a = this.analysis;
    const r = this.report;
    const byKey = Object.fromEntries(a.coverage.map((c) => [c.key, c]));
    const variants = r?.safetyRatings?.variants || [];
    const rated = variants.filter((v) => Number(v.overallRating) >= 1).length;
    const powertrains = r?.specs?.powertrains?.length || 0;
    const dims = r?.specs?.dimensions?.length || 0;
    const epa = r?.fuelEconomy?.variants?.length || 0;
    const lab = this.engines().filter((e) => e.mpg).length;
    const degraded = r?.provenance || {};
    const cards = {
      crash: variants.length
        ? { present: true, value: rated ? `${plural(variants.length, "version")} tested` : `${plural(variants.length, "version")}, not rated`, target: "#safety" }
        : { present: false, value: degraded.safetyDegraded ? "Could not load" : "Not crash-tested by NHTSA" },
      specs: powertrains || dims
        ? { present: true, value: [powertrains ? plural(powertrains, "powertrain") : "", dims ? "dimensions" : ""].filter(Boolean).join(" · "), target: "#specs" }
        : { present: false, value: "No public record" },
      recalls: a.recalls.length
        ? { present: true, value: plural(a.recalls.length, "campaign"), target: byKey.recalls?.target }
        : { present: false, value: degraded.recallsDegraded ? "Could not load" : "None on record" },
      complaints: a.total
        ? { present: true, value: plural(a.total, "complaint"), target: byKey.complaints?.target }
        : { present: false, value: degraded.complaintsDegraded ? "Could not load" : "None on record" },
      fuel: epa
        ? { present: true, value: `EPA · ${plural(epa, "version")}`, target: "#specs" }
        : lab
          ? { present: true, value: "EPA lab estimate", target: "#specs" }
          : { present: false, value: this.allElectric() ? "Electric: no mpg figure" : "No EPA record" },
    };
    const labels = { crash: "Crash tests", specs: "Specs", recalls: "Recalls", complaints: "Complaints", fuel: "Fuel economy" };
    this.$("brief-coverage").replaceChildren(
      ...COVERAGE_ORDER.map((key) => {
        const c = cards[key];
        const body = [
          h("span", { class: "mp-cov-head" }, icon(c.present ? "check" : "dash"), h("span", { class: "mp-cov-name" }, labels[key])),
          h("span", { class: "mp-cov-value" }, c.value),
          h("span", { class: "lp-visually-hidden" }, c.present ? " (on record)" : " (not on record)"),
        ];
        return h("li", { class: `mp-cov${c.present ? " is-present" : " is-missing"}` }, c.present && c.target ? h("a", { href: c.target }, body) : h("div", {}, body));
      })
    );
  }

  // -------------------------------------------------------------------------
  // Buyer checklist (dialog)
  // -------------------------------------------------------------------------

  get checkedKey() {
    return `${this.make}|${VehicleResearch.modelKey(this.entry.model)}|${this.year}`;
  }

  checkedSet() {
    return new Set(readJson(CHECKED_KEY)[this.checkedKey] || []);
  }

  renderChecklist() {
    const rows = this.checklist;
    this.$("check-title").textContent = `Before you buy a ${this.yearTitle}`;
    this.$("check-copy").disabled = !rows.length;
    if (!rows.length) {
      this.$("check-list").replaceChildren(h("p", { class: "lp-empty" }, "The public records give no model-specific checks for this year. A general inspection and a VIN recall check still apply."));
      return;
    }
    const checked = this.checkedSet();
    const groups = [];
    for (const role of ["safety", "costly", "ask"]) {
      const items = rows.filter((r) => r.role === role);
      if (!items.length) continue;
      groups.push(
        h(
          "div",
          { class: "mp-check-group", "data-role": role === "ask" ? "info" : role },
          h("h3", { class: "mp-group-head" }, h("span", { class: "mp-role-tag" }, ROLE_LABEL[role]), h("span", { class: "mp-group-count" }, String(items.length))),
          h("ul", {}, items.map((r) => this.checkRow(r, checked.has(r.id))))
        )
      );
    }
    this.$("check-list").replaceChildren(...groups);
  }

  checkRow(r, isChecked) {
    const whyId = `why-${r.id.replace(/[^a-z0-9-]/gi, "_")}`;
    const box = h("input", { type: "checkbox", checked: isChecked, "aria-label": `Done: ${r.action}` });
    const toggle = h("button", { type: "button", class: "mp-why-btn", "aria-expanded": "false", "aria-controls": whyId }, "Why");
    const why = h("div", { class: "mp-why", id: whyId, hidden: true }, h("p", {}, r.why), h("a", { href: r.source.href, class: "mp-evidence-link" }, `${r.source.label} →`));
    const row = h(
      "li",
      { class: `mp-crow${isChecked ? " is-done" : ""}` },
      h("label", { class: "mp-crow-main" }, box, h("span", { class: "mp-crow-action" }, r.action)),
      h("span", { class: "mp-crow-tools" }, r.link ? h("a", { href: r.link.href, target: "_blank", rel: "noopener", class: "mp-crow-link" }, r.link.label, icon("external")) : null, toggle),
      why
    );
    box.addEventListener("change", () => {
      const all = readJson(CHECKED_KEY);
      const set = new Set(all[this.checkedKey] || []);
      if (box.checked) set.add(r.id);
      else set.delete(r.id);
      all[this.checkedKey] = [...set];
      writeJson(CHECKED_KEY, all);
      row.classList.toggle("is-done", box.checked);
    });
    toggle.addEventListener("click", () => {
      const open = toggle.getAttribute("aria-expanded") !== "true";
      toggle.setAttribute("aria-expanded", String(open));
      why.hidden = !open;
    });
    return row;
  }

  async copyChecklist() {
    const text = RB.checklistText(this.yearTitle, this.checklist, this.checkedSet(), window.location.href.split("#")[0]);
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      const area = h("textarea", { class: "lp-visually-hidden" }, text);
      document.body.append(area);
      area.select();
      try {
        ok = document.execCommand("copy");
      } catch {
        ok = false;
      }
      area.remove();
    }
    const btn = this.$("check-copy");
    this.$("check-feedback").textContent = ok ? `Copied ${this.checklist.length} checks.` : "Could not copy. Select the list and copy it by hand.";
    btn.textContent = ok ? "Copied ✓" : "Copy checklist";
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => {
      this.$("check-feedback").textContent = "";
      btn.textContent = "Copy checklist";
    }, 2600);
  }

  // -------------------------------------------------------------------------
  // Complaints by year
  // -------------------------------------------------------------------------

  get countsPrefix() {
    return `${this.make}|${VehicleResearch.modelKey(this.entry.model)}|`;
  }

  loadCachedCounts() {
    const all = readJson(COUNTS_KEY);
    for (const [key, value] of Object.entries(all)) {
      if (!key.startsWith(this.countsPrefix) || Date.now() - (value.at || 0) > COUNTS_TTL_MS) continue;
      this.counts[Number(key.slice(this.countsPrefix.length))] = value;
    }
  }

  saveCount(year, value) {
    const all = readJson(COUNTS_KEY);
    all[`${this.countsPrefix}${year}`] = { ...value, at: Date.now() };
    // Keep the store small: the 400 newest entries.
    const keys = Object.keys(all).sort((x, y) => (all[y].at || 0) - (all[x].at || 0));
    for (const k of keys.slice(400)) delete all[k];
    writeJson(COUNTS_KEY, all);
  }

  /** Complaint counts for the model's other years, nearest years first, 3 at a time. */
  async loadYearCounts(token) {
    const todo = this.entry.years.filter((y) => !this.counts[y]).sort((x, y) => Math.abs(x - this.year) - Math.abs(y - this.year) || y - x);
    if (!todo.length || this.entry.years.length < 2) return;
    let pending = null;
    const refresh = () => {
      if (pending) return;
      pending = setTimeout(() => {
        pending = null;
        if (token !== this.token) return;
        this.renderYears();
        this.renderCompare();
      }, 250);
    };
    await VehicleResearch.mapLimit(todo, 3, async (y) => {
      if (token !== this.token) return;
      const c = await VehicleResearch.complaintCounts(this.make, this.entry.model, y);
      if (!c.ok) return;
      const value = { total: c.total, systems: c.systems, crashes: c.crashes, fires: c.fires, injuries: c.injuries, deaths: c.deaths };
      this.counts[y] = value;
      this.saveCount(y, value);
      refresh();
    });
    if (token !== this.token) return;
    clearTimeout(pending);
    this.renderYears();
    this.renderCompare();
    if (!this.agentBrief) this.renderBrief(); // the year rank can now be a finding
  }

  async loadRelated(token) {
    const ids = [...new Set(this.analysis.recalls.map((r) => r.id))].slice(0, 6);
    if (!ids.length) {
      this.related = [];
      this.renderCompare();
      return;
    }
    const campaigns = [];
    await VehicleResearch.mapLimit(ids, 3, async (id) => {
      const res = await VehicleResearch.recallCampaignVehicles(id);
      const r = this.analysis.recalls.find((x) => x.id === id);
      if (res.ok) campaigns.push({ id, system: r?.system || "", vehicles: res.vehicles });
    });
    if (token !== this.token) return;
    this.related = RB.relatedModels(campaigns, { make: this.make, model: this.entry.model, year: this.year });
    this.renderCompare();
  }

  renderCompare() {
    this.updateCompareButtons();
    const box = this.$("compare-years");
    const old = box.querySelector(".mp-chart-scroll");
    const kept = old && old.dataset.year === String(this.year) ? old.scrollLeft : null;
    box.replaceChildren(...this.yearChart().filter(Boolean));
    // On a narrow screen the chart scrolls: keep the chosen year in view.
    const scroller = box.querySelector(".mp-chart-scroll");
    if (scroller && scroller.scrollWidth > scroller.clientWidth) {
      const years = [...this.entry.years].sort((a, b) => a - b);
      const at = (years.indexOf(this.year) + 0.5) / years.length;
      scroller.scrollLeft = kept ?? Math.max(0, at * scroller.scrollWidth - scroller.clientWidth / 2);
    }
    if (scroller) scroller.dataset.year = String(this.year);
    const related = this.related || [];
    const rel = this.$("compare-related");
    rel.hidden = !related.length;
    if (!related.length) return;
    rel.replaceChildren(
      h("h3", { class: "mp-block-title" }, "Related models"),
      h("p", { class: "lp-lead" }, "Named together with this model in the same recalls, so they likely share parts or a platform."),
      h(
        "ul",
        { class: "lp-card mp-related" },
        related.map((m) => {
          const year = m.years.includes(this.year) ? this.year : m.years.at(-1);
          return h(
            "li",
            {},
            h("a", { href: modelPageUrl(m.make, m.model, year), class: "mp-related-name" }, `${App.page.displayMake(m.make)} ${catalogName(m.make, m.model)}`),
            h("span", { class: "mp-related-years mp-num" }, yearRanges(m.years)),
            h(
              "span",
              { class: "mp-related-why" },
              `Shares ${m.campaigns.length === 1 ? "1 recall" : `${m.campaigns.length} recalls`} (${m.systems.map((s) => RB.systemLabel(s).toLowerCase()).join(", ")}): `,
              ...m.campaigns.flatMap((id, i) => [i ? ", " : "", h("a", { href: RB.evidenceHash({ tab: "recalls", id }), class: "mp-id" }, id)])
            )
          );
        })
      )
    );
  }

  /**
   * Stacked bars: complaints per model year, split into the model's 3 biggest systems + other.
   * Series colors follow rank (s1–s3), "other" is s0; the legend uses the same classes.
   */
  yearChart() {
    const years = [...this.entry.years].sort((a, b) => a - b);
    const loaded = years.filter((y) => this.counts[y]);
    const totals = {};
    for (const y of loaded) for (const [s, c] of Object.entries(this.counts[y].systems || {})) if (s !== "UNKNOWN OR OTHER") totals[s] = (totals[s] || 0) + c;
    const series = Object.entries(totals)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([s], i) => ({ system: s, label: RB.systemLabel(s), cls: `mp-s${i + 1}` }));
    const other = { system: "OTHER", label: "Other systems", cls: "mp-s0" };
    const max = Math.max(1, ...loaded.map((y) => this.counts[y].total));
    const step = 26;
    const padL = 48;
    const W = Math.max(720, padL + years.length * step + 8);
    const H = 240;
    const padB = 30;
    const top0 = 14;
    const slot = (W - padL - 8) / years.length;
    const barW = Math.max(10, Math.min(30, slot * 0.62));
    const scale = (H - padB - top0) / max;
    const g = svg("svg", { viewBox: `0 0 ${W} ${H}`, style: `min-width:${W}px`, class: "mp-chart", role: "img", "aria-label": `Owner complaints per model year for the ${this.title}` });
    for (const t of [0, Math.round(max / 2), max]) {
      const y = H - padB - t * scale;
      g.append(svg("line", { x1: padL, x2: W, y1: y, y2: y, class: "mp-grid" }), svg("text", { x: padL - 8, y: y + 4, class: "mp-axis", "text-anchor": "end" }, RB.n(t)));
    }
    years.forEach((year, i) => {
      const x = padL + i * slot + (slot - barW) / 2;
      const c = this.counts[year];
      const isCurrent = year === this.year;
      const link = svg("a", { href: modelPageUrl(this.make, this.entry.model, year), class: `mp-bar${isCurrent ? " is-current" : ""}`, "aria-label": c ? `${year}: ${RB.n(c.total)} complaints` : `${year}: loading` });
      link.addEventListener("click", (e) => {
        e.preventDefault();
        void this.chooseYear(year);
      });
      if (!c) {
        link.append(svg("rect", { x, y: H - padB - 2, width: barW, height: 2, class: "mp-seg-pending" }));
      } else {
        let yTop = H - padB;
        const parts = series.map((s) => ({ ...s, count: c.systems?.[s.system] || 0 }));
        const counted = parts.reduce((sum, p) => sum + p.count, 0);
        // A complaint can name several systems, so "other" is what is left of the total.
        parts.push({ ...other, count: Math.max(0, c.total - counted) });
        const hitTop = H - padB - Math.max(c.total * scale, c.total ? 2 : 0);
        link.append(svg("rect", { x: x - 4, y: top0, width: barW + 8, height: H - padB - top0, class: "mp-bar-hit" }));
        for (const p of parts) {
          if (!p.count) continue;
          const hgt = Math.max(0, Math.min(p.count * scale, yTop - hitTop));
          yTop -= hgt;
          link.append(svg("rect", { x, y: yTop, width: barW, height: hgt, class: `mp-seg ${p.cls}` }));
        }
        link.append(svg("title", {}, `${year}: ${RB.n(c.total)} complaints\n${parts.filter((p) => p.count).map((p) => `${p.label}: ${RB.n(p.count)}`).join("\n")}`));
        if (isCurrent && c.total) link.append(svg("rect", { x: x - 3, y: hitTop - 3, width: barW + 6, height: H - padB - hitTop + 3, class: "mp-bar-outline" }));
      }
      const labelEvery = years.length > 24 ? 2 : 1;
      if (isCurrent || (i % labelEvery === 0 && Math.abs(year - this.year) >= labelEvery)) {
        g.append(svg("text", { x: x + barW / 2, y: H - 10, class: `mp-axis${isCurrent ? " is-current" : ""}`, "text-anchor": "middle" }, years.length > 14 ? `'${String(year).slice(2)}` : String(year)));
      }
      g.append(link);
    });
    const legend = h(
      "ul",
      { class: "mp-legend", "aria-label": "Chart legend" },
      [...series, other].map((s) => h("li", {}, h("span", { class: `mp-swatch ${s.cls}`, "aria-hidden": "true" }), s.label))
    );
    const status =
      loaded.length < years.length ? h("p", { class: "lp-note", role: "status" }, `Loading complaint counts: ${loaded.length} of ${years.length} model years…`) : null;
    const empty = loaded.length && !loaded.some((y) => this.counts[y].total) ? h("p", { class: "lp-note" }, "No owner complaints are on record for any loaded model year.") : null;
    return [
      h("div", { class: "mp-chart-head" }, h("h3", {}, "Owner complaints per model year"), series.length ? legend : null),
      h("div", { class: "mp-chart-scroll", tabindex: "0", role: "region", "aria-label": "Complaints per model year chart, scrolls sideways" }, g),
      status,
      empty,
    ];
  }

  updateCompareButtons() {
    if (!this.entry) return false;
    const key = VehicleResearch.modelKey(this.entry.model);
    const inList = App.page.compareItems.some((i) => i.make === this.make && VehicleResearch.modelKey(i.model) === key && i.year === this.year);
    const btn = this.$("compare-add");
    btn.textContent = inList ? `${this.year} is in your compare list ✓` : `Add ${this.year} to compare`;
    btn.setAttribute("aria-pressed", String(inList));
    return inList;
  }

  toggleCompare() {
    const inList = this.updateCompareButtons();
    const res = App.page.manageCompare({ action: inList ? "remove" : "add", make: this.make, model: this.entry.model, year: this.year });
    const fb = this.$("compare-feedback");
    if (!res.ok) fb.textContent = res.reason;
    else {
      fb.replaceChildren(document.createTextNode(inList ? "Removed from the compare list. " : `Added (${res.compareItems.length} of 4). `), h("a", { href: "./index.html#compare" }, "Open compare"));
    }
    this.updateCompareButtons();
  }

  // Known issues by system --------------------------------------------------

  renderIssues() {
    const systems = this.analysis.systems.filter((s) => s.complaints || s.recalls.length);
    const sec = this.$("issues");
    sec.hidden = !systems.length;
    if (!systems.length) return;
    const shown = this.issuesAll ? systems : systems.slice(0, ISSUES_SHOWN);
    this.$("issues-grid").replaceChildren(...shown.map((s, i) => this.issueCard(s, i === 0)));
    const more = this.$("issues-more");
    const rest = systems.length - ISSUES_SHOWN;
    more.hidden = rest <= 0;
    more.textContent = this.issuesAll ? "Show fewer systems" : `Show ${rest} more system${rest === 1 ? "" : "s"}`;
  }

  issueCard(s, openFirst) {
    const a = this.analysis;
    const id = `issue-${s.system.replace(/[^a-z0-9]/gi, "-").toLowerCase()}`;
    const head = h(
      "button",
      { type: "button", class: "mp-issue-toggle", "aria-expanded": String(openFirst), "aria-controls": `${id}-body` },
      h("span", { class: "mp-issue-name" }, s.label),
      h("span", { class: "mp-chevron", "aria-hidden": "true" })
    );
    const stats = h(
      "p",
      { class: "mp-issue-stats" },
      s.complaints ? h("a", { href: RB.evidenceHash({ tab: "complaints", system: s.system }) }, num(RB.n(s.complaints)), ` complaint${s.complaints === 1 ? "" : "s"}`) : null,
      s.recalls.length ? h("a", { href: RB.evidenceHash({ tab: "recalls", system: s.system }) }, num(String(s.recalls.length)), ` recall${s.recalls.length === 1 ? "" : "s"}`) : null,
      incidentIcons(s.incidents, RB.evidenceHash({ tab: "complaints", system: s.system, serious: true }))
    );
    const bar = h(
      "div",
      { class: "mp-share", title: `${s.share}% of all complaints` },
      h("span", { style: `width:${s.complaints ? Math.max(1.5, s.share) : 0}%` }),
      h("span", { class: "lp-visually-hidden" }, `${s.share}% of all complaints`)
    );
    const inc = RB.incidentPhrase(s.incidents);
    const summary = [
      s.complaints ? `${s.label} is named in ${RB.n(s.complaints)} of ${RB.n(a.total)} owner complaints (${s.share}%).` : `No owner complaints name the ${s.label.toLowerCase()}.`,
      inc ? `Those complaints report ${inc}.` : "",
      s.recalls.length ? `${s.recalls.length === 1 ? "One recall covers" : `${s.recalls.length} recalls cover`} this system.` : "",
    ]
      .filter(Boolean)
      .join(" ");
    const body = h(
      "div",
      { class: "mp-issue-body", id: `${id}-body`, hidden: !openFirst },
      h("p", { class: "mp-issue-summary" }, summary),
      s.recalls.length
        ? h(
            "ul",
            { class: "mp-issue-recalls" },
            s.recalls.map((r) =>
              h(
                "li",
                {},
                h("a", { href: RB.evidenceHash({ tab: "recalls", id: r.id }), class: "mp-id" }, r.id),
                h("span", { class: "mp-date" }, RB.formatDate(r.date)),
                h("span", { class: "mp-recall-text" }, r.leaf ? `${r.leaf}: ` : "", r.consequence || r.summary)
              )
            )
          )
        : null,
      s.excerpts.length
        ? h(
            "div",
            { class: "mp-excerpts" },
            s.excerpts.map((c) =>
              h(
                "blockquote",
                {},
                h("p", {}, `“${excerpt(c.summary)}”`),
                h(
                  "footer",
                  {},
                  incidentIcons({ crashes: c.crash ? 1 : 0, fires: c.fire ? 1 : 0, injuries: c.injuries, deaths: c.deaths }),
                  h("a", { href: RB.evidenceHash({ tab: "complaints", id: c.id }) }, `Complaint ${c.id} →`),
                  h("span", { class: "mp-date" }, RB.formatDate(c.filed))
                )
              )
            )
          )
        : null
    );
    const card = h("article", { class: "mp-issue", id, "data-role": s.role, "data-open": String(openFirst) }, h("h4", {}, head), stats, bar, body);
    head.addEventListener("click", () => {
      const open = head.getAttribute("aria-expanded") !== "true";
      // Mobile: an accordion, one card open at a time.
      if (open && window.matchMedia?.("(max-width: 760px)").matches) {
        for (const other of this.$("issues-grid").querySelectorAll(".mp-issue[data-open='true']")) {
          if (other === card) continue;
          other.dataset.open = "false";
          other.querySelector(".mp-issue-toggle").setAttribute("aria-expanded", "false");
          other.querySelector(".mp-issue-body").hidden = true;
        }
      }
      head.setAttribute("aria-expanded", String(open));
      card.dataset.open = String(open);
      body.hidden = !open;
    });
    return card;
  }

  // Evidence: every record ---------------------------------------------------

  renderEvidence() {
    const a = this.analysis;
    this.$("evidence").hidden = !a.recordCount;
    this.$("tab-complaints").textContent = `Complaints (${RB.n(a.total)})`;
    this.$("tab-recalls").textContent = `Recalls (${RB.n(a.recalls.length)})`;
    this.$("tab-complaints").disabled = !a.total;
    this.$("tab-recalls").disabled = !a.recalls.length;
    this.renderEvidenceFilters();
    this.renderEvidenceList();
    this.renderMethod();
  }

  renderEvidenceFilters() {
    const a = this.analysis;
    const isComplaints = this.ev.tab === "complaints";
    for (const [id, on] of [["tab-complaints", isComplaints], ["tab-recalls", !isComplaints]]) {
      this.$(id).setAttribute("aria-selected", String(on));
      this.$(id).tabIndex = on ? 0 : -1;
    }
    const systems = a.systems.filter((s) => (isComplaints ? s.complaints : s.recalls.length));
    const sel = this.$("ev-system");
    sel.replaceChildren(new Option("All systems", ""), ...systems.map((s) => new Option(`${s.label} (${isComplaints ? s.complaints : s.recalls.length})`, s.system)));
    sel.value = systems.some((s) => s.system === this.ev.system) ? this.ev.system : "";
    const years = [...new Set(a.complaints.map((c) => c.filed?.getUTCFullYear()).filter(Boolean))].sort((x, y) => y - x);
    const ysel = this.$("ev-year");
    ysel.replaceChildren(new Option("Any year", ""), ...years.map((y) => new Option(String(y), String(y))));
    ysel.value = years.map(String).includes(String(this.ev.year)) ? String(this.ev.year) : "";
    this.$("ev-year-wrap").hidden = !isComplaints || years.length < 2;
    this.$("ev-serious-wrap").hidden = !isComplaints || !a.serious;
    this.$("ev-serious").checked = isComplaints && this.ev.serious;
  }

  filteredRecords() {
    const a = this.analysis;
    const { tab, system, serious, year } = this.ev;
    if (tab === "recalls") return a.recalls.filter((r) => !system || r.system === system);
    return a.complaints.filter((c) => (!system || c.systems.includes(system)) && (!serious || c.serious) && (!year || String(c.filed?.getUTCFullYear()) === String(year)));
  }

  renderEvidenceList() {
    const rows = this.filteredRecords();
    if (this.ev.id) {
      const at = rows.findIndex((r) => r.id === this.ev.id);
      if (at >= this.ev.shown) this.ev.shown = at + 1;
    }
    const shown = rows.slice(0, this.ev.shown);
    const list = this.$("evidence-list");
    list.replaceChildren(...shown.map((r) => (this.ev.tab === "recalls" ? this.recallRow(r) : this.complaintRow(r))));
    if (!rows.length) list.append(h("li", { class: "mp-rec-empty" }, "No records match these filters."));
    const total = this.ev.tab === "recalls" ? this.analysis.recalls.length : this.analysis.total;
    this.$("ev-count").textContent = `Showing ${RB.n(shown.length)} of ${RB.n(rows.length)}${rows.length !== total ? ` (${RB.n(total)} in all)` : ""}`;
    const more = this.$("ev-more");
    more.hidden = shown.length >= rows.length;
    more.textContent = `Show ${RB.n(Math.min(RECORDS_MORE, rows.length - shown.length))} more`;
  }

  /** Full text stays in the page; long records are collapsed, never cut. */
  recordText(paragraphs, open) {
    const body = h("div", { class: `mp-rec-text${open ? " is-open" : ""}` }, paragraphs.filter((p) => p[1]).map(([label, text]) => h("p", {}, label ? h("strong", {}, `${label}: `) : null, text)));
    const long = paragraphs.reduce((sum, p) => sum + String(p[1] || "").length, 0) > 320;
    if (!long) {
      body.classList.add("is-open");
      return [body];
    }
    const btn = h("button", { type: "button", class: "mp-rec-more", "aria-expanded": String(open) }, open ? "Collapse" : "Show full text");
    btn.addEventListener("click", () => {
      const now = !body.classList.contains("is-open");
      body.classList.toggle("is-open", now);
      btn.setAttribute("aria-expanded", String(now));
      btn.textContent = now ? "Collapse" : "Show full text";
    });
    return [body, btn];
  }

  complaintRow(c) {
    const open = c.id === this.ev.id;
    return h(
      "li",
      { class: `mp-rec${open ? " is-target" : ""}`, id: `rec-${c.id}` },
      h(
        "div",
        { class: "mp-rec-head" },
        h("span", { class: "mp-id" }, c.id),
        h("span", { class: "mp-date" }, RB.formatDate(c.filed)),
        h("span", { class: "mp-rec-sys" }, c.systems.map((s) => RB.systemLabel(s)).join(" · ")),
        incidentIcons({ crashes: c.crash ? 1 : 0, fires: c.fire ? 1 : 0, injuries: c.injuries, deaths: c.deaths })
      ),
      ...this.recordText([["", c.summary]], open)
    );
  }

  recallRow(r) {
    const open = r.id === this.ev.id;
    return h(
      "li",
      { class: `mp-rec${open ? " is-target" : ""}`, id: `rec-${r.id}`, "data-role": "safety" },
      h(
        "div",
        { class: "mp-rec-head" },
        h("span", { class: "mp-id" }, r.id),
        h("span", { class: "mp-date" }, RB.formatDate(r.date)),
        h("span", { class: "mp-rec-sys" }, `${RB.systemLabel(r.system)}${r.leaf ? ` · ${r.leaf}` : ""}`),
        r.parkIt ? h("span", { class: "mp-flag" }, "Do not drive") : null,
        r.parkOutside ? h("span", { class: "mp-flag" }, "Park outside") : null,
        h("a", { class: "mp-rec-src", href: `${RB.NHTSA_RECALL_LOOKUP}?nhtsaId=${encodeURIComponent(r.id)}`, target: "_blank", rel: "noopener" }, "NHTSA ", icon("external"))
      ),
      ...this.recordText(
        [
          ["Summary", r.summary],
          ["Consequence", r.consequence],
          ["Remedy", r.remedy],
        ],
        open
      )
    );
  }

  renderMethod() {
    const sources = this.report?.provenance?.sources || [];
    this.$("evidence-method").replaceChildren(
      h("h4", {}, "Method and sources"),
      h(
        "p",
        {},
        "Recalls and owner complaints come from NHTSA and cover every vehicle of this model year, not one car. Complaints are owner reports that NHTSA has not verified. " +
          "A complaint can name several systems, so system counts can add up to more than the total. Systems are ranked with serious incidents (deaths, fires, injuries, crashes) first, then by volume. " +
          "Counts aren't adjusted for how many cars were sold. The data summary is written by fixed rules from these counts, not by an AI."
      ),
      sources.length ? h("ul", { class: "mp-sources" }, sources.map((u) => h("li", {}, h("a", { href: u, target: "_blank", rel: "noopener" }, u.replace(/^https:\/\//, ""))))) : null
    );
  }

  setEvidence(change = {}) {
    Object.assign(this.ev, change);
    if (!("shown" in change)) this.ev.shown = RECORDS_PAGE;
    this.renderEvidenceFilters();
    this.renderEvidenceList();
  }

  /** "#ev=complaints&system=POWER+TRAIN&serious=1&id=123" → filtered, scrolled, highlighted. */
  applyHash(scroll) {
    const f = RB.parseEvidenceHash(window.location.hash);
    if (!f || !this.analysis) return;
    this.closeChecklist();
    this.setEvidence({ tab: f.tab, system: f.system, serious: f.serious, year: "", id: f.id });
    const target = (f.id && this.$(`rec-${f.id}`)) || this.$("evidence");
    target.classList.remove("mp-flash");
    void target.offsetWidth;
    target.classList.add("mp-flash");
    if (scroll || f.id || f.system || f.serious) {
      const smooth = !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      target.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: f.id ? "center" : "start" });
    }
  }

  lookupVin() {
    const vin = this.$("vin-input").value.trim().toUpperCase();
    const fb = this.$("vin-feedback");
    if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) {
      fb.textContent = "A VIN has 17 letters and digits, without I, O or Q.";
      return;
    }
    fb.textContent = "";
    window.open(`${RB.NHTSA_RECALL_LOOKUP}?vin=${encodeURIComponent(vin)}`, "_blank", "noopener");
  }

  // -------------------------------------------------------------------------
  // Safety
  // -------------------------------------------------------------------------

  renderSafety() {
    const body = this.$("safety-body");
    const r = this.report;
    if (!r) return;
    const variants = r.safetyRatings?.variants || [];
    const equipment = r.specs?.safetyEquipment || {};
    const blocks = [];
    if (!variants.length) {
      blocks.push(h("div", { class: "lp-card lp-empty" }, `NHTSA has not crash-tested the ${this.yearTitle}. That does not mean it is unsafe: not every model and year is tested.`));
    } else {
      blocks.push(
        h("p", { class: "lp-lead" }, `NHTSA 5-Star ratings${variants.length > 1 ? ` of the ${variants.length} versions it tested` : ""}. Each version is scored on its own.`),
        h(
          "div",
          { class: "mp-variants" },
          variants.map((v) => {
            const drive = driveOf(v.description);
            const scores = [
              ["Overall", v.overallRating],
              ["Frontal", v.frontCrashRating],
              ["Side", v.sideCrashRating],
              ["Rollover", v.rolloverRating],
            ];
            return h(
              "article",
              { class: "lp-card mp-variant" },
              h(
                "div",
                { class: "mp-variant-id" },
                h("h3", {}, v.description || missing("Version name not stated")),
                h("ul", { class: "lp-chips" }, h("li", { class: "lp-chip" }, fuelOf(v.description)), h("li", { class: drive ? "lp-chip" : "lp-chip is-missing" }, drive || "Drive not stated"))
              ),
              h(
                "dl",
                { class: "mp-scores" },
                scores.map(([label, value]) => {
                  const s = stars(value);
                  return h(
                    "div",
                    { class: "mp-score" },
                    h("dt", {}, label),
                    h("dd", {}, s ? [num(`${Number(value)} / 5`), s] : missing("Not rated"))
                  );
                })
              )
            );
          })
        )
      );
    }
    const first = variants[0] || {};
    const gear = [
      ["Electronic stability control", first.electronicStabilityControl ?? equipment.electronicStabilityControl],
      ["Forward collision warning", first.forwardCollisionWarning ?? equipment.forwardCollisionWarning],
      ["Lane departure warning", first.laneDepartureWarning ?? equipment.laneDepartureWarning],
    ];
    const risks = variants.map((v) => v.rolloverRisk).filter((x) => Number.isFinite(x) && x > 0).map((x) => Math.round(x * 1000) / 10);
    if (!risks.length && Number.isFinite(equipment.rolloverRiskPercent)) risks.push(equipment.rolloverRiskPercent);
    const lo = Math.min(...risks);
    const hi = Math.max(...risks);
    blocks.push(
      h(
        "div",
        { class: "lp-card lp-equipment" },
        h(
          "div",
          {},
          h("p", { class: "lp-card-label" }, "Safety equipment"),
          h(
            "ul",
            { class: "lp-chips" },
            gear.map(([label, value]) => {
              // NHTSA writes "No" when the feature is not offered; a blank value is not reported.
              const known = has(value);
              const text = !known ? "not reported" : /^no$/i.test(value) ? "not offered" : value;
              const tone = !known ? "is-missing" : /standard/i.test(value) ? "is-ok" : /optional/i.test(value) ? "is-warn" : "";
              return h("li", { class: `lp-chip ${tone}` }, `${label}: ${text}`);
            })
          )
        ),
        h(
          "div",
          {},
          h("p", { class: "lp-card-label" }, "Rollover risk"),
          risks.length ? h("p", { class: "lp-big mp-big-num" }, lo === hi ? `${lo}%` : `${lo}–${hi}%`) : h("p", { class: "lp-big is-missing" }, "Not reported"),
          risks.length ? h("p", { class: "lp-card-text" }, "NHTSA's estimated chance of a rollover in a single-vehicle crash.") : null
        )
      )
    );
    body.replaceChildren(...blocks);
  }

  // -------------------------------------------------------------------------
  // Specs
  // -------------------------------------------------------------------------

  renderSpecs() {
    const body = this.$("specs-body");
    const r = this.report;
    if (!r) return;
    const specs = r.specs;
    const powertrains = specs?.powertrains || [];
    const dimensions = specs?.dimensions || [];
    const fuel = r.fuelEconomy?.variants || [];
    const engines = this.engines();
    const cm = (v) => (v ? `${INT.format(v)} cm · ${(v / 2.54).toFixed(1)} in` : null);
    const kg = (v) => (v ? `${INT.format(v)} kg · ${INT.format(Math.round(v * 2.20462))} lb` : null);
    const hp = (v) => {
      if (!v) return null;
      const kw = String(v)
        .split("–")
        .map((n) => Math.round(Number(n) * 0.7457))
        .join("–");
      return `${v} hp · ${kw} kW`;
    };
    const table = (caption, columns, rows) =>
      h(
        "div",
        { class: "lp-card lp-card-flush lp-table-card" },
        h("div", { class: "lp-table-head" }, h("h3", {}, caption)),
        h(
          "div",
          { class: "lp-table-wrap", tabindex: "0", role: "region", "aria-label": caption },
          h(
            "table",
            { class: "lp-table" },
            h("thead", {}, h("tr", {}, columns.map(([label]) => h("th", { scope: "col" }, label)))),
            h(
              "tbody",
              {},
              rows.map((row) =>
                h(
                  "tr",
                  {},
                  columns.map(([, value, numeric], j) => {
                    const v = value(row);
                    const cell = has(v) ? v : missing("—");
                    return j === 0 ? h("th", { scope: "row" }, cell) : h("td", { class: numeric && has(v) ? "lp-num" : null }, cell);
                  })
                )
              )
            )
          )
        )
      );
    const blocks = [];
    if (powertrains.length) {
      const any = (field) => powertrains.some((p) => has(p[field]));
      blocks.push(
        table(
          "Powertrain",
          [
            ["Engine / motor", (p) => p.engine],
            ...(any("horsepower") ? [["Horsepower", (p) => hp(p.horsepower), true]] : []),
            ["Transmission", (p) => p.transmission],
            ["Drive", (p) => p.drive],
            ...(any("powertrain") ? [["Type", (p) => p.powertrain]] : []),
            ...(any("electricRangeMiles") ? [["Electric range", (p) => (p.electricRangeMiles ? `${p.electricRangeMiles} mi · ${Math.round(p.electricRangeMiles * 1.609)} km` : null), true]] : []),
          ],
          powertrains
        )
      );
    } else blocks.push(h("div", { class: "lp-card lp-empty" }, "EPA has no powertrain record for this model year."));
    if (dimensions.length) {
      blocks.push(
        table(
          "Dimensions and weight",
          [
            ["Version", (d) => d.description],
            ["Length", (d) => cm(d.lengthCm), true],
            ["Width", (d) => cm(d.widthCm), true],
            ["Height", (d) => cm(d.heightCm), true],
            ["Wheelbase", (d) => cm(d.wheelbaseCm), true],
            ["Curb weight", (d) => kg(d.curbWeightKg), true],
          ],
          dimensions
        )
      );
    } else blocks.push(h("div", { class: "lp-card lp-empty" }, "Transport Canada has no dimensions or weight for this model year."));
    if (fuel.length) {
      blocks.push(
        table(
          "Fuel economy (EPA)",
          [
            ["EPA model", (v) => v.epaModel],
            ["Engine / transmission", (v) => v.option],
            ["Drive", (v) => v.drive],
            ["Combined MPG", (v) => v.combinedMpg, true],
            ["City / Hwy", (v) => (v.cityMpg ? `${v.cityMpg} / ${v.highwayMpg}` : null), true],
          ],
          fuel
        )
      );
    } else if (engines.some((e) => e.mpg)) {
      blocks.push(
        table(
          "Fuel economy (EPA lab estimate)",
          [
            ["Engine", (e) => e.label],
            ["Transmission", (e) => e.transmission],
            ["City / Hwy", (e) => (e.mpg ? `${e.mpg.city} / ${e.mpg.highway} mpg` : null), true],
            ["Combined", (e) => (e.mpg ? `${e.mpg.combined} mpg` : null), true],
            ["L/100 km", (e) => (e.mpg ? `${e.mpg.litersPer100km.toFixed(1)}${e.fuel === "Plug-in hybrid" ? " on gasoline" : ""}` : null), true],
          ],
          engines
        )
      );
    }
    const notes = [...(specs?.notes || [])];
    if (!fuel.length && engines.some((e) => e.mpg)) notes.push("Fuel economy here is an estimate from EPA's lab tests (Test Car List) through EPA's label formulas, usually within 1–2 mpg of the window sticker.");
    if (!notes.some((n) => /cargo|seating|torque/i.test(n))) notes.push("Torque, seating and cargo volume are not published in these public datasets.");
    body.replaceChildren(h("div", { class: "lp-stack" }, blocks), h("div", { class: "lp-notes" }, h("p", { class: "lp-card-label" }, "Notes on the data"), notes.map((n) => h("p", { class: "lp-note" }, n))));
  }

  // -------------------------------------------------------------------------
  // About the model
  // -------------------------------------------------------------------------

  renderProfile() {
    if (!this.entry) return;
    const extract = this.summary?.extract || "";
    const loading = this.photoState === "loading";
    this.$("profile-title").textContent = `About the ${this.title}`;
    const target = generationForYear(this.generations, this.year);
    this.$("profile-text").replaceChildren(
      extract
        ? h("p", {}, extract.length > 620 ? `${extract.slice(0, 620).replace(/\s+\S*$/, "")}…` : extract)
        : h("p", { class: "lp-empty" }, loading ? "Loading the description from Wikipedia…" : "Wikipedia has no description of this model that we could load."),
      target ? h("p", { class: "lp-note" }, `By Wikipedia's generation dates, the ${this.year} model year most likely belongs to the ${target.label} (from ${target.start}).`) : null
    );

    const lead = this.infobox?.lead || {};
    const gen = this.infobox?.generation || {};
    const production = (lead.production || gen.production || [])[0] || "";
    const start = production.match(/\b(19|20)\d{2}\b/)?.[0];
    const productionText = start ? (/present/i.test(production) ? `In production since ${start}` : `Produced ${production.replace(/\s*\([^)]*\)/g, "")}`) : null;
    const assembly = gen.assembly || lead.assembly || [];
    const countries = [...new Set(assembly.map((a) => (a.includes(":") ? a.split(":")[0] : a.replace(/\s*\([^)]*\)/g, "").split(",").at(-1)).trim()).filter(Boolean))];
    const factoryText = countries.length ? `Built in ${countries.slice(0, 4).join(", ")}${countries.length > 4 ? ` +${countries.length - 4} more` : ""}` : null;
    const bodyStyles = lead.body_style || gen.body_style || [];
    const types = (this.entry.types || []).map((t) => VehicleResearch.BODY_TYPES[t]).filter(Boolean);
    const bodyText = bodyStyles.length ? `Body: ${bodyStyles.slice(0, 3).join(", ")}${bodyStyles.length > 3 ? ` +${bodyStyles.length - 3} more` : ""}` : types.length ? `Body: ${types.join(", ")}` : null;
    const generationCount = new Set([...this.generations.values()].map((g) => g.number)).size;
    const generationText = generationCount ? `${plural(generationCount, "generation")}${target ? ` · ${this.year} is the ${target.label}` : ""}` : null;
    const notYet = loading ? "Loading…" : null;
    const facts = [
      [productionText, notYet || "Production start not listed"],
      [factoryText, notYet || "Factory not listed"],
      [bodyText, notYet || "Body styles not listed"],
      [generationText, notYet || "Generations not listed"],
    ];
    this.$("profile-facts").replaceChildren(...facts.map(([text, fallback]) => h("li", { class: text ? "lp-chip" : "lp-chip is-missing" }, text || fallback)));
    const link = this.$("profile-link");
    const url = this.summary?.url || (this.article ? `https://en.wikipedia.org/wiki/${encodeURIComponent(this.article.replace(/ /g, "_"))}` : null);
    link.replaceChildren(url ? h("a", { href: url, target: "_blank", rel: "noopener" }, "Read more on Wikipedia", icon("external")) : loading ? "" : missing("No Wikipedia article found for this model."));
  }
}

if (typeof window !== "undefined" && document.getElementById("model-hero")) {
  void new ModelPage().init();
}
