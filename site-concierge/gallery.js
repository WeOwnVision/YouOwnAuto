/**
 * Model photos from Wikipedia and Wikimedia Commons, shared by the model page gallery
 * and the agent tool website_get_model_photos.
 *
 * The bundled cover (data/photos.js) is used as is; more photos come live from the model's
 * English Wikipedia article (REST page/media-list), then one Commons imageinfo call gives
 * each file's author and license. Only freely licensed JPEG/PNG/WebP photos are kept.
 */
import { VehicleResearch } from "./lib/vehicle-research.js";

const WIKI = "https://en.wikipedia.org/api/rest_v1";
const COMMONS_API = "https://commons.wikimedia.org/w/api.php";
const FREE_LICENSE = /^(CC|Public domain|PD|CC0|GFDL|Attribution|FAL)/i;
const NOT_A_PHOTO = /(logo|emblem|badge|icon|symbol|map|diagram|chart|graph|sales|flag|\.svg$)/i;
const VEHICLE = /\b(car|cars|vehicle|automobile|suv|crossover|truck|pickup|van|minivan|sedan|saloon|coupe|coupé|hatchback|roadster|wagon|convertible|supercar)\b/i;

/** First 4-digit model year in a Commons file name ("1996_Toyota_RAV4…" → 1996), or null. */
export function yearInName(name) {
  const m = String(name || "").match(/(?:^|[^0-9])((?:19|20)\d{2})(?:[^0-9]|$)/);
  return m ? Number(m[1]) : null;
}

/** Keep likely car photos of this model, closest model year first. */
export function rankGalleryFiles(files, model, year) {
  const key = VehicleResearch.modelKey(model);
  const photos = files.filter((f) => !NOT_A_PHOTO.test(f.name));
  const named = photos.filter((f) => VehicleResearch.modelKey(f.name).includes(key));
  const pool = named.length >= 4 ? named : photos;
  const distance = (f) => {
    const y = yearInName(f.name);
    return y && year ? Math.abs(y - year) : 99;
  };
  return pool
    .map((f, i) => ({ f, i, d: distance(f) }))
    .sort((a, b) => a.d - b.d || a.i - b.i)
    .map((x) => x.f);
}

/** Text of a small HTML fragment (Commons credits), without a DOM so it also runs in tests. */
export function plain(html) {
  return String(html || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** The bundled cover as a gallery photo. */
export function coverPhoto(cover) {
  if (!cover) return null;
  return {
    name: decodeURIComponent(cover.fileUrl.split("File:")[1] || "").replace(/_/g, " "),
    url: cover.url,
    large: cover.url.replace(/\/\d+px-/, "/960px-"),
    credit: `${cover.author}, ${cover.license}`,
    fileUrl: cover.fileUrl,
    caption: "",
  };
}

/** English Wikipedia article title for a model without a bundled cover, or null. */
export async function findModelArticle(brandName, model) {
  const title = VehicleResearch.modelKey(model).startsWith(VehicleResearch.modelKey(brandName)) ? model : `${brandName} ${model}`;
  try {
    const s = await getJson(`${WIKI}/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}?redirect=true`);
    if (s.type === "standard" && VEHICLE.test(s.description || "")) return s.title;
  } catch {
    // no article under that title
  }
  return null;
}

/** Freely licensed photos in a Wikipedia article, ranked for the model year. */
export async function fetchArticlePhotos(article, model, year) {
  const list = await getJson(`${WIKI}/page/media-list/${encodeURIComponent(article.replace(/ /g, "_"))}`);
  const items = (list.items || [])
    .filter((i) => i.type === "image" && i.showInGallery !== false && /^File:/.test(i.title || ""))
    .map((i) => ({ name: i.title.replace(/^File:/, "").replace(/_/g, " "), caption: plain(i.caption?.html || i.caption?.text || ""), section: Number(i.section_id ?? -1) }))
    .filter((i) => !NOT_A_PHOTO.test(i.name));
  const picked = rankGalleryFiles(items, model, year).slice(0, 40);
  if (!picked.length) return [];

  const q = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    origin: "*",
    prop: "imageinfo",
    iiprop: "url|mime|extmetadata",
    iiurlwidth: "960",
    iiextmetadatafilter: "Artist|LicenseShortName",
    titles: picked.map((p) => `File:${p.name}`).join("|"),
  });
  const info = await getJson(`${COMMONS_API}?${q.toString()}`);
  const byTitle = new Map((info.query?.pages || []).map((p) => [p.title.replace(/^File:/, ""), p]));
  const photos = [];
  for (const item of picked) {
    const page = byTitle.get(item.name);
    const ii = page?.imageinfo?.[0];
    if (!ii || page.missing || !/^image\/(jpeg|png|webp)$/.test(ii.mime || "")) continue;
    const license = plain(ii.extmetadata?.LicenseShortName?.value);
    if (!FREE_LICENSE.test(license)) continue;
    const large = ii.thumburl || ii.url;
    photos.push({
      name: item.name,
      caption: item.caption,
      section: item.section,
      large,
      url: large.replace(/\/960px-/, "/330px-"),
      credit: `${plain(ii.extmetadata?.Artist?.value) || "Unknown author"}, ${license}`,
      fileUrl: ii.descriptionurl || `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(item.name.replace(/ /g, "_"))}`,
    });
  }
  return photos;
}

