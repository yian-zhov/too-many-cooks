// Turns a sticker into still pictures, one for each moment. A browser need not move an animated SVG that is drawn on a canvas, so every
// position is computed here and nothing is left to it. The server has read and rebuilt the drawing; see server/sticker-check.mjs.
export const FRAMES = 24; // in one round of a sticker
export const LEAST_DUR = 0.1, MOST_DUR = 3; // seconds; at 3 a sticker still has 8 pictures a second

const NUMBER = /[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?/g;
const tidy = (n) => Math.round(n * 1000) / 1000;
const between = (a, b, part) => tidy(a + (b - a) * part);

// What a cubic easing curve from (0, 0) to (1, 1) gives at `x`.
function ease([x1, y1, x2, y2], x) {
  const curve = (a, b, s) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
  let low = 0, high = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (low + high) / 2;
    if (curve(x1, x2, mid) < x) low = mid; else high = mid;
  }
  return curve(y1, y2, (low + high) / 2);
}

const channels = (color) => {
  const digits = color.slice(1), long = digits.length === 3 ? [...digits].map((d) => d + d).join("") : digits;
  return [0, 2, 4].map((i) => parseInt(long.slice(i, i + 2), 16));
};

// Between two texts with the same letters in the same order, such as two paths. Others have nothing between them.
function blend(a, b, part) {
  if (a.startsWith("#") && b.startsWith("#")) {
    const [from, to] = [channels(a), channels(b)];
    return `rgb(${from.map((n, i) => Math.round(n + (to[i] - n) * part)).join()})`;
  }
  const bones = (text) => text.split(NUMBER).map((s) => s.replace(/[\s,]+/g, ""));
  const [from, to, bone] = [a.match(NUMBER) ?? [], b.match(NUMBER) ?? [], bones(a)];
  if (from.length !== to.length || bone.join("|") !== bones(b).join("|")) return part < 0.5 ? a : b;
  return bone.map((s, i) => `${s || (i && i < from.length ? " " : "")}${i < from.length ? between(Number(from[i]), Number(to[i]), part) : ""}`).join("");
}

// How far between which two of its values a movement is, `t` seconds after the start.
function placeIn({ dur, begin, times, mode, splines }, t) {
  const turn = (((t - begin) / dur) % 1 + 1) % 1, i = times.findLastIndex((at) => at <= turn);
  if (mode === "discrete" || i === times.length - 1) return [i, i, 0];
  const part = (turn - times[i]) / (times[i + 1] - times[i]);
  return [i, i + 1, mode === "spline" ? ease(splines[i], part) : part];
}

// Every kind of turn with all its numbers, so that two of them can be compared.
const whole = (type, n) => ({ translate: [n[0], n[1] ?? 0], scale: [n[0], n[1] ?? n[0]], rotate: [n[0], n[1] ?? 0, n[2] ?? 0] })[type] ?? n;

function lookAt({ set, moves = [] }, t) {
  return moves.reduce((now, move) => {
    const [i, j, part] = placeIn(move, t), [a, b] = [move.values[i], move.values[j]];
    if (!move.turning) return { ...now, [move.target]: blend(a, b, part) };
    const [from, to] = [whole(move.target, a), whole(move.target, b)];
    const turn = `${move.target}(${from.map((n, k) => between(n, to[k], part)).join(" ")})`;
    return { ...now, transform: move.sum && now.transform ? `${now.transform} ${turn}` : turn };
  }, set);
}

const escape = (text) => String(text).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const tag = (name, set, inner) => `<${name}${Object.entries(set).map(([key, value]) => ` ${key}="${escape(value)}"`).join("")}>${inner}</${name}>`;

// The same movement in the browser's own terms. It is told as if it had been going on for a while, as in the stills.
function told({ target, turning, sum, values, dur, begin, times, mode, splines }) {
  return tag(turning ? "animateTransform" : "animate", {
    attributeName: turning ? "transform" : target, ...(turning && { type: target, additive: sum ? "sum" : "replace" }),
    values: values.map((v) => (turning ? whole(target, v).join(" ") : v)).join(";"), keyTimes: times.join(";"), calcMode: mode, ...(splines && { keySplines: splines.map((s) => s.join(" ")).join(";") }),
    dur: `${dur}s`, begin: `${begin ? tidy(begin - dur) : 0}s`, repeatCount: "indefinite",
  }, "");
}

const write = (node, look, inside) => tag(node.tag, look(node), `${inside(node)}${escape(node.text ?? "")}${node.kids.map((kid) => write(kid, look, inside)).join("")}`);
const around = ({ box }, side, inner) => tag("svg", { xmlns: "http://www.w3.org/2000/svg", width: side, height: side, viewBox: box.join(" ") }, inner);

// The sticker `t` seconds into its round, as an SVG in which nothing moves.
export const still = (art, t, side = 128) => around(art, side, write(art.root, (node) => lookAt(node, t), () => ""));
// The sticker as an SVG that moves by itself, for an <img>.
export const moving = (art, side = 128) => around(art, side, write(art.root, (node) => node.set, (node) => (node.moves ?? []).map(told).join("")));

export const film = (art, side) => Array.from({ length: FRAMES }, (_, i) => still(art, (i * art.loop) / FRAMES, side));
export const moves = (art) => art.loop > 0 && new Set(film(art)).size > 1;
// Only ever for an <img> or a cursor: there a browser runs no script and loads nothing, whatever the picture says.
export const pictureOf = (svg) => `data:image/svg+xml,${encodeURIComponent(svg)}`;
