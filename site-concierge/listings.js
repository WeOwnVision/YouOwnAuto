// Standalone page for the fictional sample dealer's inventory. No network calls: the cars
// come from the same fixtures the buyer guide's sample dealer serves.
import { buyerCars } from "./buyer/demo.js";
import { STYLE_LABELS, agentTag, listingCard, listingTitle, loadListingData } from "./listing-card.js";

const $ = id => document.getElementById(id);
const PAGE = 48;
// The body types of the car stage that cover two of the dealer's body styles (SEGMENTS in hero.js).
const STYLE_GROUPS = { "SEDAN,WAGON": "Sedans and wagons", "COUPE,CONVERTIBLE": "Coupes and convertibles" };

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
fill($("listings-type"), "All types", [...[...new Set(cars.map(c => c.bodyStyle))].sort(), ...Object.keys(STYLE_GROUPS)], { ...STYLE_LABELS, ...STYLE_GROUPS });
fill($("listings-year"), "All years", [...new Set(cars.map(c => c.claimed.year))].sort((a, b) => b - a));
fill($("listings-drive"), "Any drivetrain", ["FWD", "RWD", "AWD", "4WD"]);
fill($("listings-fuel"), "Any fuel", ["Gasoline", "Hybrid", "Plug-in hybrid", "Electric"]);

let matches = [];
let shown = 0;

function renderMore() {
  const next = matches.slice(shown, shown + PAGE);
  $("listings-grid").append(...next.map(c => {
    const card = listingCard(c);
    if (c.id === agentPick) {
      card.classList.add("is-agent-choice");
      card.append(agentTag());
    }
    return card;
  }));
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
    (!type || type.split(",").includes(c.bodyStyle)) &&
    (!year || c.claimed.year === year) &&
    (!drive || c.claimed.drivetrain === drive) &&
    (!fuel || c.engine?.fuel === fuel) &&
    damage(c) &&
    (!cap || c.askingPrice <= cap) &&
    (!q || `${listingTitle(c)} ${c.city} ${c.id} ${c.engine?.label || ""}`.toLowerCase().includes(q))
  ).sort(sorters[$("listings-sort").value]);
  const at = matches.findIndex(c => c.id === agentPick);
  if (at > 0) matches.unshift(...matches.splice(at, 1));
  $("listings-grid").replaceChildren();
  shown = 0;
  $("listings-empty").hidden = matches.length > 0;
  $("listings-count").textContent = `${matches.length.toLocaleString("en-US")} of ${cars.length.toLocaleString("en-US")} sample listings`;
  renderMore();
}

// Filters can come from a link, e.g. the Guide's "See all": listings.html?make=Toyota&q=RAV4&price=25000
const FIELDS = { q: "listings-search", make: "listings-make", type: "listings-type", year: "listings-year",
  drive: "listings-drive", fuel: "listings-fuel", damage: "listings-damage", price: "listings-price" };
// model= is an exact model ("Corolla" without the Corolla Cross). It stays until the search text changes.
let exactModel = null;
// pick= is the listing the agent chose: outlined, and first while it matches the filters.
let agentPick = null;
function setFilters(values) {
  agentPick = values.get("pick");
  for (const [name, id] of Object.entries(FIELDS)) {
    const value = values.get(name);
    const field = $(id);
    if (value === null) continue;
    if (field.tagName === "SELECT" && ![...field.options].some(o => o.value === value)) continue;
    field.value = value;
  }
  exactModel = values.get("model");
  if (exactModel) $("listings-search").value = exactModel;
}
const params = new URLSearchParams(location.search);
setFilters(params);
$("listings-search").addEventListener("input", () => { exactModel = null; });

$("listings-filters").addEventListener("input", apply);
$("listings-filters").addEventListener("submit", e => e.preventDefault());
$("listings-more").addEventListener("click", renderMore);
$("listings-reset").addEventListener("click", () => { exactModel = null; $("listings-filters").reset(); apply(); });
// "See all …" under the car stage (hero.js) sends the same filters as a link would.
const section = $("listings-section");
window.addEventListener("yourownauto:show-listings", ({ detail }) => {
  $("listings-filters").reset();
  setFilters(new URLSearchParams(detail));
  apply();
  section.scrollIntoView({ block: "start" });
});

await loadListingData();
apply();
// A link with filters asks for the results, not for the stage.
if (params.size) section.scrollIntoView({ block: "start" });