const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth"];

/** "Second generation (2001)" → { number: 2, label: "2nd generation", start: 2001 }, else null. */
export function parseGeneration(title) {
  const t = plain(title).toLowerCase();
  const word = t.match(/\b([a-z]+)\s+generation\b/);
  const digit = t.match(/\b(\d{1,2})(?:st|nd|rd|th)\s+generation\b/);
  const number = digit ? Number(digit[1]) : word ? ORDINALS.indexOf(word[1]) + 1 : 0;
  if (!number) return null;
  const year = t.match(/\b((?:19|20)\d{2})\b/);
  const suffix = ["th", "st", "nd", "rd"][number % 100 > 10 && number % 100 < 14 ? 0 : number % 10] || "th";
  return { number, label: `${number}${suffix} generation`, start: year ? Number(year[1]) : null };
}

/**
 * Generation of each article section: section index → { number, label, start }.
 * Sub-sections ("High-performance models") inherit their parent's generation.
 */
export async function fetchGenerations(article) {
  const q = new URLSearchParams({ action: "parse", page: article, prop: "sections", format: "json", formatversion: "2", origin: "*", redirects: "1" });
  const data = await getJson(`https://en.wikipedia.org/w/api.php?${q.toString()}`);
  const out = new Map();
  let current = null;
  for (const sec of data.parse?.sections || []) {
    const gen = parseGeneration(sec.line);
    if (Number(sec.toclevel) === 1) current = gen;
    const g = gen || current;
    if (g) out.set(Number(sec.index), g);
  }
  return out;
}

/** The generation a model year most likely belongs to: the last one that starts on or before it. */
export function generationForYear(generations, year) {
  const list = [...new Map([...generations.values()].map((g) => [g.number, g])).values()].filter((g) => g.start).sort((a, b) => a.start - b.start);
  let hit = null;
  for (const g of list) if (g.start <= year) hit = g;
  return hit;
}

