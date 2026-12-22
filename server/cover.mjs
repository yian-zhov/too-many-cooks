import { THEME } from "../public/place.js";

// What can be told of a piece from its code alone: what it draws, and whether anything behind it can still be seen.
const SCENERY = { sky: "sky|天空", clouds: "clouds?|云", ground: "ground|地面", sun: "sun|太阳", moon: "moon|月亮", stars: "stars?|星", water: "water|sea|ocean|海", trees: "trees?|树", grass: "grass|草", mountains: "mountains?|山", snow: "snow|雪", rain: "rain|雨" };
const found = (code) => Object.entries(SCENERY).filter(([, words]) => new RegExp(words.split("|").map((w) => (/^[a-z]/.test(w) ? `(?<![a-z])${w}(?![a-z])` : w)).join("|"), "i").test(code)).map(([name]) => name);

const paintsAll = (html) => /fillRect\(\s*0\s*,\s*0\s*,/.test(html);
const SEEN_THROUGH = /transparent|rgba|hsla|\/\s*[\d.]+%?\s*\)|url\(|none|#[\da-f]{4}\b|#[\da-f]{8}\b|var\(/i;

// "" or a few words, such as "draws its own whole backdrop (its sky), clouds".
export function drawsOf(html) {
  const things = found(html).filter((name) => !(paintsAll(html) && name === "sky"));
  const list = [...(paintsAll(html) ? ["a whole scene of its own with its own backdrop or sky"] : []), ...things];
  return list.length ? `draws ${list.join(", ")}` : "";
}

// Whether it fills the screen and lets nothing through. Says no if it is not sure.
export function coversAll({ box: [x, y, w, h], html }) {
  if (x > 0 || y > 0 || x + w < 100 || y + h < 100) return false;
  const host = /:host\s*\{([^}]*)\}/.exec(html)?.[1] ?? "";
  if (/opacity|clip-path|mask|mix-blend/.test(host)) return false;
  const paint = /background(?:-color)?\s*:\s*([^;]+)/.exec(host)?.[1];
  if (paint && !SEEN_THROUGH.test(paint)) return true;
  return paintsAll(html) && /canvas[^{}]*\{[^}]*width\s*:\s*100(%|vw)[^}]*height\s*:\s*100(%|vh)/.test(html) && !/clearRect\(\s*0\s*,\s*0/.test(html);
}

// The piece that hides a change to the backdrop, or undefined. Every other piece lies in front of it.
export const hiderOf = ({ page, target }, pieces) => (target !== "background" ? undefined
  : Object.values(pieces).find((p) => p.page === page && !["background", "effects", THEME].includes(p.name) && coversAll(p)));
