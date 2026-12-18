// One sample listing as a card with a photo of its model, shared by the Listings page and the
// boxes under the car stage. The photos are of the model (Wikimedia Commons), not of that car.
import { App } from "./script.js";
import { LEVEL_LABELS } from "./buyer/damage.js";
import { bodyWorkText } from "./buyer/damage-diagram.js";
import { mpgText } from "./buyer/engines.js";
import { buyerCars } from "./buyer/demo.js";
import { assignPhotos, yearPhoto } from "./year-photos.js";
import { loadRecords, recordText } from "./nhtsa-record.js";

export const STYLE_LABELS = {
  SUV: "SUV", SEDAN: "Sedan", HATCHBACK: "Hatchback", COUPE: "Coupe", CONVERTIBLE: "Convertible",
  WAGON: "Wagon", PICKUP: "Pickup", MINIVAN: "Minivan", VAN: "Van",
};
export const money = (n) => "$" + Math.round(n).toLocaleString("en-US");
export const miles = (n) => Math.round(n).toLocaleString("en-US") + " mi";
export const listingTitle = ({ claimed: c }) => `${c.year} ${c.make} ${c.model}${c.trim ? " " + c.trim : ""}`;
export const listingUrl = (c) => "./listing.html?" + new URLSearchParams({ id: c.id });

let yearPhotos = null; // data/photos-by-year.js, once loaded
let records = () => null; // NHTSA counts by model year, once loaded
let loading = null;
const assigned = new Map(); // "make|model" → Map(listing id → photo row)
/** Load the photo lists and NHTSA counts once, before the first photoOf() or recordOf(). */
export function loadListingData() {
  loading ??= Promise.all([
    App.page.loadPhotos(),
    import("./data/photos-by-year.js").then((m) => { yearPhotos = m.YEAR_PHOTOS; }, () => {}),
    loadRecords().then((find) => { records = find; }),
  ]);
  return loading;
}
/** A photo near the listing's model year, else the model's one photo. */
export function photoOf(c) {
  const { make, model } = c.claimed;
  const key = App.page.photoKey(make, model);
  if (!assigned.has(key)) {
    const cars = buyerCars.filter((x) => x.claimed.make === make && App.page.photoKey(make, x.claimed.model) === key);
    assigned.set(key, assignPhotos(cars, yearPhotos?.photos[key]));
  }
  const row = assigned.get(key).get(c.id);
  return row ? yearPhoto(row, yearPhotos.credits) : App.page.photoFor(make, model);
}
export { recordText };
/** NHTSA's recall and complaint counts of the listing's model year, or null. */
export const recordOf = (c) => records(c);
/** The label on the listing the agent chose. */
export const agentTag = () => node("span", "agent-choice-tag", "Agent");

function node(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

function figure(c) {
  const box = node("figure", "model-figure");
  const link = node("a", "model-figure-link");
  link.href = listingUrl(c);
  link.tabIndex = -1;
  link.setAttribute("aria-hidden", "true");
  box.append(link);
  const photo = photoOf(c);
  const fallback = () => link.replaceChildren(App.page.brandBadge(c.claimed.make, "model-photo-fallback"));
  if (!photo) {
    fallback();
    return box;
  }
  const img = node("img", "model-photo");
  img.alt = "";
  img.loading = "lazy";
  img.decoding = "async";
  img.addEventListener("error", fallback);
  img.src = photo.url;
  link.append(img);
  const credit = node("figcaption", "photo-credit", "Photo: ");
  const source = node("a", "", `${photo.author}, ${photo.license}`);
  source.href = photo.fileUrl;
  source.target = "_blank";
  source.rel = "noopener";
  credit.append(source);
  box.append(credit);
  return box;
}

export function listingCard(c) {
  const card = node("article", "model-card listing-card");
  const body = node("div", "model-card-body listing-body");
  const heading = node("h3", "listing-title");
  const link = node("a", "listing-title-link", listingTitle(c));
  link.href = listingUrl(c);
  heading.append(link);
  const badge = node("p", "damage-badge", LEVEL_LABELS[c.damageLevel]);
  badge.dataset.level = c.damageLevel;
  const work = bodyWorkText(c.bodyWork);
  const record = recordOf(c);
  const view = node("a", "listing-link", "View listing →");
  view.href = listingUrl(c);
  body.append(
    node("p", "listing-tag", `${STYLE_LABELS[c.bodyStyle] || c.bodyStyle} · Sample listing`),
    heading,
    node("p", "listing-price", money(c.askingPrice)),
    node("p", "listing-meta", `${miles(c.mileage)} · ${c.city}`),
    node("p", "listing-meta", `Seller says ${c.claimed.drivetrain}`),
    ...(c.engine ? [node("p", "listing-meta", `${c.engine.label} · ${c.engine.transmission}`)] : []),
    ...(c.engine?.mpg ? [node("p", "listing-meta", mpgText(c.engine, true))] : []),
    badge,
    ...(work ? [node("p", "damage-parts", work)] : []),
    ...(record ? [node("p", "listing-record", `NHTSA on every ${c.claimed.year} ${c.claimed.model}: ${recordText(record)}`)] : []),
    node("p", "listing-vin", `VIN ${c.vin}`),
    view
  );
  card.append(figure(c), body);
  return card;
}
