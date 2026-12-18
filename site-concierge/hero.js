/**
 * Hero: elliptical podium showcase for the four body types, plus the brand showcase under it.
 * Plain DOM, no libraries.
 *
 * The cars stand on one ellipse (the orbit). Each car's tyre line is its anchor: hero.js moves
 * that anchor along the orbit, one transform per car per animation frame, so a turn travels on
 * the arc instead of sliding straight between fixed spots. Size, opacity and dimming follow the
 * car's depth on the orbit (front, side, back).
 *
 * Intro (about one second, nothing waits for it): the studio light, floor and headline come on
 * with the first paint (hero.css); when this module runs, the cars spin in along the orbit and
 * the front car lands on the podium (one ring pulse, then a light sweep over its body every few
 * seconds). Visitors who ask for reduced motion get the final scene.
 * This module is loaded async and does not import script.js, so the cars and their photos do
 * not wait for the research app; the brand panel loads script.js when it is opened.
 *
 * Car pictures: assets/suv.webp, sedan.webp, spor.webp and kompakt.webp, cropped tight to the
 * car by tools/build_hero_cars.py, so the bottom edge of every image is its tyre line. Until a
 * file loads, an original SVG silhouette is shown.
 *
 * To add a body type (for example pickups), add an entry to SEGMENTS with its own image and
 * silhouette; the orbit spaces any number of cars evenly.
 *
 * The agent on the stage: under the cars the agent types one line about the body type in front.
 * When someone writes to the Guide, the Guide sends the message here (the window event
 * AGENT_INTENT_EVENT); segmentForText matches it to a body type by keywords, the agent turns the
 * carousel to it and marks its pill "Agent". Choosing a body type yourself clears the mark.
 * When the Guide's reply suggests cars, AGENT_PICKS_EVENT brings them here: the agent turns to the
 * car's body type, chooses its brand and opens its sample listings under the brands.
 *
 * The Listings page uses the same stage with data-showcase="listings" on the root: there a brand
 * opens boxes with its sample listings of the body type in front instead of its models.
 */
import { BRANDS } from "./data/brands.js";

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

/**
 * Body types on the podium. catalogType is the NHTSA vPIC vehicle type used to list a
 * brand's models: NHTSA does not split cars into sedans, sports cars and compacts.
 * bodyStyles are the sample dealer's body styles, used on the Listings page.
 */
export const SEGMENTS = [
  {
    id: "suv",
    label: "SUV",
    agentLine: "Room for the family, the dog and the weekend bags. I'll check which years held up.",
    keywords: ["suv", "crossover", "family", "kids", "children", "baby", "dog", "camping", "snow", "off-road", "offroad",
      "tow", "towing", "road trip", "space", "seats", "7-seat", "seven", "awd", "4x4", "aile", "cocuk", "çocuk", "köpek", "kamp", "kar"],
    image: "./assets/suv.webp",
    silhouette: "suv",
    catalogType: "mpv",
    bodyStyles: ["SUV"],
    brands: [
      "Jeep", "Land Rover", "Rivian", "GMC", "Subaru", "Ford", "Toyota", "Volvo", "BMW", "Mercedes-Benz", "Audi",
      "Porsche", "Cadillac", "Lincoln", "Buick", "Chevrolet", "Honda", "Hyundai", "Kia", "Mazda", "Mitsubishi",
      "Nissan", "Lexus", "Acura", "Infiniti", "Genesis", "Tesla", "Volkswagen", "Alfa Romeo", "Jaguar", "Maserati",
    ],
  },
  {
    id: "sedan",
    label: "Sedan",
    agentLine: "Quiet, comfortable and easy on fuel. I'll read every recall before you sign.",
    keywords: ["sedan", "comfort", "comfortable", "quiet", "highway", "long drive", "long drives", "business", "work trips",
      "reliable", "reliability", "smooth", "konfor", "sessiz", "otoyol", "uzun yol"],
    image: "./assets/sedan.webp",
    silhouette: "sedan",
    catalogType: "car",
    bodyStyles: ["SEDAN", "WAGON"],
    brands: [
      "Mercedes-Benz", "BMW", "Audi", "Toyota", "Honda", "Lexus", "Tesla", "Lucid", "Polestar", "Genesis", "Volvo",
      "Hyundai", "Kia", "Mazda", "Acura", "Infiniti", "Volkswagen", "Chrysler", "Cadillac", "Nissan", "Subaru",
      "Alfa Romeo", "Jaguar", "Maserati", "Dodge", "Chevrolet",
    ],
  },
  {
    id: "spor",
    label: "Sports",
    agentLine: "Fast is fun. I'll show you which years spent more time at the dealer than on the road.",
    keywords: ["sport", "sports", "sporty", "fast", "speed", "fun", "performance", "track", "coupe", "convertible",
      "horsepower", "power", "exciting", "spor", "hızlı", "hizli", "eğlence", "eglence"],
    image: "./assets/spor.webp",
    silhouette: "sport",
    catalogType: "car",
    bodyStyles: ["COUPE", "CONVERTIBLE"],
    brands: [
      "Porsche", "Maserati", "Alfa Romeo", "Jaguar", "Dodge", "Chevrolet", "Ford", "BMW", "Audi", "Mercedes-Benz",
      "Lexus", "Nissan", "Subaru", "Toyota", "Acura", "Tesla", "Polestar",
    ],
  },
  {
    id: "kompakt",
    label: "Compact",
    agentLine: "Easy to park and cheap to run. I'll find the years with the fewest complaints.",
    keywords: ["compact", "small", "city", "commute", "commuting", "park", "parking", "hatchback", "first car", "student",
      "cheap", "budget", "economical", "mpg", "fuel", "şehir", "sehir", "küçük", "kucuk", "ilk araba", "ucuz", "ekonomik"],
    image: "./assets/kompakt.webp",
    silhouette: "compact",
    catalogType: "car",
    bodyStyles: ["HATCHBACK"],
    brands: [
      "MINI", "FIAT", "smart", "Volkswagen", "Honda", "Hyundai", "Kia", "Mazda", "Toyota", "Nissan", "Subaru",
      "Mitsubishi", "Chevrolet", "Ford", "Audi", "BMW", "Mercedes-Benz", "Volvo",
    ],
  },
  // A fifth body type only needs an entry here, for example:
  // { id: "pickup", label: "Pickup", image: "./assets/pickup.webp", silhouette: "suv", catalogType: "truck",
  //   brands: ["Ram", "Ford", "Chevrolet", "GMC", "Toyota", "Nissan", "Rivian", "Honda", "Jeep"] },
];

