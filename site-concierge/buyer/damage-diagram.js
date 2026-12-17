// Top-down car diagram for a listing's body work, like the "painted / replaced parts"
// picture on used-car sites. Front of the car is at the top. Pure string output, no DOM.
import { PARTS, PART_LABELS, STATUS_LABELS } from "./damage.js";

// x, y, width, height of each of the 13 panels in a 100 x 200 box.
const SHAPES = {
  frontBumper: [26, 6, 48, 14, 6], hood: [28, 22, 44, 36, 4], roof: [32, 76, 36, 50, 4],
  trunk: [28, 144, 44, 30, 4], rearBumper: [26, 176, 48, 14, 6],
  fenderFL: [12, 26, 14, 36, 3], fenderFR: [74, 26, 14, 36, 3],
  doorFL: [12, 64, 14, 34, 3], doorFR: [74, 64, 14, 34, 3],
  doorRL: [12, 100, 14, 34, 3], doorRR: [74, 100, 14, 34, 3],
  quarterRL: [12, 136, 14, 36, 3], quarterRR: [74, 136, 14, 36, 3]
};

/**
 * @param {Record<string,"painted"|"replaced">} bodyWork parts that are not original
 * @param {string} label accessible name of the picture
 */
export function diagramSvg(bodyWork = {}, label = "Car body diagram") {
  const panels = PARTS.map(part => {
    const [x, y, w, h, r] = SHAPES[part];
    const status = bodyWork[part] || "original";
    const text = PART_LABELS[part] + ": " + (STATUS_LABELS[status] || "Original panel");
    return `<rect class="diagram-panel p-${status}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"><title>${text}</title></rect>`;
  }).join("");
  const wheels = [[7, 30], [88, 30], [7, 140], [88, 140]]
    .map(([x, y]) => `<rect class="diagram-wheel" x="${x}" y="${y}" width="5" height="20" rx="2"/>`).join("");
  return `<svg viewBox="0 0 100 196" role="img" aria-label="${label}" focusable="false">${wheels}` +
    `<polygon class="diagram-glass" points="30,60 70,60 66,74 34,74"/>` +
    `<polygon class="diagram-glass" points="34,128 66,128 70,142 30,142"/>${panels}</svg>`;
}

// "Repainted: Hood, Front bumper. Replaced: Front left fender." or "" when all panels are original.
export function bodyWorkText(bodyWork = {}) {
  const groups = Object.entries(STATUS_LABELS).map(([status, name]) => {
    const parts = PARTS.filter(part => bodyWork[part] === status).map(part => PART_LABELS[part]);
    return parts.length ? `${name}: ${parts.join(", ")}.` : "";
  });
  return groups.filter(Boolean).join(" ");
}