/** First sentences of the article (Wikipedia summary), for the model profile. */
export async function articleSummary(article) {
  const s = await getJson(`${WIKI}/page/summary/${encodeURIComponent(article.replace(/ /g, "_"))}?redirect=true`);
  return { extract: String(s.extract || ""), url: s.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(article.replace(/ /g, "_"))}` };
}

/** The first {{...}} template that starts with "{{Infobox" in a piece of wikitext, as text, or "". */
function infoboxText(wikitext) {
  const text = String(wikitext || "");
  const start = text.search(/\{\{\s*Infobox/i);
  if (start < 0) return "";
  let depth = 0;
  for (let i = start; i < text.length - 1; i++) {
    const two = text.slice(i, i + 2);
    if (two === "{{") { depth++; i++; }
    else if (two === "}}") { depth--; i++; if (!depth) return text.slice(start + 2, i - 1); }
  }
  return "";
}

/** Split on "|" that is not inside {{ }} or [[ ]]. */
function splitTop(text) {
  const out = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const two = text.slice(i, i + 2);
    if (two === "{{" || two === "[[") { depth++; i++; }
    else if (two === "}}" || two === "]]") { depth = Math.max(0, depth - 1); i++; }
    else if (text[i] === "|" && !depth) { out.push(text.slice(from, i)); from = i + 1; }
  }
  out.push(text.slice(from));
  return out;
}

const LIST_TEMPLATES = /^(unbulleted list|ubl|plainlist|plain list|flatlist|hlist|bulleted list|ublist)$/i;
const KEEP_TEMPLATES = /^(nowrap|small|lang)$/i;

/** Infobox value → its items as plain text: "{{ubl|[[Ōbu, Aichi]] (plant)|...}}" → ["Ōbu, Aichi (plant)", …]. */
export function infoboxItems(value) {
  let t = String(value || "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<ref[^>]*\/>/gi, "")
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n");
  // Innermost templates first, until none is left.
  for (let guard = 0; guard < 50 && /\{\{/.test(t); guard++) {
    t = t.replace(/\{\{([^{}]*)\}\}/g, (_, body) => {
      const [name, ...args] = splitTop(body).map((s) => s.trim());
      const values = args.filter((a) => !/^[a-z_ -]+=/i.test(a));
      if (LIST_TEMPLATES.test(name)) return "\n" + values.join("\n") + "\n";
      if (KEEP_TEMPLATES.test(name)) return values.at(-1) || "";
      return "";
    });
  }
  t = t
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/\[https?:\S+\s([^\]]*)\]/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/'{2,}/g, "")
    .replace(/&nbsp;/g, " ");
  return t
    .split(/\n|^\s*\*|\n\s*\*/)
    .map((s) => s.replace(/^\s*[*:]\s*/, "").replace(/\s+/g, " ").replace(/\s+([,;)])/g, "$1").trim())
    .filter((s) => s && s !== "*");
}

/** Fields of the first infobox in the wikitext: { production: [...], assembly: [...], … } (only the ones present). */
export function parseInfobox(wikitext) {
  const box = infoboxText(wikitext);
  if (!box) return {};
  const fields = {};
  for (const part of splitTop(box).slice(1)) {
    const at = part.indexOf("=");
    if (at < 0) continue;
    const key = part.slice(0, at).trim().toLowerCase();
    const items = infoboxItems(part.slice(at + 1));
    if (key && items.length) fields[key] = items;
  }
  return fields;
}

async function sectionInfobox(article, section) {
  const q = new URLSearchParams({ action: "parse", page: article, prop: "wikitext", section: String(section), format: "json", formatversion: "2", origin: "*", redirects: "1" });
  const data = await getJson(`https://en.wikipedia.org/w/api.php?${q.toString()}`);
  return parseInfobox(data.parse?.wikitext || "");
}

/**
 * Facts from the article's infoboxes: the lead one (production, body styles) and, when the
 * model year's generation has its own section, that one (assembly plants, model years).
 */
export async function fetchInfoboxFacts(article, generationSection = null) {
  const [lead, generation] = await Promise.all([
    sectionInfobox(article, 0),
    generationSection ? sectionInfobox(article, generationSection).catch(() => ({})) : Promise.resolve({}),
  ]);
  return { lead, generation };
}

/** Cover first, then the article photos closest to the model year. */
export function sortWithCover(list, coverName, model, year) {
  const cover = list.filter((p) => p.name === coverName);
  const rest = rankGalleryFiles(
    list.filter((p) => p.name !== coverName),
    model,
    year
  );
  return [...cover, ...rest];
}

/**
 * The whole gallery in one call: { article, photos } with the bundled cover first.
 * Throws only if Wikipedia cannot be reached and there is no cover either.
 */
export async function modelGallery({ brandName, model, year = null, cover = null, limit = 18 }) {
  const first = coverPhoto(cover);
  const article = cover?.article || (await findModelArticle(brandName, model));
  let photos = first ? [first] : [];
  if (article) {
    try {
      const more = await fetchArticlePhotos(article, model, year);
      const known = new Set(photos.map((p) => p.name));
      photos = sortWithCover([...photos, ...more.filter((p) => !known.has(p.name))], first?.name, model, year);
    } catch (err) {
      if (!first) throw err;
    }
  }
  return { article, photos: photos.slice(0, limit) };
}