/** The Guide sends each message the visitor writes as this window event ({ detail: { text } }). */
export const AGENT_INTENT_EVENT = "yourownauto:agent-intent";

/** The Guide sends the cars it suggested as this event ({ detail: { picks, index, show } }), see showPicks(). */
export const AGENT_PICKS_EVENT = "yourownauto:agent-picks";
export const AGENT_PICKS_CLEAR_EVENT = "yourownauto:clear-picks";

export function heroPicksKey() {
  const path = (globalThis.location?.pathname || "/").replace(/\/index\.html$/, "/");
  return `carproof.hero.picks.v1:${path}`;
}

export function saveHeroPicks(picks, index) {
  try {
    if (Array.isArray(picks) && picks.length) {
      globalThis.sessionStorage?.setItem(heroPicksKey(), JSON.stringify({ picks, index }));
    }
  } catch {}
}

export function readHeroPicks() {
  try {
    const raw = globalThis.sessionStorage?.getItem(heroPicksKey());
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.picks) || !parsed.picks.length) return null;
    const index = Number.isInteger(parsed.index) ? Math.min(Math.max(0, parsed.index), parsed.picks.length - 1) : 0;
    return { picks: parsed.picks, index };
  } catch {
    return null;
  }
}

/** Typing speed of the agent line, in milliseconds per character. */
const TYPE_MS = 18;

/**
 * The body type a message asks for, by keywords (whole words or phrases, any case): the index in
 * SEGMENTS with the most matches, or -1 when nothing matches. Ties go to the earlier body type.
 */
export function segmentForText(text) {
  const words = ` ${String(text || "").toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, " ").replace(/\s+/g, " ")} `;
  let best = -1;
  let bestScore = 0;
  SEGMENTS.forEach((seg, i) => {
    const score = (seg.keywords || []).filter((k) => words.includes(` ${k} `) || words.includes(` ${k}s `)).length;
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  });
  return best;
}

/** The first `limit` listings, best first, showing every model once before a second one of any model. */
export function variedListings(sorted, limit = LISTING_BOXES) {
  const seen = new Map();
  return sorted
    .map((car, order) => {
      const round = seen.get(car.claimed.model) || 0;
      seen.set(car.claimed.model, round + 1);
      return { car, order, round };
    })
    .sort((a, b) => a.round - b.round || a.order - b.order)
    .slice(0, limit)
    .map((x) => x.car);
}

/** The listing search behind a car the Guide suggested: the same one it ran (sampleListings in buyer/networks.js). */
export function pickSearch({ make, model, filters: { price, drive, year, fuel } = {} }) {
  return {
    make, model, maxDamage: "minor", sort: "recommended", limit: LISTING_BOXES,
    ...(price ? { maxPrice: Number(price) } : {}),
    ...(drive ? { drivetrain: drive } : {}),
    ...(fuel ? { fuel } : {}),
    ...(year ? { minYear: Number(year), maxYear: Number(year) } : {}),
  };
}

/** Podium slot for a car `offset` places after the active one: 0 front, 2 right, 1 left, 3 far. */
export function slotFor(offset, count) {
  if (offset === 0) return 0;
  if (offset === 1) return 2;
  if (offset === count - 1) return 1;
  return 3;
}

// ---------------------------------------------------------------------------
// Orbit
// ---------------------------------------------------------------------------

/**
 * Orbit shape and the look of a car at the back, side and front of it.
 * rx: half width of the orbit, in car widths. ry: half depth, in stage heights (how far the
 * tyre line rises from the front of the orbit to its middle). The front tyre line itself is
 * --ground in hero.css.
 */
export const ORBIT = {
  wide: {
    rx: 0.66,
    ry: 0.24,
    scale: [0.46, 0.64, 1.06],
    opacity: [0.5, 0.8, 1],
    brightness: [0.42, 0.55, 1],
    saturate: [0.4, 0.7, 1],
  },
  // Below 768px: one car on the podium, the neighbours peek in from the edges, the back one is hidden.
  narrow: {
    rx: 0.74,
    ry: 0.07,
    scale: [0.4, 0.5, 1],
    opacity: [0, 0.35, 1],
    brightness: [0.42, 0.55, 1],
    saturate: [0.4, 0.7, 1],
  },
};

const TURN_MS = 760; // one place
const TURN_STEP_MS = 200; // each extra place in the same turn
const INTRO_MS = 1050;
// Places the carousel turns while the cars come in. Under half a place, so the front car is the
// largest one from the first frame and lands on the podium; more would show the previous car in front first.
const INTRO_SPIN = 0.45;
const LISTING_BOXES = 12; // sample listings a brand opens
const IMAGE_WAIT_MS = 600; // longest wait for the front photo before the intro starts anyway

