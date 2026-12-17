// Standalone page for the fictional sample dealer's inventory. No network calls: the cars
// come from the same fixtures the buyer guide's sample dealer serves.
import { buyerCars } from "./buyer/demo.js";
import { LEVEL_LABELS } from "./buyer/damage.js";
import { bodyWorkText, diagramSvg } from "./buyer/damage-diagram.js";
import { mpgText } from "./buyer/engines.js";

const $ = id => document.getElementById(id);
const PAGE = 48;
const money = n => "$" + Math.round(n).toLocaleString("en-US");
const miles = n => Math.round(n).toLocaleString("en-US") + " mi";
const title = c => `${c.claimed.year} ${c.claimed.make} ${c.claimed.model}${c.claimed.trim ? " " + c.claimed.trim : ""}`;
const STYLE_LABELS = {
  SUV: "SUV", SEDAN: "Sedan", HATCHBACK: "Hatchback", COUPE: "Coupe", CONVERTIBLE: "Convertible",
  WAGON: "Wagon", PICKUP: "Pickup", MINIVAN: "Minivan", VAN: "Van"
};
const styleLabel = style => STYLE_LABELS[style] || style;

const cars = buyerCars;
const sorters = {
  "price-asc": (a, b) => a.askingPrice - b.askingPrice,
  "price-desc": (a, b) => b.askingPrice - a.askingPrice,
  "year-desc": (a, b) => b.claimed.year - a.claimed.year || a.askingPrice - b.askingPrice,
  "miles-asc": (a, b) => a.mileage - b.mileage,
  "mpg-desc": (a, b) => (b.engine?.mpg?.combined || 0) - (a.engine?.mpg?.combined || 0) || a.askingPrice - b.askingPrice
};
const damageFilters = {
  "": () => true,
  clean: c => c.damageLevel === "none",
  mild: c => c.damageLevel === "none" || c.damageLevel === "minor",
  damaged: c => c.damageLevel === "moderate" || c.damageLevel === "major"
};

function fill(select, label, values, names = {}) {
  select.replaceChildren(new Option(label, ""), ...values.map(v => new Option(names[v] || String(v), String(v))));
}
fill($("listings-make"), "All brands", [...new Set(cars.map(c => c.claimed.make))].sort());
fill($("listings-type"), "All types", [...new Set(cars.map(c => c.bodyStyle))].sort(), STYLE_LABELS);
fill($("listings-year"), "All years", [...new Set(cars.map(c => c.claimed.year))].sort((a, b) => b - a));
fill($("listings-drive"), "Any drivetrain", ["FWD", "RWD", "AWD", "4WD"]);
fill($("listings-fuel"), "Any fuel", ["Gasoline", "Hybrid", "Plug-in hybrid", "Electric"]);

let matches = [];
let shown = 0;

function node(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

function card(c) {
  const li = node("article", "listing-card");
  const main = node("div", "listing-main");
  main.append(
    node("p", "listing-tag", `${styleLabel(c.bodyStyle)} · Sample listing`),
    (() => { const h3 = node("h3", "listing-title"); const a = node("a", "listing-title-link", title(c)); a.href = "./listing.html?" + new URLSearchParams({ id: c.id }); h3.append(a); return h3; })(),
    node("p", "listing-price", money(c.askingPrice)),
    node("p", "listing-meta", `${miles(c.mileage)} · ${c.city}`),
    node("p", "listing-meta", `Seller says ${c.claimed.drivetrain}`),
    ...(c.engine ? [node("p", "listing-meta", `${c.engine.label} · ${c.engine.transmission}`)] : []),
    ...(c.engine?.mpg ? [node("p", "listing-meta", mpgText(c.engine, true))] : []),
    node("p", "listing-vin", `VIN ${c.vin}`)
  );
  const work = bodyWorkText(c.bodyWork);
  if (work) main.append(node("p", "damage-parts", work));
  const link = node("a", "listing-link", "View listing →");
  link.href = "./listing.html?" + new URLSearchParams({ id: c.id });
  main.append(link);

  const damage = node("div", "listing-damage");
  // Generated from static labels and fixed part ids, never from user input.
  damage.innerHTML = diagramSvg(c.bodyWork, `${LEVEL_LABELS[c.damageLevel]}. ${work || "All panels original."}`);
  const badge = node("p", "damage-badge", LEVEL_LABELS[c.damageLevel]);
  badge.dataset.level = c.damageLevel;
  damage.append(badge);

  li.append(main, damage);
  return li;
}

function renderMore() {
  const next = matches.slice(shown, shown + PAGE);
  $("listings-grid").append(...next.map(card));
  shown += next.length;
  $("listings-more").hidden = shown >= matches.length;
}

function apply() {
  const q = $("listings-search").value.trim().toLowerCase();
  const make = $("listings-make").value;
  const type = $("listings-type").value;
  const year = Number($("listings-year").value) || 0;
  const drive = $("listings-drive").value;
  const fuel = $("listings-fuel").value;
  const damage = damageFilters[$("listings-damage").value] || damageFilters[""];
  const cap = Number($("listings-price").value) || 0;
  matches = cars.filter(c =>
    (!make || c.claimed.make === make) &&
    (!exactModel || c.claimed.model === exactModel) &&
    (!type || c.bodyStyle === type) &&
    (!year || c.claimed.year === year) &&
    (!drive || c.claimed.drivetrain === drive) &&
    (!fuel || c.engine?.fuel === fuel) &&
    damage(c) &&
    (!cap || c.askingPrice <= cap) &&
    (!q || `${title(c)} ${c.city} ${c.id} ${c.engine?.label || ""}`.toLowerCase().includes(q))
  ).sort(sorters[$("listings-sort").value]);
  $("listings-grid").replaceChildren();
  shown = 0;
  $("listings-empty").hidden = matches.length > 0;
  $("listings-count").textContent = `${matches.length.toLocaleString("en-US")} of ${cars.length.toLocaleString("en-US")} sample listings`;
  renderMore();
}

// Filters can come from a link, e.g. the Guide's "See all": listings.html?make=Toyota&q=RAV4&price=25000
const params = new URLSearchParams(location.search);
for (const [param, id] of [["q", "listings-search"], ["make", "listings-make"], ["type", "listings-type"], ["year", "listings-year"],
  ["drive", "listings-drive"], ["fuel", "listings-fuel"], ["damage", "listings-damage"], ["price", "listings-price"]]) {
  const value = params.get(param);
  const field = $(id);
  if (value === null) continue;
  if (field.tagName === "SELECT" && ![...field.options].some(o => o.value === value)) continue;
  field.value = value;
}

// model= is an exact model ("Corolla" without the Corolla Cross). It stays until the search text changes.
let exactModel = params.get("model");
if (exactModel) $("listings-search").value = exactModel;
$("listings-search").addEventListener("input", () => { exactModel = null; });

$("listings-filters").addEventListener("input", apply);
$("listings-filters").addEventListener("submit", e => e.preventDefault());
$("listings-more").addEventListener("click", renderMore);
$("listings-reset").addEventListener("click", () => { exactModel = null; $("listings-filters").reset(); apply(); });
apply();
