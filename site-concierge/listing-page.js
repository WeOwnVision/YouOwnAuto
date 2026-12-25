/**
 * Listing page (listing.html?id=D465-2020): one sample used car.
 *
 *   Overview   photos of the model and a summary card (price, key facts, record at a glance)
 *   Details    what the seller states: body, mileage, engine, gearbox, drivetrain, fuel, VIN
 *   Damage     top-down body diagram with repainted and replaced panels
 *   Claim      the seller's drivetrain claim against EPA's drivetrains for the model year
 *   Safety     NHTSA 5-Star crash tests of the closest tested version, equipment, rollover risk
 *   Recalls    NHTSA recall campaigns, owner complaints and the overall concern level
 *   Specs      powertrains (EPA) and dimensions (Transport Canada), this version highlighted
 *   Compare    other sample listings of the model, or at the same price and age
 *
 * Listings are synthetic. Everything about the model year is real public data, loaded the same
 * way the model page loads it. The hidden drivetrain truth of the audit demo is never read here:
 * only what the seller claims. A value that is not on record is said so, never shown as "0" or "No".
 */
import { VehicleResearch } from "./lib/vehicle-research.js";
import { App } from "./script.js";
import { BRANDS } from "./data/brands.js";
import { buyerCars, carById } from "./buyer/demo.js";
import { DAMAGE_PRICE, LEVEL_LABELS, PARTS, PART_LABELS } from "./buyer/damage.js";
import { mpgText } from "./buyer/engines.js";
import { bodyWorkText, diagramSvg } from "./buyer/damage-diagram.js";
import { coverPhoto, fetchArticlePhotos, fetchGenerations, findModelArticle, generationForYear, rankGalleryFiles, yearInName } from "./gallery.js";
import { loadListingData, photoOf, recordOf } from "./listing-card.js";
import { countOf, partial } from "./nhtsa-record.js";
import * as RB from "./research-brief.js";

const MAX_PHOTOS = 12;
const THUMBS = 3;
const SECTIONS = ["overview", "details", "damage", "claim", "safety", "recalls", "specs", "compare"];
const STYLE_LABELS = {
  SUV: "SUV", SEDAN: "Sedan", HATCHBACK: "Hatchback", COUPE: "Coupe", CONVERTIBLE: "Convertible",
  WAGON: "Wagon", PICKUP: "Pickup", MINIVAN: "Minivan", VAN: "Van",
};
const CONCERN = {
  LOW_CONCERN: ["Low concern", "ok"],
  MODERATE_CONCERN: ["Moderate concern", "warn"],
  HIGH_CONCERN: ["High concern", "bad"],
};
const DEALER = "Lakefront Motors (fictional dealer)";
const INT = new Intl.NumberFormat("en-US");
const money = (n) => "$" + INT.format(Math.round(n));
const miles = (n) => INT.format(Math.round(n)) + " mi";
const carTitle = (c) => `${c.claimed.year} ${c.claimed.make} ${c.claimed.model}${c.claimed.trim ? " " + c.claimed.trim : ""}`;
const listingUrl = (c) => "./listing.html?" + new URLSearchParams({ id: c.id });
const plural = (n, one, many = one + "s") => `${INT.format(n)} ${n === 1 ? one : many}`;
const has = (v) => v !== null && v !== undefined && v !== "";
const atLeast = (summary) => (summary.atLeast ? "at least " : "");

/** Tiny DOM builder: h("a", { href, class: "x" }, "text", child). */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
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

/** "AWD", "FWD", "RWD" or "4WD" for each name EPA uses; "AWD+4WD" for its combined class. */
export function driveCodes(text = "") {
  const t = String(text).toLowerCase();
  if (!t) return [];
  const codes = new Set();
  if (/front/.test(t)) codes.add("FWD");
  if (/rear/.test(t)) codes.add("RWD");
  if (/all[- ]wheel|awd/.test(t)) codes.add("AWD");
  if (/4[- ]?wheel|4wd|four/.test(t)) codes.add("4WD");
  return [...codes];
}

/** Drive codes in EPA wording ("Front-Wheel Drive") or in short version names ("SUV FWD", "4X4"). */
function codesIn(text = "") {
  const codes = new Set(driveCodes(text));
  for (const [re, code] of [[/\bFWD\b|\b2WD\b/i, "FWD"], [/\bRWD\b/i, "RWD"], [/\bAWD\b/i, "AWD"], [/\b4WD\b|\b4X4\b/i, "4WD"]]) if (re.test(text)) codes.add(code);
  return codes;
}

/** "phev", "hybrid", "electric" or "gas" for a version name, or for the listing's fuel type. */
function kindOf(text = "") {
  const t = String(text);
  if (/\bphev\b|plug-in|\bprime\b/i.test(t)) return "phev";
  if (/hybrid|\bhev\b/i.test(t)) return "hybrid";
  if (/electric|\bev\b|\bbev\b/i.test(t)) return "electric";
  return "gas";
}

/**
 * The seller's drivetrain claim against what EPA lists for the model year.
 * "Not offered" accuses the seller, so it needs EPA's whole list: its lab test cars are only a selection.
 */