const easeOutCubic = (t) => 1 - (1 - t) ** 3;
const easeOutQuart = (t) => 1 - (1 - t) ** 4;

/**
 * Where a car stands when it is `offset` places after the front car (fractions allowed while
 * turning). x is in car widths (+ right), y in stage heights (0 = front tyre line, negative =
 * further back), depth 1 at the front and 0 at the back.
 */
export function orbitPose(offset, count, layout) {
  const angle = (offset / count) * Math.PI * 2;
  const depth = (1 + Math.cos(angle)) / 2;
  const at = ([back, side, front]) =>
    depth >= 0.5 ? side + (front - side) * (depth - 0.5) * 2 : back + (side - back) * depth * 2;
  return {
    x: Math.sin(angle) * layout.rx,
    y: -(1 - Math.cos(angle)) * layout.ry,
    depth,
    scale: at(layout.scale),
    opacity: at(layout.opacity),
    brightness: at(layout.brightness),
    saturate: at(layout.saturate),
  };
}

// ---------------------------------------------------------------------------
// Original SVG silhouettes (side view, facing right), used until the WebP files exist
// ---------------------------------------------------------------------------

const SHAPES = {
  suv: {
    body: "M30 118 L30 88 Q34 74 52 70 L110 66 L150 36 Q156 32 166 32 L300 32 Q312 32 320 40 L350 66 Q372 70 378 84 L380 112 Q380 118 372 118 Z",
    windows: ["M122 66 L156 40 L222 40 L222 66 Z", "M230 40 L298 40 Q306 40 312 46 L334 66 L230 66 Z"],
    rails: "M168 28 L296 28",
    drl: "M354 74 L376 82",
    tail: "M32 80 L32 94",
    wheels: [[95, 118, 25], [308, 118, 25]],
  },
  sedan: {
    body: "M24 116 L26 94 Q30 84 48 80 L120 74 Q160 40 206 38 Q262 38 300 62 L352 74 Q378 80 380 96 L380 110 Q380 116 372 116 Z",
    windows: ["M134 74 Q166 50 204 46 L208 46 L208 74 Z", "M216 46 Q254 48 286 70 L216 74 Z"],
    drl: "M356 80 L378 88",
    tail: "M28 88 L28 98",
    wheels: [[92, 117, 23], [312, 117, 23]],
  },
  sport: {
    body: "M20 114 L22 100 Q26 92 60 86 L140 80 Q190 56 230 54 Q270 56 300 74 L360 86 Q384 92 384 104 L382 112 Q380 116 370 116 Z",
    windows: ["M170 80 Q200 63 232 62 Q258 64 282 80 Z"],
    intake: "M232 92 L264 92 L256 101 L238 101 Z",
    drl: "M360 90 L382 98",
    tail: "M24 98 L24 106",
    wheels: [[86, 116, 22], [318, 116, 22]],
  },
  compact: {
    body: "M50 116 L50 92 Q52 80 70 76 L118 72 L150 42 Q156 36 168 36 L278 36 Q290 38 300 56 L340 72 Q362 76 366 90 L366 110 Q366 116 358 116 Z",
    windows: ["M128 72 L156 46 L214 46 L214 72 Z", "M222 46 L276 46 Q284 48 290 60 L298 72 L222 72 Z"],
    spoiler: "M140 36 L176 34",
    drl: "M342 78 L362 86",
    tail: "M52 84 L52 96",
    wheels: [[106, 117, 22], [298, 117, 22]],
  },
};

