// Which photo a sample listing shows. Commons has several photos of most models, named by model
// year (data/photos-by-year.js); each listing gets one close to its own year, and listings of one
// model take turns, so two of them rarely look the same. The photo is never of that exact car.

/** Years between a listing and a photo's model years; 0 inside them. */
export const yearGap = (year, [from, to]) => Math.max(0, from - year, year - to);

/**
 * Photo per listing of ONE model: the least used photo, where one model year of distance weighs
 * as much as two earlier uses. Photos over three years away only count when nothing is closer, and
 * over five years away never: such a listing is left out and shows the model's one photo.
 * The same input always gives the same result, so a listing keeps its photo on every page.
 * @returns {Map<string, Array>} listing id → row of YEAR_PHOTOS
 */
export function assignPhotos(cars, rows = []) {
  const out = new Map();
  if (!rows.length) return out;
  const used = new Map(rows.map((r) => [r, 0]));
  const order = [...cars].sort((a, b) => b.claimed.year - a.claimed.year || a.id.localeCompare(b.id));
  let last = null;
  for (const { id, claimed: { year } } of order) {
    const nearest = Math.min(...rows.map((r) => yearGap(year, r)));
    if (nearest > 5) continue;
    const reach = Math.max(3, nearest);
    const cost = (r) => used.get(r) + 2 * yearGap(year, r) + (r === last ? 0.5 : 0); // not twice in a row
    const best = rows.filter((r) => yearGap(year, r) <= reach).reduce((a, b) => (cost(b) < cost(a) ? b : a));
    used.set(best, used.get(best) + 1);
    out.set(id, best);
    last = best;
  }
  return out;
}

/** Image and credit of a YEAR_PHOTOS row, in the shape of App.photoFor(). */
export function yearPhoto([, , path, file, credit], credits) {
  const name = encodeURIComponent(file);
  const [author, license] = credits[credit];
  return {
    url: `https://upload.wikimedia.org/wikipedia/commons/thumb/${path}/${name}/330px-${name}`,
    author,
    license,
    fileUrl: `https://commons.wikimedia.org/wiki/File:${name}`,
  };
}