export function claimResult(report, { drivetrain, year, model }) {
  const fuel = report.fuelEconomy;
  // Model names count too ("CR-V AWD"): not every version behind them is read.
  const offered = new Set([...(fuel?.variants || []), ...(report.specs?.powertrains || [])].flatMap((v) => driveCodes(v.drive))
    .concat((fuel?.matchedEpaModels || []).flatMap((name) => driveCodes(name))));
  const names = [...offered].sort().join(", ");
  const complete = Boolean(fuel) && report.provenance?.fuelDegraded === false;
  if (!has(drivetrain)) return { names, tone: "warn", title: "No claim to check", text: "The seller does not state a drivetrain." };
  if (driveFits(offered, drivetrain)) return { names, tone: "ok", title: "Claim is possible", text: `${drivetrain} was offered for the ${year} ${model}.` };
  if (complete && offered.size) return { names, tone: "bad", title: "Not offered", text: `EPA lists only ${names}. Ask the seller for proof before you go further.` };
  return { names, tone: "warn", title: "Cannot compare yet", text: report.provenance?.fuelDegraded
    ? "EPA's list did not load completely, so this claim is neither confirmed nor ruled out. Try again later."
    : offered.size ? `EPA's lab tests show only ${names}, but they do not cover every version. Ask the seller for proof.`
      : year >= new Date().getFullYear() ? "EPA has not published drivetrains for this model year yet." : "No EPA drivetrain record was found for this model year." };
}

/** AWD and 4WD both put power to all four wheels; EPA often files them together. */
const driveFits = (codes, claimed) => codes.has(claimed) || ((claimed === "AWD" || claimed === "4WD") && (codes.has("AWD") || codes.has("4WD")));

function stars(rating) {
  const n = Number(rating);
  if (!(n >= 1 && n <= 5)) return null;
  return h("span", { class: "lp-stars", role: "img", "aria-label": `${n} out of 5 stars` }, "★".repeat(n), h("span", { class: "lp-stars-off" }, "★".repeat(5 - n)));
}

class ListingPage {
  constructor() {
    this.id = new URLSearchParams(window.location.search).get("id") || "";
    this.car = carById.get(this.id) || null;
    this.photos = [];
    this.photoIndex = 0;
    this.generations = new Map();
    this.report = null;
    this.research = "loading"; // loading | ok | error
    this.entry = null;
    this.group = "model";
  }

  $(id) {
    return document.getElementById(id);
  }

  get make() {
    return VehicleResearch.normalizeMake(this.car.claimed.make);
  }

  get brand() {
    return BRANDS.find((b) => b.make === this.make) || null;
  }

  get work() {
    const work = this.car.bodyWork || {};
    const painted = PARTS.filter((p) => work[p] === "painted");
    const replaced = PARTS.filter((p) => work[p] === "replaced");
    return { work, painted, replaced, original: PARTS.length - painted.length - replaced.length };
  }

  async init() {
    this.bind();
    if (!this.car) return this.renderNotFound();
    this.renderSummary();
    this.renderDetails();
    this.renderDamage();
    this.renderCompare();
    this.renderPhotos();
    this.renderResearch();
    void this.loadCounts();
    await this.resolveModel();
    void this.loadGallery();
    await this.loadResearch();
  }

  /** NHTSA counts that ship with the site: on screen at once, while the live records take seconds. */
  async loadCounts() {
    await loadListingData();
    const r = recordOf(this.car);
    if (!r) return;
    this.counts = { date: r.date, recallSummary: { totalRecalls: r.recalls },
      complaintSummary: { totalComplaints: r.complaints, crashes: r.crashes, fires: r.fires } };
    this.renderSummary();
    this.renderRecalls();
  }

  /** The live record, or the shipped counts until it loads and where it finds nothing they have. */
  nhtsaSummaries() {
    const live = this.report, ship = this.counts;
    const pick = (name, key, total) => {
      if (!live) return ship?.[key];
      const count = countOf(live, name, live[key]?.[total], ship?.[key]?.[total]);
      return count.saved ? ship[key] : { ...live[key], [total]: count.value, atLeast: count.atLeast };
    };
    return { recallSummary: pick("Recalls", "recallSummary", "totalRecalls"), complaintSummary: pick("Complaints", "complaintSummary", "totalComplaints") };
  }