function silhouetteSvg(kind, uid) {
  const s = SHAPES[kind] || SHAPES.suv;
  const wheel = ([x, y, r]) => {
    const spokes = Array.from({ length: 6 }, (_, i) => {
      const a = (i * Math.PI) / 3;
      return `<line x1="${x}" y1="${y}" x2="${(x + Math.cos(a) * r * 0.72).toFixed(1)}" y2="${(y + Math.sin(a) * r * 0.72).toFixed(1)}"/>`;
    }).join("");
    return (
      `<circle cx="${x}" cy="${y - 2}" r="${r + 5}" fill="#0b0f17"/>` +
      `<circle cx="${x}" cy="${y}" r="${r}" fill="#1b2230" stroke="#3a4658" stroke-width="3"/>` +
      `<circle cx="${x}" cy="${y}" r="${r * 0.72}" fill="url(#rim-${uid})"/>` +
      `<g stroke="#0e131c" stroke-width="3" stroke-linecap="round">${spokes}</g>` +
      `<circle cx="${x}" cy="${y}" r="${r * 0.16}" fill="#2b3442"/>`
    );
  };
  // The view box ends at the tyres, so the silhouette stands on the same ground line as the photos.
  return `<svg class="car-silhouette" viewBox="0 24 400 122" preserveAspectRatio="xMidYMax meet" aria-hidden="true" focusable="false">
  <defs>
    <linearGradient id="paint-${uid}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#9aa6b6"/><stop offset="0.45" stop-color="#5b6677"/><stop offset="1" stop-color="#262d39"/>
    </linearGradient>
    <linearGradient id="glass-${uid}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#1e2a3a"/><stop offset="1" stop-color="#0a0f18"/>
    </linearGradient>
    <radialGradient id="rim-${uid}"><stop offset="0" stop-color="#4a5566"/><stop offset="1" stop-color="#202733"/></radialGradient>
  </defs>
  <path d="${s.body}" fill="url(#paint-${uid})" stroke="var(--accent-glow)" stroke-opacity="0.55" stroke-width="1.4"/>
  ${s.windows.map((d) => `<path d="${d}" fill="url(#glass-${uid})" stroke="var(--accent-glow)" stroke-opacity="0.25" stroke-width="1"/>`).join("")}
  ${s.rails ? `<path d="${s.rails}" stroke="#2a3240" stroke-width="3" stroke-linecap="round"/>` : ""}
  ${s.spoiler ? `<path d="${s.spoiler}" stroke="#2a3240" stroke-width="4" stroke-linecap="round"/>` : ""}
  ${s.intake ? `<path d="${s.intake}" fill="#0e131c"/>` : ""}
  <path d="${s.body}" fill="none" stroke="#ffffff" stroke-opacity="0.08" stroke-width="6" transform="translate(0 -3)"/>
  <path class="car-drl" d="${s.drl}" stroke="#e8fbff" stroke-width="3.5" stroke-linecap="round"/>
  <path d="${s.tail}" stroke="#f43f5e" stroke-opacity="0.7" stroke-width="3" stroke-linecap="round"/>
  ${s.wheels.map(wheel).join("")}
</svg>`;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export class HeroShowcase {
  constructor(root) {
    this.root = root;
    this.forListings = root.dataset.showcase === "listings";
    this.stage = root.querySelector("#podium-stage");
    this.pills = root.querySelector("#segment-pills");
    this.brandList = root.querySelector("#hero-brand-list");
    this.brandSearch = root.querySelector("#hero-brand-search");
    this.brandHeading = root.querySelector("#hero-brands-heading");
    this.panel = root.querySelector("#hero-brand-panel");
    this.live = root.querySelector("#podium-live");
    this.agentLine = root.querySelector("#hero-agent");
    this.agentText = this.agentLine?.querySelector(".hero-agent-text");
    this.agentPick = -1; // the body type the agent chose, until the visitor chooses one
    this.typing = 0;
    this.active = 0;
    this.rot = 0; // carousel position in places, fractional while turning
    this.target = 0; // where the current turn ends (not wrapped, so turns take the short way)
    this.frame = 0;
    this.turned = false; // the visitor has turned the carousel
    this.query = "";
    this.selectedBrand = null;
    this.agentBrand = null; // the brand of the agent's pick on show
    this.pickToken = null; // the latest showPicks() call; cleared when the visitor chooses
    this.listings = null; // Map: brand → its sample listings, on the Listings page once they load
    this.brandsByName = new Map(BRANDS.map((b) => [b.name.toLowerCase(), b]));
    this.cars = [];
    this.pillButtons = [];
    this.reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    this.narrow = window.matchMedia?.("(max-width: 767px)");
  }

  init() {
    const intro = !this.reducedMotion && this.inView();
    if (intro) this.root.classList.add("is-intro-wait");
    this.buildStage();
    this.buildPills();
    this.place();
    this.measure();
    this.render();
    this.renderBrands();
    if (this.forListings) void this.loadListings();
    this.bindStage();
    this.bindParallax();
    this.brandSearch?.addEventListener("input", () => {
      this.query = this.brandSearch.value.trim().toLowerCase();
      this.renderBrands();
    });
    if (typeof ResizeObserver === "function") {
      new ResizeObserver(() => {
        this.measure();
        this.render();
      }).observe(this.stage);
    }
    this.narrow?.addEventListener?.("change", () => {
      this.measure();
      this.render();
    });
    window.addEventListener(AGENT_INTENT_EVENT, (event) => this.agentSelect(event.detail?.text));
    window.addEventListener(AGENT_PICKS_EVENT, ({ detail }) => void this.showPicks(detail?.picks, detail?.index, detail?.show));
    window.addEventListener(AGENT_PICKS_CLEAR_EVENT, () => {
      this.clearPick();
      if (this.panel) this.panel.hidden = true;
      this.renderBrands();
    });
    const restored = readHeroPicks();
    if (restored) void this.showPicks(restored.picks, restored.index, false);
    if (intro) void this.playIntro().then(() => setTimeout(() => { if (!this.agentBrand) this.say(); }, 500));
    else {
      this.settle(false);
      if (!this.agentBrand) this.say();
    }
  }

  /** The agent types its line about the body type in front, quickly, one character at a time. */
  say(line = this.segment.agentLine || "") {
    if (!this.agentText) return;
    clearTimeout(this.typing);
    if (this.reducedMotion) {
      this.agentText.textContent = line;
      this.agentLine.classList.remove("is-typing");
      return;
    }
    let shown = 0;
    this.agentLine.classList.add("is-typing");
    const step = () => {
      shown += 1;
      this.agentText.textContent = line.slice(0, shown);
      if (shown < line.length) this.typing = setTimeout(step, TYPE_MS);
      else this.typing = setTimeout(() => this.agentLine.classList.remove("is-typing"), 1200);
    };
    step();
  }

  /** A message to the Guide: the agent turns the carousel to the body type it asks for. */
  agentSelect(text) {
    const index = segmentForText(text);
    if (index < 0) return;
    if (index === this.active) {
      this.agentPick = index;
      this.place();
      this.say();
    } else {
      this.select(index, { byAgent: true });
    }
    if (this.live) this.live.textContent = `Agent chose ${this.segment.label}. ${this.segment.agentLine}`;
  }

  get segment() {
    return SEGMENTS[this.active];
  }

  inView() {
    const r = this.root.getBoundingClientRect();
    return r.bottom > 0 && r.top < window.innerHeight;
  }

  buildStage() {
    const layer = this.stage.querySelector(".podium-cars");
    SEGMENTS.forEach((seg, i) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "podium-car";
      btn.dataset.segment = seg.id;
      const shadow = document.createElement("span");
      shadow.className = "car-shadow";
      const inner = document.createElement("span");
      inner.className = "car-inner";
      inner.innerHTML = silhouetteSvg(seg.silhouette, seg.id);
      const img = new Image();
      img.className = "car-photo";
      img.alt = "";
      img.decoding = "async";
      // The front car is the largest thing on the page: fetch it first (index.html preloads it too).
      img.fetchPriority = i === this.active ? "high" : "low";
      img.addEventListener("load", () => inner.classList.add("has-photo"));
      img.addEventListener("error", () => img.remove());
      img.src = seg.image;
      // Studio light sweep over the body, masked by the car photo itself (see .car-sheen in hero.css).
      const sheen = document.createElement("span");
      sheen.className = "car-sheen";
      sheen.style.setProperty("--car-mask", `url("${seg.image}")`);
      inner.append(img, sheen);
      btn.append(shadow, inner);
      btn.addEventListener("click", () => this.select(i));
      layer.append(btn);
      this.cars.push(btn);
    });
  }

  /** Read the sizes the orbit is drawn in: car width (CSS) and stage height. */
  measure() {
    this.layout = this.narrow?.matches ? ORBIT.narrow : ORBIT.wide;
    this.carWidth = this.cars[0]?.offsetWidth || 0;
    this.stageHeight = this.stage.clientHeight || 0;
  }

  /** Draw every car at its place on the orbit for the current carousel position. */
  render() {
    const n = SEGMENTS.length;
    this.cars.forEach((car, i) => {
      const p = orbitPose(i - this.rot, n, this.layout);
      const x = (p.x * this.carWidth).toFixed(1);
      const y = (p.y * this.stageHeight).toFixed(1);
      car.style.transform = `translate(-50%, -100%) translate3d(${x}px, ${y}px, 0) scale(${p.scale.toFixed(4)})`;
      car.style.zIndex = String(10 + Math.round(p.depth * 100));
      car.style.visibility = p.opacity < 0.01 ? "hidden" : "";
      car.style.setProperty("--car-o", p.opacity.toFixed(3));
      car.style.setProperty("--car-b", p.brightness.toFixed(3));
      car.style.setProperty("--car-s", p.saturate.toFixed(3));
    });
  }

  /** Animate the carousel to `target`; a new turn starts from wherever the last one is. */
  turnTo(target, duration, ease = easeOutCubic) {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    if (this.reducedMotion || !duration) {
      this.rot = target;
      this.render();
      this.settle(false);
      return;
    }
    const from = this.rot;
    const start = performance.now();
    this.stage.classList.add("is-turning");
    this.cars.forEach((car) => car.classList.remove("is-idle"));
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      this.rot = from + (target - from) * ease(t);
      this.render();
      if (t < 1) {
        this.frame = requestAnimationFrame(step);
      } else {
        this.frame = 0;
        this.settle(true);
      }
    };
    this.frame = requestAnimationFrame(step);
  }

  /**
   * A car has arrived in front: the podium ring pulses once and the light starts to sweep over it.
   * The car itself stands still: a slow float of a few pixels makes a sharp photo flicker between
   * crisp and soft at every pixel it crosses, which reads as stutter however smoothly it is drawn.
   */
  settle(landed) {
    this.stage.classList.remove("is-turning");
    if (this.reducedMotion) return;
    this.cars.forEach((car, i) => car.classList.toggle("is-idle", i === this.active));
    if (!landed) return;
    this.stage.classList.remove("is-landed");
    void this.stage.offsetWidth; // restart the ring animation
    this.stage.classList.add("is-landed");
  }

  /** The cars spin in along the orbit once the front photo is ready (or after IMAGE_WAIT_MS). */
  async playIntro() {
    const photo = this.cars[this.active].querySelector(".car-photo");
    await Promise.race([
      photo?.decode?.().catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, IMAGE_WAIT_MS)),
    ]);
    this.root.classList.remove("is-intro-wait");
    if (this.turned) return; // the visitor already turned the carousel: no spin over it
    this.root.classList.add("is-intro");
    this.rot = this.target - INTRO_SPIN;
    this.render();
    this.turnTo(this.target, INTRO_MS, easeOutQuart);
  }

  buildPills() {
    SEGMENTS.forEach((seg, i) => {
      const pill = document.createElement("button");
      pill.type = "button";
      pill.className = "segment-pill";
      pill.textContent = seg.label;
      pill.addEventListener("click", () => this.select(i));
      this.pills.append(pill);
      this.pillButtons.push(pill);
    });
  }

  /** Labels, focus order and pill state for the active body type (the orbit draws the positions). */
  place() {
    const n = SEGMENTS.length;
    this.cars.forEach((car, i) => {
      const slot = slotFor((i - this.active + n) % n, n);
      car.dataset.slot = String(slot);
      const seg = SEGMENTS[i];
      const isActive = slot === 0;
      car.classList.toggle("is-active", isActive);
      car.setAttribute("aria-label", isActive ? `${seg.label} (shown)` : `Show ${seg.label}`);
      car.setAttribute("aria-pressed", String(isActive));
      car.tabIndex = slot === 3 ? -1 : 0;
    });
    this.pillButtons.forEach((pill, i) => {
      pill.setAttribute("aria-pressed", String(i === this.active));
      pill.classList.toggle("is-agent-pick", i === this.agentPick);
    });
    this.root.dataset.segment = this.segment.id;
  }

  select(index, { byAgent = false } = {}) {
    const n = SEGMENTS.length;
    const next = ((index % n) + n) % n;
    if (next === this.active) return;
    this.agentPick = byAgent ? next : -1;
    // Turn the short way round: a car two places away on a four-car orbit turns forward.
    let places = (next - this.active + n) % n;
    if (places > n / 2) places -= n;
    this.active = next;
    this.target += places;
    this.turned = true;
    this.clearPick();
    this.place();
    this.renderBrands();
    this.turnTo(this.target, TURN_MS + (Math.abs(places) - 1) * TURN_STEP_MS);
    if (this.live) this.live.textContent = `${this.segment.label} selected. ${this.visibleBrands().length} brands.`;
    this.say();
  }

  rotate(step) {
    this.select(this.active + step);
  }

  bindStage() {
    this.stage.addEventListener("keydown", (event) => {
      if (event.key === "ArrowRight") {
        event.preventDefault();
        this.rotate(1);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        this.rotate(-1);
      }
    });
    let startX = null;
    let startY = null;
    this.stage.addEventListener(
      "touchstart",
      (event) => {
        startX = event.touches[0].clientX;
        startY = event.touches[0].clientY;
      },
      { passive: true }
    );
    this.stage.addEventListener(
      "touchend",
      (event) => {
        if (startX === null) return;
        const dx = event.changedTouches[0].clientX - startX;
        const dy = event.changedTouches[0].clientY - startY;
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) this.rotate(dx < 0 ? 1 : -1);
        startX = null;
      },
      { passive: true }
    );
  }

  /** Light mouse parallax for the floor grid and the light, one write per animation frame. */
  bindParallax() {
    if (this.reducedMotion || !window.matchMedia?.("(pointer: fine)").matches) return;
    let target = { x: 0, y: 0 };
    let frame = 0;
    const apply = () => {
      frame = 0;
      this.root.style.setProperty("--px", target.x.toFixed(3));
      this.root.style.setProperty("--py", target.y.toFixed(3));
    };
    this.stage.addEventListener("pointermove", (event) => {
      const r = this.stage.getBoundingClientRect();
      target = { x: (event.clientX - r.left) / r.width - 0.5, y: (event.clientY - r.top) / r.height - 0.5 };
      if (!frame) frame = requestAnimationFrame(apply);
    });
    this.stage.addEventListener("pointerleave", () => {
      target = { x: 0, y: 0 };
      if (!frame) frame = requestAnimationFrame(apply);
    });
  }

  // -------------------------------------------------------------------------
  // Brand showcase
  // -------------------------------------------------------------------------

  /** Listings page: the dealer's cars are generated once, after the stage is on screen. */
  async loadListings() {
    const { buyerCars } = await import("./buyer/demo.js");
    this.listings = Map.groupBy(buyerCars, (c) => c.claimed.make.toLowerCase());
    this.renderBrands();
  }

  /** A brand's sample listings of the body type in front. */
  listingsOf(brand) {
    return (this.listings?.get(brand.name.toLowerCase()) || []).filter((c) => this.segment.bodyStyles.includes(c.bodyStyle));
  }

  visibleBrands() {
    if (this.listings) {
      return BRANDS.filter((b) => (!this.query || b.name.toLowerCase().includes(this.query)) && this.listingsOf(b).length)
        .sort((a, b) => a.name.localeCompare(b.name));
    }
    const names = new Set([...this.segment.brands, ...(this.agentBrand ? [this.agentBrand.name] : [])]);
    return [...names]
      .map((name) => this.brandsByName.get(name.toLowerCase()))
      .filter((b) => b && (!this.query || b.name.toLowerCase().includes(this.query)))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  renderBrands() {
    const seg = this.segment;
    if (this.brandHeading) this.brandHeading.textContent = this.forListings ? `${seg.label} listings by brand` : `Brands with ${seg.label === "SUV" ? "SUVs" : `${seg.label.toLowerCase()} cars`}`;
    const brands = this.visibleBrands();
    if (!brands.length) {
      const empty = document.createElement("p");
      empty.className = "hero-empty";
      empty.textContent = `No ${seg.label} brand matches "${this.query}".`;
      this.brandList.replaceChildren(empty);
    } else {
      this.brandList.replaceChildren(
        ...brands.map((b, i) => {
          const chip = document.createElement("button");
          chip.type = "button";
          chip.className = "hero-brand";
          chip.style.setProperty("--i", String(Math.min(i, 30)));
          chip.setAttribute("aria-pressed", String(this.selectedBrand === b.make));
          chip.classList.toggle("is-agent-pick", this.agentBrand === b);
          if (b.logoUrl) {
            const img = document.createElement("img");
            img.src = b.logoUrl;
            img.alt = "";
            img.width = 22;
            img.height = 22;
            chip.append(img);
          } else {
            const badge = document.createElement("span");
            badge.className = "hero-initials";
            badge.textContent = b.initials;
            chip.append(badge);
          }
          chip.append(document.createTextNode(b.name));
          if (this.listings) {
            const count = document.createElement("span");
            count.className = "hero-brand-count";
            count.textContent = this.listingsOf(b).length.toLocaleString("en-US");
            chip.append(count);
            chip.setAttribute("aria-label", `${b.name}, ${count.textContent} listings`);
          }
          chip.addEventListener("click", () => (this.forListings ? this.openListings(b) : this.openBrand(b)));
          return chip;
        })
      );
    }
    if (!this.selectedBrand) this.panel.hidden = true;
  }

  /** Nothing is open under the brands any more, and a pick still loading no longer opens. */
  clearPick() {
    this.pickToken = null;
    if (this.agentBrand) this.say(); // the line no longer names the pick
    this.agentBrand = null;
    this.selectedBrand = null;
    try { globalThis.sessionStorage?.removeItem(heroPicksKey()); } catch {}
  }

  panelHead(text) {
    const head = document.createElement("div");
    head.className = "hero-panel-head";
    const title = document.createElement("h3");
    title.textContent = text;
    const close = document.createElement("button");
    close.type = "button";
    close.className = "hero-panel-close";
    close.setAttribute("aria-label", "Close");
    close.textContent = "×";
    close.addEventListener("click", () => {
      this.clearPick();
      this.renderBrands();
    });
    head.append(title, close);
    return head;
  }

  /** The boxes open under the brand list: bring their top into view unless it is already high on the screen. */
  revealPanel() {
    const top = this.panel.getBoundingClientRect().top;
    if (top > 56 && top < window.innerHeight * 0.55) return; // 56px: the top bar
    this.panel.scrollIntoView({ block: "start", behavior: this.reducedMotion ? "auto" : "smooth" });
  }

  /** Small boxes, one per sample listing; chosen is the one the agent picked. */
  listingBoxes(cars, { listingTitle, listingUrl, miles, money, photoOf, recordOf, recordText, agentTag }, chosen = null) {
    const grid = document.createElement("div");
    grid.className = "hero-models";
    for (const c of cars) {
      const card = document.createElement("a");
      card.className = "hero-model hero-listing";
      card.href = listingUrl(c);
      if (c === chosen) {
        card.classList.add("is-agent-choice");
        card.append(agentTag());
      }
      const photo = photoOf(c);
      if (photo) {
        const img = document.createElement("img");
        img.src = photo.url;
        img.alt = "";
        img.title = `Photo: ${photo.author}, ${photo.license}`;
        img.loading = "lazy";
        img.addEventListener("error", () => img.remove());
        card.append(img);
      }
      const name = document.createElement("strong");
      name.textContent = listingTitle(c);
      const price = document.createElement("b");
      price.textContent = money(c.askingPrice);
      const facts = document.createElement("span");
      facts.textContent = `${miles(c.mileage)} · ${c.city}`;
      card.append(name, price, facts);
      const record = recordOf(c);
      if (record) {
        const line = document.createElement("span");
        line.className = "hero-listing-record";
        line.textContent = recordText(record);
        line.title = `NHTSA records of every ${c.claimed.year} ${c.claimed.make} ${c.claimed.model}, not of this car`;
        card.append(line);
      }
      grid.append(card);
    }
    return grid;
  }

  /**
   * The Guide suggested cars: turn to the body type of one of them, choose its brand and open its
   * sample listings, with the filters the Guide used (budget, AWD, no or minor damage).
   * picks: [{ make, model, filters }], the suggestions that have listings. show: scroll to the boxes.
   */
  async showPicks(picks, index = 0, show = true) {
    const pick = picks?.[index];
    const brand = this.brandsByName.get(String(pick?.make || "").toLowerCase());
    if (!brand) return;
    const token = (this.pickToken = {});
    const [cardModule, { searchListings }, { buyerCars, carById }] =
      await Promise.all([import("./listing-card.js"), import("./listing-search.js"), import("./buyer/demo.js")]);
    await cardModule.loadListingData();
    const { price, drive, year, fuel } = pick.filters || {};
    const found = searchListings(pickSearch(pick), buyerCars, cardModule.recordOf);
    // The listing the agent chose comes first, outlined.
    const chosen = carById.get(found.pick?.id);
    const cars = [...new Set([chosen, ...found.results.map((r) => carById.get(r.id))])].filter(Boolean).slice(0, LISTING_BOXES);
    // A newer reply, or the visitor's own choice of a brand or body type, came first.
    if (this.pickToken !== token || !chosen) return;

    // Pickups and minivans have no car on the stage: the stage stays as it is.
    const type = SEGMENTS.findIndex((s) => s.bodyStyles.includes(cars[0].bodyStyle));
    if (type >= 0 && type !== this.active) this.select(type, { byAgent: true });
    else if (type >= 0) {
      this.agentPick = type;
      this.place();
    }
    this.pickToken = token;
    this.query = "";
    if (this.brandSearch) this.brandSearch.value = "";
    this.selectedBrand = brand.make;
    this.agentBrand = brand;
    saveHeroPicks(picks, index);
    this.renderBrands();
    const name = `${chosen.claimed.year} ${pick.make} ${pick.model}`;
    const asking = cardModule.money(chosen.askingPrice);
    const count = `${found.total.toLocaleString("en-US")} sample listing${found.total === 1 ? "" : "s"}`;
    this.say(`I'd start with this ${name} at ${asking}.`);
    if (this.live) this.live.textContent = `Agent chose the ${name} at ${asking}. It comes first under the brands.`;

    const tabs = document.createElement("div");
    tabs.className = "hero-picks";
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", "Cars the agent suggested");
    picks.forEach((p, i) => {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "segment-pill";
      tab.textContent = `${p.make} ${p.model}`;
      tab.setAttribute("aria-pressed", String(i === index));
      tab.addEventListener("click", () => i !== index && void this.showPicks(picks, i));
      tabs.append(tab);
    });
    const note = document.createElement("p");
    note.className = "hero-panel-note";
    const needs = [price && `up to $${Number(price).toLocaleString("en-US")}`, drive, year && `model year ${year}`, "no or minor damage"].filter(Boolean);
    const why = document.createElement("strong");
    why.textContent = `Chosen from ${count}: ${found.pick.reasons.join(", ")}. `;
    const { nhtsa, insteadOf } = found.pick;
    const facts = [
      insteadOf?.compared.length && `Compared with the ${insteadOf.year} at ${cardModule.money(insteadOf.price)}: ${insteadOf.compared.join(", ")}.`,
      nhtsa && `NHTSA on every ${nhtsa.modelYear} ${pick.model}: ${cardModule.recordText(cardModule.recordOf(chosen))}.`,
    ].filter(Boolean).join(" ");
    note.append(why, facts && `${facts} `, `Matched to your needs: ${needs.join(", ")}. Synthetic listings; NHTSA counts and photos are of the model, not the exact car.`);

    const links = document.createElement("p");
    links.className = "hero-panel-links";
    const all = document.createElement("a");
    all.className = "hero-panel-all";
    const filters = { ...pick.filters, pick: chosen.id };
    all.href = "./listings.html?" + new URLSearchParams(filters);
    all.textContent = `See all ${count.replace("sample ", "")} →`;
    if (this.forListings) {
      all.addEventListener("click", (event) => {
        event.preventDefault();
        window.dispatchEvent(new CustomEvent("yourownauto:show-listings", { detail: filters }));
      });
    }
    const research = document.createElement("a");
    research.className = "hero-panel-all";
    research.href = "./model.html?" + new URLSearchParams({ make: brand.make, model: pick.model, ...(year ? { year } : {}) });
    research.textContent = `Recalls and specs of the ${pick.model} →`;
    links.append(all, research);

    this.panel.hidden = false;
    this.panel.replaceChildren(this.panelHead(`Agent’s pick · ${name} · ${asking}`), ...(picks.length > 1 ? [tabs] : []), note, this.listingBoxes(cars, cardModule, chosen), links);
    if (show) this.revealPanel();
  }

  /** Listings page: a brand opens small boxes with its sample listings of this body type. */
  async openListings(brand) {
    this.clearPick();
    this.selectedBrand = brand.make;
    this.renderBrands();
    const seg = this.segment;
    const [cardModule, { byRecommended }] = await Promise.all([import("./listing-card.js"), import("./listing-search.js")]);
    await cardModule.loadListingData();
    // Another brand or body type was chosen while the photos loaded.
    if (this.selectedBrand !== brand.make || this.agentBrand || this.segment !== seg) return;
    const cars = this.listingsOf(brand).sort(byRecommended);

    const note = document.createElement("p");
    note.className = "hero-panel-note";
    note.textContent = "Newer cars with fewer miles first. Synthetic sample listings; NHTSA counts and photos are of the model, not the exact car.";

    const grid = this.listingBoxes(variedListings(cars), cardModule);

    const all = document.createElement("button");
    all.type = "button";
    all.className = "hero-panel-all";
    all.textContent = `See all ${cars.length.toLocaleString("en-US")} ${brand.name} ${seg.label} listings →`;
    all.addEventListener("click", () => {
      window.dispatchEvent(new CustomEvent("yourownauto:show-listings", { detail: { make: cars[0].claimed.make, type: seg.bodyStyles.join(",") } }));
    });

    this.panel.hidden = false;
    this.panel.replaceChildren(this.panelHead(`${brand.name} · ${seg.label} listings`), note, grid, all);
    this.revealPanel();
  }

  async openBrand(brand) {
    this.clearPick();
    this.selectedBrand = brand.make;
    this.renderBrands();
    const seg = this.segment;
    // The research app loads in parallel with the hero; the panel is the first place that needs it.
    const { App, modelPageUrl } = await import("./script.js");
    if (this.selectedBrand !== brand.make || this.agentBrand || this.segment !== seg) return;
    const page = App.page;
    const res = page.listAllModels({ make: brand.make, type: seg.catalogType, current: true, limit: 12 });
    const panel = this.panel;
    panel.hidden = false;

    const head = this.panelHead(`${brand.name} · ${seg.label}`);

    const note = document.createElement("p");
    note.className = "hero-panel-note";
    note.textContent =
      seg.catalogType === "car"
        ? `Current ${brand.name} cars. NHTSA lists sedans, sports cars and compacts together as cars.`
        : `Current ${brand.name} SUVs and vans.`;

    const grid = document.createElement("div");
    grid.className = "hero-models";
    if (res.ok && res.models.length) {
      await page.loadPhotos();
      for (const m of res.models) {
        const card = document.createElement("a");
        card.className = "hero-model";
        card.href = modelPageUrl(m.make, m.model);
        const photo = page.photoFor(m.make, m.model);
        if (photo) {
          const img = document.createElement("img");
          img.src = photo.url;
          img.alt = "";
          img.loading = "lazy";
          img.addEventListener("error", () => img.remove());
          card.append(img);
        }
        const name = document.createElement("strong");
        name.textContent = m.model;
        const years = document.createElement("span");
        years.textContent = `Open model · ${m.lastYear}`;
        card.append(name, years);
        grid.append(card);
      }
    } else {
      const empty = document.createElement("p");
      empty.className = "hero-empty";
      empty.textContent = `NHTSA lists no current ${brand.name} ${seg.catalogType === "car" ? "cars" : "SUVs"}.`;
      grid.append(empty);
    }

    const all = document.createElement("button");
    all.type = "button";
    all.className = "hero-panel-all";
    all.textContent = `See all ${brand.name} models →`;
    all.addEventListener("click", () => {
      page.openAllModels({ make: brand.make, type: seg.catalogType });
      document.getElementById("view-models")?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    });

    panel.replaceChildren(head, note, grid, all);
    this.revealPanel();
  }
}

// Start in the browser only (tests import this module for its data and helpers).
if (typeof window !== "undefined") {
  const root = document.getElementById("hero");
  if (root?.querySelector?.("#podium-stage")) new HeroShowcase(root).init();
}