  bind() {
    this.$("vin-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const vin = this.$("vin-input").value.trim().toUpperCase();
      if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) {
        this.$("vin-feedback").textContent = "A VIN has 17 letters and digits, without I, O or Q.";
        return;
      }
      this.$("vin-feedback").textContent = "";
      window.open(`${RB.NHTSA_RECALL_LOOKUP}?vin=${encodeURIComponent(vin)}`, "_blank", "noopener");
    });
    const tabs = [...document.querySelectorAll(".lp-tabs [role=tab]")];
    const select = (tab, focus) => {
      this.group = tab.dataset.group;
      for (const t of tabs) {
        const on = t === tab;
        t.setAttribute("aria-selected", String(on));
        t.tabIndex = on ? 0 : -1;
      }
      this.$("compare-panel").setAttribute("aria-labelledby", tab.id);
      if (focus) tab.focus();
      if (this.car) this.renderCompare();
    };
    for (const tab of tabs) {
      tab.addEventListener("click", () => select(tab));
      tab.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        const next = tabs[(tabs.indexOf(tab) + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
        select(next, true);
      });
    }
    if ("IntersectionObserver" in window) {
      const links = [...this.$("lp-subnav").querySelectorAll("a")];
      const observer = new IntersectionObserver((entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          for (const a of links) a.toggleAttribute("aria-current", a.dataset.section === e.target.id);
        }
      }, { rootMargin: "-35% 0px -60% 0px" });
      for (const id of SECTIONS) observer.observe(this.$(id));
    }
  }

  status(text) {
    const el = this.$("lp-status");
    el.textContent = text || "";
    el.hidden = !text;
  }

  renderNotFound() {
    document.title = "Listing not found — YourOwnAuto";
    this.$("sum-eyebrow").textContent = "Sample listing";
    this.$("sum-title").textContent = "Listing not found";
    this.$("sum-place").textContent = this.id ? `There is no sample listing with the id “${this.id}”.` : "No listing id was given.";
    this.$("sum-actions").replaceChildren(h("a", { class: "lp-btn lp-btn-primary", href: "./listings.html" }, "Browse sample listings"));
    this.$("sum-disclaimer").textContent = "Listings are synthetic hackathon data, not real cars for sale.";
    this.$("photo-frame").replaceChildren(h("div", { class: "lp-photo-empty" }, "No listing to show"));
    for (const id of SECTIONS.slice(1)) this.$(id).hidden = true;
    this.$("lp-subnav").closest("nav").hidden = true;
  }

  /** The catalog entry of the model, the same way the model page finds it. */
  async resolveModel() {
    try {
      let catalog = VehicleResearch.catalogCache.get(this.make);
      if (!catalog?.ok) catalog = await App.page.listModels({ make: this.make }, false);
      const hit = catalog?.ok ? VehicleResearch.findModel(catalog, this.car.claimed.model) : null;
      this.entry = hit?.ok ? hit.model : null;
    } catch {
      this.entry = null;
    }
    const modelName = this.entry?.model || this.car.claimed.model;
    this.modelUrl = "./model.html?" + new URLSearchParams({ make: this.make, model: modelName, year: this.car.claimed.year });
  }

  // Overview -------------------------------------------------------------------

  renderSummary() {
    const c = this.car;
    const { painted, replaced } = this.work;
    document.title = `${carTitle(c)} for ${money(c.askingPrice)} — YourOwnAuto`;
    this.$("sum-eyebrow").textContent = `${STYLE_LABELS[c.bodyStyle] || c.bodyStyle || "Car"} · Sample listing`;
    this.$("sum-title").textContent = carTitle(c);
    this.$("sum-place").textContent = `${c.city} · ${DEALER}`;
    this.$("sum-price").textContent = money(c.askingPrice);
    const chips = [
      ["Mileage", miles(c.mileage)],
      ["Drivetrain", has(c.claimed.drivetrain) ? `${c.claimed.drivetrain} (seller says)` : null],
      ["Engine", c.engine?.label],
      ["Transmission", c.engine?.transmission],
    ];
    this.$("sum-chips").replaceChildren(...chips.map(([label, value]) =>
      h("li", { class: value ? "lp-chip" : "lp-chip is-missing", title: label }, h("span", { class: "lp-visually-hidden" }, label + ": "), value || `${label} not listed`)));

    const report = this.report;
    const loading = this.research === "loading";
    const unknown = (what) => missing(loading ? "Loading…" : this.research === "error" ? "Could not load" : what);
    const safety = this.safetyMatch();
    const overall = safety?.overallRating;
    const crash = report && stars(overall)
      ? h("span", { class: "lp-inline" }, stars(overall), ` ${overall} / 5 overall`)
      : report ? missing(partial(report, "Crash tests") ? "Could not load" : safety ? "Not rated by NHTSA" : "Not crash-tested by NHTSA") : unknown("");
    const { recallSummary, complaintSummary } = this.nhtsaSummaries();
    const recalls = recallSummary && has(recallSummary.totalRecalls)
      ? atLeast(recallSummary) + plural(recallSummary.totalRecalls, "campaign")
      : report ? missing(partial(report, "Recalls") ? "Could not load" : "Not on record") : unknown("");
    const complaints = complaintSummary && has(complaintSummary.totalComplaints)
      ? atLeast(complaintSummary) + plural(complaintSummary.totalComplaints, "complaint")
      : report ? missing(partial(report, "Complaints") ? "Could not load" : "Not on record") : unknown("");
    const [concernText, tone] = CONCERN[report?.concern?.level] || [];
    const concern = concernText ? h("span", { class: `lp-badge is-${tone}` }, concernText) : report ? missing("Not rated") : unknown("");
    const damage = h("span", { class: "lp-inline" }, h("span", { class: `lp-badge is-${c.damageLevel === "none" ? "ok" : c.damageLevel === "minor" ? "warn" : "bad"}` }, LEVEL_LABELS[c.damageLevel]),
      [painted.length ? `${painted.length} repainted` : "", replaced.length ? `${replaced.length} replaced` : ""].filter(Boolean).join(" · "));
    const rows = [
      ["Damage", damage],
      ["Crash rating", crash],
      ["Recalls", recalls],
      ["Complaints", complaints],
      ["Overall concern", concern],
    ];
    this.$("sum-rows").replaceChildren(...rows.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]));
    this.$("sum-disclaimer").textContent =
      "Synthetic hackathon listing from a fictional dealer, not a real car for sale. The VIN, price, mileage, city and damage record are made up; " +
      "the photos, crash tests, recalls and specs are real public data about the model.";
  }

  // Photos ---------------------------------------------------------------------

  async loadGallery() {
    const model = this.entry?.model || this.car.claimed.model;
    const year = this.car.claimed.year;
    this.photoState = "loading";
    this.renderPhotos();
    try {
      await loadListingData();
      const cover = App.page.photoFor(this.make, model);
      // The photo this listing has on its card, so a click opens the same picture.
      const own = coverPhoto(photoOf(this.car));
      if (own) {
        this.photos = [own];
        this.renderPhotos();
      }
      const brandName = this.brand?.name || this.car.claimed.make;
      const article = cover?.article || (await findModelArticle(brandName, model));
      if (article) {
        const [more, generations] = await Promise.all([
          fetchArticlePhotos(article, model, year),
          fetchGenerations(article).catch(() => new Map()),
        ]);
        this.generations = generations;
        const known = new Set(this.photos.map((p) => p.name));
        this.photos = [...this.photos, ...more.filter((p) => !known.has(p.name))].slice(0, MAX_PHOTOS);
        this.sortPhotos(model, year);
        if (own) this.photos = [own, ...this.photos.filter((p) => p.name !== own.name)];
        this.article = article;
      }
      this.photoState = "ok";
    } catch {
      this.photoState = this.photos.length ? "ok" : "error";
    }
    this.photoIndex = 0;
    this.renderPhotos();
  }

  photoGeneration(p) {
    const bySection = this.generations.get(p.section);
    if (bySection) return bySection;
    const y = yearInName(p.name);
    return y ? generationForYear(this.generations, y) : null;
  }

  sortPhotos(model, year) {
    const target = generationForYear(this.generations, year);
    const ranked = rankGalleryFiles(this.photos, model, year);
    const score = (p) => {
      const g = this.photoGeneration(p);
      return target && g?.number === target.number ? 0 : g ? 1 : 2;
    };
    this.photos = ranked.map((p, i) => ({ p, i })).sort((a, b) => score(a.p) - score(b.p) || a.i - b.i).map((x) => x.p);
  }

  photoTag(p) {
    const g = this.photoGeneration(p);
    return g ? `${g.label}${g.start ? ` · from ${g.start}` : ""}` : "";
  }

  renderPhotos() {
    const frame = this.$("photo-frame");
    const shown = this.photos.slice(0, THUMBS + 1);
    const main = this.photos[this.photoIndex];
    if (!main) {
      const text = this.photoState === "error" ? "Photos could not be loaded from Wikipedia" : this.photoState === "ok" ? "No photo of this model on Wikipedia" : "Loading photos…";
      const logo = this.brand?.logoUrl ? h("img", { src: this.brand.logoUrl, alt: "", class: "lp-photo-logo" }) : null;
      frame.replaceChildren(h("div", { class: "lp-photo-empty" }, logo, h("span", {}, text)));
      this.$("photo-thumbs").replaceChildren();
      this.$("photo-credit").textContent = "";
      this.renderPhotoFooter();
      return;
    }
    const tag = this.photoTag(main);
    frame.replaceChildren(h("img", {
      src: main.large || main.url,
      alt: `The ${carTitle(this.car)} model${tag ? `, ${tag}` : ""}${main.caption ? `: ${main.caption}` : ""}. Not a photo of this car.`,
      onerror: (e) => { if (e.target.src !== main.url) e.target.src = main.url; },
    }));
    // The three photos after the one shown, or the first ones when the last is shown.
    const others = this.photos.filter((p) => p !== main);
    const thumbs = (this.photos.length > THUMBS + 1 ? others : shown.filter((p) => p !== main)).slice(0, THUMBS);
    this.$("photo-thumbs").replaceChildren(...thumbs.map((p) => {
      const label = `Show photo${this.photoTag(p) ? `: ${this.photoTag(p)}` : ""}`;
      const btn = h("button", { type: "button", class: "lp-thumb", "aria-label": label },
        h("img", { src: p.url, alt: "", loading: "lazy", onerror: () => btn.remove() }));
      btn.addEventListener("click", () => {
        this.photoIndex = this.photos.indexOf(p);
        this.renderPhotos();
      });
      return btn;
    }));
    this.$("photo-credit").replaceChildren(
      tag ? h("span", { class: "lp-tag" }, tag) : "",
      "Photo of the model, not this car · ",
      main.credit ? h("a", { href: main.fileUrl, target: "_blank", rel: "noopener" }, main.credit) : "Credit not stated",
      this.photos.length > 1 ? ` · ${this.photoIndex + 1} of ${this.photos.length}` : ""
    );
    this.renderPhotoFooter();
  }

  renderPhotoFooter() {
    const box = this.$("footer-photos");
    const credited = this.photos.filter((p) => p.credit).slice(0, THUMBS + 1);
    if (!credited.length) {
      box.textContent = "Photos of the model come from Wikipedia and Wikimedia Commons, each with its own credit. They are not photos of this car.";
      return;
    }
    const links = credited.flatMap((p, i) => [i ? ", " : "", h("a", { href: p.fileUrl, target: "_blank", rel: "noopener" }, p.credit)]);
    box.replaceChildren(
      "Photos of the model, not of this car, from ",
      this.article ? h("a", { href: `https://en.wikipedia.org/wiki/${encodeURIComponent(this.article.replace(/ /g, "_"))}`, target: "_blank", rel: "noopener" }, `Wikipedia: ${this.article}`) : "Wikipedia",
      " and Wikimedia Commons. Credits: ", ...links, "."
    );
  }

  // Details --------------------------------------------------------------------

  renderDetails() {
    const c = this.car;
    const e = c.engine;
    const economy = e?.mpg
      ? h("span", {}, mpgText(e), h("small", { class: "lp-note" }, "Estimate from EPA lab tests of this engine, usually within 1–2 mpg of the window sticker."))
      : missing(e?.fuel === "Electric" ? "Not applicable: electric (no mpg)" : e ? "No EPA test figure for this engine" : "Not listed by the seller");
    const rows = [
      ["Body style", STYLE_LABELS[c.bodyStyle] || c.bodyStyle || missing("Not listed")],
      ["Mileage", miles(c.mileage)],
      ["Engine", e?.label || missing("Not listed by the seller")],
      ["Transmission", e?.transmission || missing("Not listed by the seller")],
      ["Drivetrain", has(c.claimed.drivetrain) ? `${c.claimed.drivetrain}, as the seller says` : missing("Not listed by the seller")],
      ["Fuel", e?.fuel || missing("Not listed by the seller")],
      ["Fuel economy", economy],
      ["VIN", h("span", { class: "lp-mono" }, c.vin)],
      ["Listing id", h("span", { class: "lp-mono" }, c.id)],
    ];
    this.$("details-grid").replaceChildren(...rows.map(([k, v]) => h("div", { class: "lp-grid3-item" }, h("dt", {}, k), h("dd", {}, v))));
  }

  // Damage ---------------------------------------------------------------------

  renderDamage() {
    const c = this.car;
    const { work, painted, replaced, original } = this.work;
    const text = bodyWorkText(work);
    // Static labels and fixed part ids only, never user input.
    this.$("damage-diagram").innerHTML = diagramSvg(work, `${LEVEL_LABELS[c.damageLevel]}. ${text || "All panels original."}`);
    const touched = painted.length + replaced.length;
    this.$("damage-verdict").textContent = !touched
      ? "No repairs on record: every panel is original."
      : `${LEVEL_LABELS[c.damageLevel]} record: ${[painted.length ? plural(painted.length, "panel") + " repainted" : "", replaced.length ? plural(replaced.length, "panel") + " replaced" : ""].filter(Boolean).join(" and ")}.`;
    this.$("damage-verdict").dataset.level = c.damageLevel;
    this.$("damage-counts").replaceChildren(
      ...[["original", "Original", original], ["painted", "Repainted", painted.length], ["replaced", "Replaced", replaced.length]]
        .map(([status, label, n]) => h("li", { class: `lp-counter is-${status}` }, h("i", { class: "lp-swatch", "aria-hidden": "true" }), h("b", {}, INT.format(n)), ` ${label}`))
    );
    const list = (status, parts) => parts.map((p) => h("li", { class: `lp-part is-${status}` }, h("i", { class: "lp-swatch", "aria-hidden": "true" }), PART_LABELS[p], h("span", {}, status === "painted" ? "Repainted" : "Replaced")));
    this.$("damage-parts").replaceChildren(
      touched ? h("ul", { class: "lp-parts", "aria-label": "Panels that are not original" }, ...list("replaced", replaced), ...list("painted", painted)) : ""
    );
    const pct = Math.round((1 - DAMAGE_PRICE[c.damageLevel]) * 100);
    this.$("damage-note").textContent = (pct ? `In this sample market a record like this lowers the asking price by about ${pct}%. ` : "") +
      "The damage record is part of the synthetic listing. For a real car, ask for a history report and an inspection.";
  }

  // Research: claim, safety, recalls, specs -------------------------------------

  async loadResearch() {
    const c = this.car;
    const model = this.entry?.model || c.claimed.model;
    this.status(`Reading NHTSA and EPA records for the ${c.claimed.year} ${c.claimed.make} ${c.claimed.model}…`);
    try {
      const report = await App.page.researchModel({ make: this.make, model, year: c.claimed.year }, false);
      if (!report.ok) {
        this.research = "error";
        this.status(report.reason || "The model-year record could not be loaded.");
      } else {
        this.report = report;
        this.research = "ok";
        this.status(report.warnings?.length ? report.warnings.join(" ") : "");
      }
    } catch (err) {
      this.research = "error";
      this.status(`Could not load the model-year record (${err.message}).`);
    }
    this.renderSummary();
    this.renderResearch();
  }

  renderResearch() {
    this.renderClaim();
    this.renderSafety();
    this.renderRecalls();
    this.renderSpecs();
  }

  /** A placeholder card text while the record loads, or after it failed. */
  pending(what) {
    return this.research === "loading" ? `Loading ${what}…` : `The ${what} could not be loaded. Try again later.`;
  }

  renderClaim() {
    const claimed = this.car.claimed.drivetrain;
    const report = this.report;
    const result = report ? claimResult(report, this.car.claimed)
      : { names: "", tone: "neutral", title: this.research === "loading" ? "Checking…" : "Could not check", text: this.pending("EPA record") };
    const names = result.names;
    const card = (title, value, text, tone = "") => h("div", { class: `lp-card lp-claim-card${tone ? " is-" + tone : ""}` },
      h("p", { class: "lp-card-label" }, title), h("p", { class: "lp-big" }, value), text ? h("p", { class: "lp-card-text" }, text) : null);
    this.$("claim-cards").replaceChildren(
      card("Seller says", has(claimed) ? claimed : missing("Not stated"), has(claimed) ? "The drivetrain in the listing." : ""),
      card("EPA lists", report ? (names || missing("No record")) : missing(this.research === "loading" ? "Loading…" : "Not available"),
        report ? (!names ? "" : report.fuelEconomy ? `Drivetrains EPA recorded for the ${this.car.claimed.year} model year.` : "Seen in EPA's lab tests, which do not cover every version.") : ""),
      card("Result", result.title, result.text, result.tone)
    );
    this.$("claim-note").replaceChildren(
      "This compares the claim with what the manufacturer offered for the model year, not with this one car. Only the VIN can confirm what this car really has. ",
      h("a", { href: "./buyer.html" }, "Check a VIN in the Seller tools")
    );
  }

  /** The NHTSA-tested version closest to this listing: same drive, hybrid or not. */
  safetyMatch() {
    const variants = this.report?.safetyRatings?.variants || [];
    if (!variants.length) return null;
    const claimed = this.car.claimed.drivetrain;
    const kind = kindOf(this.car.engine?.fuel);
    const score = (v) => (driveFits(codesIn(v.description), claimed) ? 2 : 0) + (kindOf(v.description) === kind ? 1 : 0);
    return variants.map((v, i) => ({ v, s: score(v), i })).sort((a, b) => b.s - a.s || a.i - b.i)[0].v;
  }

  renderSafety() {
    const body = this.$("safety-body");
    const { year, model } = this.car.claimed;
    if (!this.report) return body.replaceChildren(h("div", { class: "lp-card lp-empty" }, this.pending("crash-test ratings")));
    const variants = this.report.safetyRatings?.variants || [];
    const match = this.safetyMatch();
    if (!match) {
      body.replaceChildren(h("div", { class: "lp-card lp-empty" }, `NHTSA has not crash-tested the ${year} ${model}. That does not mean it is unsafe: not every model and year is tested.`));
      return;
    }
    const scores = [["Overall", match.overallRating], ["Frontal crash", match.frontCrashRating], ["Side crash", match.sideCrashRating], ["Rollover", match.rolloverRating]];
    const cards = scores.map(([label, value]) => {
      const s = stars(value);
      return h("div", { class: "lp-card lp-score" }, h("p", { class: "lp-card-label" }, label),
        s ? [h("p", { class: "lp-big" }, `${Number(value)} / 5`), s] : [h("p", { class: "lp-big is-missing" }, "Not rated"), h("p", { class: "lp-card-text" }, "No NHTSA score for this test.")]);
    });
    const equipment = this.report.specs?.safetyEquipment || {};
    const gear = [
      ["Electronic stability control", match.electronicStabilityControl ?? equipment.electronicStabilityControl],
      ["Forward collision warning", match.forwardCollisionWarning ?? equipment.forwardCollisionWarning],
      ["Lane departure warning", match.laneDepartureWarning ?? equipment.laneDepartureWarning],
    ];
    const risk = Number.isFinite(match.rolloverRisk) ? Math.round(match.rolloverRisk * 1000) / 10 : equipment.rolloverRiskPercent;
    body.replaceChildren(
      h("p", { class: "lp-lead" }, `NHTSA 5-Star ratings of the ${match.description}`, variants.length > 1 ? `, the closest of ${variants.length} tested versions to this listing.` : "."),
      h("div", { class: "lp-row4" }, cards),
      h("div", { class: "lp-card lp-equipment" },
        h("div", {}, h("p", { class: "lp-card-label" }, "Safety equipment"),
          h("ul", { class: "lp-chips" }, gear.map(([label, value]) => {
            // NHTSA writes "No" when the feature is not offered; a blank value is not reported.
            const known = has(value);
            const text = !known ? "not reported" : /^no$/i.test(value) ? "not offered" : value;
            const tone = !known ? "is-missing" : /standard/i.test(value) ? "is-ok" : /optional/i.test(value) ? "is-warn" : "";
            return h("li", { class: `lp-chip ${tone}` }, `${label}: ${text}`);
          }))),
        h("div", {}, h("p", { class: "lp-card-label" }, "Rollover risk"),
          Number.isFinite(risk) ? h("p", { class: "lp-big" }, `${risk}%`) : h("p", { class: "lp-big is-missing" }, "Not reported"),
          Number.isFinite(risk) ? h("p", { class: "lp-card-text" }, "NHTSA's estimated chance of a rollover in a single-vehicle crash.") : null))
    );
  }

  renderRecalls() {
    const box = this.$("recalls-cards");
    const r = this.report || this.counts;
    if (!r) {
      box.replaceChildren(h("div", { class: "lp-card lp-empty lp-span3" }, this.pending("recalls and complaints")));
      this.$("recalls-note").textContent = "";
      return;
    }
    const { recallSummary: recalls, complaintSummary: complaints } = this.nhtsaSummaries();
    const [concernText, tone] = CONCERN[r.concern?.level] || [];
    const recallText = recalls
      ? [recalls.parkItCount ? plural(recalls.parkItCount, "“park it” warning") : "", recalls.otaCount ? `${INT.format(recalls.otaCount)} fixed over the air` : ""].filter(Boolean).join(" · ") || "NHTSA recall campaigns for the model year."
      : "";
    const complaintText = complaints
      ? [has(complaints.crashes) ? plural(complaints.crashes, "crash", "crashes") : "", has(complaints.fires) ? plural(complaints.fires, "fire") : "", has(complaints.injuries) ? plural(complaints.injuries, "injury", "injuries") : ""].filter(Boolean).join(" · ")
      : "";
    box.replaceChildren(
      h("div", { class: "lp-card" }, h("p", { class: "lp-card-label" }, "Recalls"),
        recalls && has(recalls.totalRecalls) ? h("p", { class: "lp-big" }, INT.format(recalls.totalRecalls) + (recalls.atLeast ? "+" : "")) : h("p", { class: "lp-big is-missing" }, partial(this.report, "Recalls") ? "Could not load" : "Not on record"),
        h("p", { class: "lp-card-text" }, recallText)),
      h("div", { class: "lp-card" }, h("p", { class: "lp-card-label" }, "Owner complaints"),
        complaints && has(complaints.totalComplaints) ? h("p", { class: "lp-big" }, INT.format(complaints.totalComplaints) + (complaints.atLeast ? "+" : "")) : h("p", { class: "lp-big is-missing" }, partial(this.report, "Complaints") ? "Could not load" : "Not on record"),
        h("p", { class: "lp-card-text" }, complaintText || "Complaints filed with NHTSA for the model year.")),
      h("div", { class: `lp-card lp-concern${tone ? " is-" + tone : ""}` }, h("p", { class: "lp-card-label" }, "Overall concern"),
        concernText ? h("p", { class: "lp-big" }, concernText) : h("p", { class: "lp-big is-missing" }, this.report ? "Not rated" : this.research === "loading" ? "Loading…" : "Could not load"),
        h("p", { class: "lp-card-text" }, r.concern?.flags?.[0] || (concernText ? "No serious warning signs in the public record." : "")),
        h("a", { class: "lp-btn lp-btn-primary", href: this.modelUrl || "./model.html" }, "Read all recalls and complaints"))
    );
    this.$("recalls-note").textContent = "Counts cover every car of this model year, not this one. Popular models collect more complaints because more of them are on the road." +
      (this.report ? "" : ` NHTSA counts as of ${this.counts.date}.`);
  }

  renderSpecs() {
    const body = this.$("specs-body");
    if (!this.report) return body.replaceChildren(h("div", { class: "lp-card lp-empty" }, this.pending("specifications")));
    const specs = this.report.specs;
    const powertrains = specs?.powertrains || [];
    const dimensions = specs?.dimensions || [];
    const fuel = this.report.fuelEconomy?.variants || [];
    if (!powertrains.length && !dimensions.length && !fuel.length) {
      body.replaceChildren(h("div", { class: "lp-card lp-empty" }, "No specifications were found for this model year in the EPA, NHTSA or Transport Canada data."));
      return;
    }
    const c = this.car;
    const e = c.engine;
    const kind = kindOf(e?.fuel);
    const cm = (v) => (v ? `${INT.format(v)} cm · ${(v / 2.54).toFixed(1)} in` : null);
    const kg = (v) => (v ? `${INT.format(v)} kg · ${INT.format(Math.round(v * 2.20462))} lb` : null);
    const hp = (v) => {
      if (!v) return null;
      const kw = String(v).split("–").map((n) => Math.round(Number(n) * 0.7457)).join("–");
      return `${v} hp · ${kw} kW`;
    };
    const ptScore = (p) => {
      let s = 0;
      const liters = Number(String(p.engine || "").match(/(\d+(?:\.\d+)?)\s*L\b/)?.[1]);
      if (e && (e.fuel === "Electric" ? /electric/i.test(p.engine || p.powertrain || "") : liters === e.liters)) s += 3;
      if (kindOf(`${p.engine} ${p.powertrain} ${p.epaModel || ""}`) === kind) s += 1;
      if (driveFits(codesIn(p.drive), c.claimed.drivetrain)) s += 2;
      const range = String(p.horsepower || "").split("–").map(Number);
      if (e?.hp && range[0] && e.hp >= range[0] && e.hp <= range.at(-1)) s += 1;
      return s;
    };
    const dimScore = (d) => (driveFits(codesIn(d.description), c.claimed.drivetrain) ? 2 : 0) + (kindOf(d.description) === kind ? 1 : 0);
    const table = (caption, columns, rows, score, threshold) => {
      const scores = rows.map(score);
      const best = Math.max(...scores);
      const mark = (i) => best >= threshold && scores[i] === best;
      return h("div", { class: "lp-card lp-card-flush lp-table-card" },
        h("div", { class: "lp-table-head" }, h("h3", {}, caption), rows.some((_, i) => mark(i)) ? h("span", { class: "lp-legend" }, h("i", { "aria-hidden": "true" }), "Closest to this listing") : null),
        h("div", { class: "lp-table-wrap", tabindex: "0", role: "region", "aria-label": caption },
          h("table", { class: "lp-table" },
            h("thead", {}, h("tr", {}, columns.map(([label]) => h("th", { scope: "col" }, label)))),
            h("tbody", {}, rows.map((row, i) => h("tr", { class: mark(i) ? "is-match" : null },
              columns.map(([, value, numeric], j) => {
                const v = value(row);
                const cell = has(v) ? v : missing("—");
                return j === 0 ? h("th", { scope: "row" }, cell, mark(i) ? h("span", { class: "lp-visually-hidden" }, " (closest to this listing)") : null) : h("td", { class: numeric && has(v) ? "lp-num" : null }, cell);
              })))))));
    };
    const blocks = [];
    if (powertrains.length) {
      const any = (field) => powertrains.some((p) => has(p[field]));
      blocks.push(table("Powertrain", [
        ["Engine / motor", (p) => p.engine],
        ...(any("horsepower") ? [["Horsepower", (p) => hp(p.horsepower), true]] : []),
        ["Transmission", (p) => p.transmission],
        ["Drive", (p) => p.drive],
        ...(any("powertrain") ? [["Type", (p) => p.powertrain]] : []),
        ...(any("electricRangeMiles") ? [["Electric range", (p) => (p.electricRangeMiles ? `${p.electricRangeMiles} mi · ${Math.round(p.electricRangeMiles * 1.609)} km` : null), true]] : []),
      ], powertrains, ptScore, e ? 3 : 2));
    } else blocks.push(h("div", { class: "lp-card lp-empty" }, "EPA has no powertrain record for this model year."));
    if (dimensions.length) {
      blocks.push(table("Dimensions and weight", [
        ["Version", (d) => d.description],
        ["Length", (d) => cm(d.lengthCm), true],
        ["Width", (d) => cm(d.widthCm), true],
        ["Height", (d) => cm(d.heightCm), true],
        ["Wheelbase", (d) => cm(d.wheelbaseCm), true],
        ["Curb weight", (d) => kg(d.curbWeightKg), true],
      ], dimensions, dimScore, 2));
    } else blocks.push(h("div", { class: "lp-card lp-empty" }, "Transport Canada has no dimensions for this model year."));
    if (fuel.length) {
      blocks.push(table("Fuel economy (EPA)", [
        ["EPA model", (v) => v.epaModel],
        ["Engine / transmission", (v) => v.option],
        ["Drive", (v) => v.drive],
        ["Combined MPG", (v) => v.combinedMpg, true],
        ["City / Hwy", (v) => (v.cityMpg ? `${v.cityMpg} / ${v.highwayMpg}` : null), true],
      ], fuel, (v) => ptScore({ engine: v.option, drive: v.drive, powertrain: v.epaModel }), e ? 3 : 2));
    }
    const notes = specs?.notes || [];
    body.replaceChildren(h("div", { class: "lp-stack" }, blocks), notes.length ? h("div", { class: "lp-notes" }, notes.map((n) => h("p", { class: "lp-note" }, n))) : "");
  }

  // Compare ---------------------------------------------------------------------

  renderCompare() {
    const c = this.car;
    const style = STYLE_LABELS[c.bodyStyle] || c.bodyStyle;
    const same = buyerCars.filter((x) => x.id !== c.id && x.claimed.make === c.claimed.make && x.claimed.model === c.claimed.model)
      .sort((a, b) => Math.abs(a.claimed.year - c.claimed.year) - Math.abs(b.claimed.year - c.claimed.year) || a.askingPrice - b.askingPrice).slice(0, 6);
    const near = buyerCars.filter((x) => x.id !== c.id && x.bodyStyle === c.bodyStyle && x.claimed.model !== c.claimed.model &&
      Math.abs(x.claimed.year - c.claimed.year) <= 2 && Math.abs(x.askingPrice / c.askingPrice - 1) <= 0.15)
      .sort((a, b) => Math.abs(a.askingPrice - c.askingPrice) - Math.abs(b.askingPrice - c.askingPrice)).slice(0, 6);
    const list = this.group === "price" ? near : same;
    const empty = this.group === "price"
      ? `No other ${style} listings within 15% of this price and 2 model years.`
      : `No other ${c.claimed.make} ${c.claimed.model} listings in the sample market.`;
    const row = (x, self) => h("tr", { class: self ? "is-match" : null },
      h("th", { scope: "row" }, self ? [h("span", { class: "lp-this" }, "This car"), " ", carTitle(x)] : h("a", { href: listingUrl(x) }, carTitle(x))),
      h("td", { class: "lp-num" }, money(x.askingPrice)),
      h("td", { class: "lp-num" }, miles(x.mileage)),
      h("td", {}, has(x.claimed.drivetrain) ? x.claimed.drivetrain : missing("Not listed")),
      h("td", {}, LEVEL_LABELS[x.damageLevel]));
    this.$("compare-panel").replaceChildren(
      h("div", { class: "lp-table-wrap", tabindex: "0", role: "region", "aria-label": this.group === "price" ? "Same price range" : "Same model" },
        h("table", { class: "lp-table" },
          h("thead", {}, h("tr", {}, ["Car", "Price", "Mileage", "Drive", "Damage"].map((t) => h("th", { scope: "col" }, t)))),
          h("tbody", {}, row(c, true), list.map((x) => row(x)),
            list.length ? null : h("tr", {}, h("td", { colspan: "5", class: "lp-missing" }, empty)))))
    );
    this.$("compare-note").textContent = this.group === "price"
      ? `Other ${style} listings within 15% of ${money(c.askingPrice)} and 2 model years of ${c.claimed.year}, closest price first. All are synthetic sample listings.`
      : `Other listings of the ${c.claimed.make} ${c.claimed.model}, closest model year first. All are synthetic sample listings.`;
  }
}

if (typeof window !== "undefined" && document.getElementById("overview")) {
  void new ListingPage().init();
}
