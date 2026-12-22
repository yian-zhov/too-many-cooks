// Turns a model's answer into a drawing that is safe to show to everyone. A sticker is a stranger's code that ends up on the main
// page, so this builds a new tree from what is on the lists below. What is not on them is refused; nothing is passed through.
// Only what a browser passes over as well is left out: a name that means nothing in an SVG or nothing on that element (sticker-names.mjs),
// a look with a value that is no CSS, the end of a path after an error, a movement whose keySplines are in error.
import { LEAST_DUR, MOST_DUR, moves } from "../public/sticker-film.js";
import { hasMeaning, TIMING } from "./sticker-names.mjs";
import { parseSvg, StickerError } from "./svg-parse.mjs";

export const MAX_BYTES = 8_000, MAX_SHAPES = 60, MAX_MOVES = 40, MAX_VALUES = 24, MAX_TEXT = 40, MAX_NUMBER = 1000;
export const WHYS = ["declined", "unreadable", "too-big", "not-allowed", "still"];
const MAX_DASHES = 100_000; // A thousand coordinates with a dash of a hundredth each would keep a browser busy for minutes.
const SVG = "http://www.w3.org/2000/svg", LONGEST_LINE = 2 * MAX_NUMBER * Math.SQRT2;

const NUMBER = /[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?/g;
const numbersIn = (text) => (text.match(NUMBER) ?? []).map(Number);
const inBounds = (text) => numbersIn(text).every((n) => Math.abs(n) <= MAX_NUMBER);

// Kinds of values, each a test of the whole text.
const number = (v) => /^\s*[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?(?:px|%)?\s*$/.test(v) && inBounds(v);
const numbers = (v) => /^[\d\s,.eE+-]+$/.test(v) && numbersIn(v).length > 0 && inBounds(v);
const path = (v) => /^\s*[Mm][MmLlHhVvCcSsQqTtAaZz\d\s,.eE+-]*$/.test(v) && inBounds(v);
const transform = (v) => /^(?:\s*(?:translate|scale|rotate|skewX|skewY|matrix)\s*\([\d\s,.eE+-]+\)[\s,]*)+$/.test(v) && inBounds(v);
const hex = (v) => /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(v.trim());
const local = (v) => /^url\(\s*(['"]?)#[\w-]{1,40}\1\s*\)$/.test(v.trim());
const paint = (v) => /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(v.trim()) || /^[a-z]{1,24}$/i.test(v.trim()) || /^(?:rgb|hsl)a?\([\d\s,.%/]{1,40}\)$/i.test(v.trim()) || local(v);
const word = (v) => /^[\w -]{1,24}$/.test(v);
const name = (v) => /^[\w-]{1,40}$/.test(v);
const font = (v) => /^[\w\s,'"-]{1,80}$/.test(v);
const nearby = (v) => /^#[\w-]{1,40}$/.test(v);

// What of each kind is certainly no CSS value. A browser then acts as if the attribute were not there (SVG 2, 6.6: presentation attributes
// are parsed as CSS values), so it is not written: an inherited look comes from the parent and any other is the initial one.
// It says no when in doubt: a value that a browser may know and a sticker may not use (2em, inherit, context-fill) is refused.
const KEYWORDS = /^(?:inherit|initial|unset|revert|normal|smaller|larger|math|medium|small|large)$/i;
const NO_CSS = new Map([
  [paint, (v) => /^$|^#|[\s,;.%]/.test(v)], [number, (v) => /^$|[\s,;#]/.test(v) || (/^[a-z]+$/i.test(v) && !KEYWORDS.test(v))],
  [word, (v) => /^$|[,;#%]/.test(v)], [font, (v) => /^$|[;#%]/.test(v)], [numbers, (v) => /[;#]/.test(v)],
]);
// No bracket, quote, colon, slash, backslash or the like: whatever is left out has to be as plain as this, or the sticker is refused.
const PLAIN = /^[-\w\s#%.,;+]*$/;

const all = (kind, names) => names.split(" ").map((n) => [n, kind]);
const INHERITED = [
  ["font-family", font], ["stroke-dasharray", numbers], ...all(paint, "fill stroke color"),
  ...all(number, "fill-opacity stroke-opacity stroke-width stroke-miterlimit stroke-dashoffset font-size letter-spacing"),
  ...all(word, "fill-rule clip-rule stroke-linecap stroke-linejoin visibility paint-order font-weight font-style text-anchor dominant-baseline"),
];
const LOOKS = [["id", name], ["transform", transform], ["clip-path", local], ["opacity", number], ...all(word, "display vector-effect"), ...INHERITED];
const STOP = [["stop-color", paint], ["stop-opacity", number]];
const CSS = new Set([["opacity"], ...all(word, "display vector-effect"), ...INHERITED, ...STOP].map(([key]) => key));
// Any SVG element may carry a look (SVG 2, 6.6). An animation is never drawn and has nothing inside that is, so there it does nothing.
const IDLE_LOOKS = new Set([...CSS, "transform-origin"]);
const GRADIENT = [["id", name], ["href", nearby], ["gradientTransform", transform], ...all(word, "gradientUnits spreadMethod"), ...INHERITED];
const shape = (...own) => new Map([...LOOKS, ...own.flat()]);
const ELEMENTS = new Map([
  ["g", shape()], ["defs", new Map([["id", name], ...INHERITED])], ["clipPath", new Map([["id", name], ["clipPathUnits", word], ["transform", transform], ...INHERITED])],
  ["path", shape([["d", path]])], ["circle", shape(all(number, "cx cy r"))], ["ellipse", shape(all(number, "cx cy rx ry"))],
  ["rect", shape(all(number, "x y width height rx ry"))], ["line", shape(all(number, "x1 y1 x2 y2"))],
  ["polyline", shape([["points", numbers]])], ["polygon", shape([["points", numbers]])], ["text", shape(all(number, "x y dx dy"))],
  ["linearGradient", new Map([...GRADIENT, ...all(number, "x1 y1 x2 y2")])], ["radialGradient", new Map([...GRADIENT, ...all(number, "cx cy r fx fy fr")])],
  ["stop", new Map([["offset", number], ...STOP, ...INHERITED])],
]);
const INSIDE = { clipPath: new Set(["path", "circle", "ellipse", "rect", "polygon", "text"]), linearGradient: new Set(["stop"]), radialGradient: new Set(["stop"]) };
const HOLDS = new Set(["svg", "g", "defs", "clipPath", "linearGradient", "radialGradient"]);

// What an <animate> may change, with the kind of its values. A color has to be hex there, because its steps are computed.
const CHANGES = new Map([["d", path], ["points", numbers], ...all(hex, "fill stroke stop-color"), ...all(word, "visibility"),
  ...all(number, "opacity fill-opacity stroke-opacity stop-opacity stroke-width stroke-dashoffset cx cy r rx ry x y width height x1 y1 x2 y2 offset font-size fx fy")]);
const TURNS = new Map([["translate", 2], ["scale", 2], ["rotate", 3], ["skewX", 1], ["skewY", 1]]); // How many numbers each may take.
const ANIMATES = new Set(["values", "from", "to", "dur", "begin", "calcMode", "keyTimes", "keySplines", "attributeName", "type", "additive"]);
const MODES = new Set(["linear", "discrete", "spline"]);

// Says nothing about the picture, so it is left out: everything repeats, and nothing outside knows a class or a role.
const IDLE = /^(?:class|version|role|focusable|xml:space|xmlns(?::xlink)?|aria-[a-z]+|data-[\w-]+)$/;
const IDLE_ROOT = new Set(["width", "height", "preserveAspectRatio"]), IDLE_MOVE = new Set(["repeatCount", "repeatDur", "fill", "attributeType"]);
const IDLE_ELEMENTS = new Set(["title", "desc"]);

const refuse = (what) => { throw new StickerError("not-allowed", what); };
const leaveOut = (key, value) => { if (!PLAIN.test(value)) refuse(`${key}="${value}"`); };

function known(attrs) {
  for (const [key, value] of attrs) if (key === "xmlns" && value !== SVG) refuse(`xmlns="${value}"`);
  return attrs.filter(([key]) => !IDLE.test(key) && hasMeaning(key)).map(([key, value]) => [key === "xlink:href" ? "href" : key, value]);
}

function seconds(text, what) {
  const [, n, unit] = /^\s*([-+]?(?:\d+\.?\d*|\.\d+))(ms|s)?\s*$/.exec(text) ?? refuse(what);
  return unit === "ms" ? n / 1000 : Number(n);
}

const list = (text) => text.split(";").map((part) => part.trim()).filter(Boolean);
const rises = (times) => times.every((n, i) => n >= 0 && n <= 1 && (i === 0 || n >= times[i - 1]));

// Four numbers for each step, but too many or too few steps, or a number that is not from 0 to 1. All browsers then drop the whole movement
// (Blink CheckAnimationParameters, WebKit startedActiveInterval, Gecko CheckKeySplines). About other errors they do not agree.
const inError = (splines, count) => count > 1 && splines.length > 0 && splines.every((four) => four.length === 4);

// Undefined for a movement that does nothing.
function timing(get, count) {
  const mode = get("calcMode") ?? "linear";
  if (!MODES.has(mode)) refuse(`calcMode="${mode}"`);
  const steps = mode === "discrete" ? count : Math.max(1, count - 1);
  const times = get("keyTimes") === undefined ? Array.from({ length: count }, (_, i) => i / steps) : list(get("keyTimes")).map(Number);
  if (times.length !== count || !rises(times) || times[0] !== 0 || (mode !== "discrete" && count > 1 && times.at(-1) !== 1)) refuse("keyTimes");
  if (mode !== "spline") return { mode, times };
  const parts = list(get("keySplines") ?? ""), splines = parts.map(numbersIn);
  if (!parts.every((part) => /^[\d\s,.eE+-]+$/.test(part))) refuse("keySplines");
  if (splines.length === count - 1 && splines.every((four) => four.length === 4 && four.every((n) => n >= 0 && n <= 1))) return { mode, times, splines };
  return inError(splines, count) ? undefined : refuse("keySplines");
}

// All that a movement is, ready to be computed for any moment, or undefined if it does nothing. `begin` is where in its round it starts over.
function movement({ tag, attrs, kids }, host) {
  if (kids.some((kid) => typeof kid !== "string" || kid.trim())) refuse(`<${tag}>`);
  const pairs = known(attrs).filter(([key]) => !IDLE_MOVE.has(key));
  for (const [key, value] of pairs) if (IDLE_LOOKS.has(key)) leaveOut(key, value); else if (!ANIMATES.has(key)) refuse(key);
  const set = new Map(pairs), get = (key) => set.get(key);
  const turning = tag === "animateTransform", target = turning ? get("type") ?? "translate" : get("attributeName");
  const can = ELEMENTS.get(host.tag);
  if (turning ? !TURNS.has(target) || !can.has("transform") : !CHANGES.has(target) || !can.has(target)) refuse(`${tag} ${target ?? ""}`.trim());
  if (turning && (get("attributeName") ?? "transform") !== "transform") refuse(`animateTransform ${get("attributeName")}`);
  const from = get("from") ?? (turning ? undefined : host.set[target]);
  const texts = get("values") !== undefined ? list(get("values")) : from !== undefined && get("to") !== undefined ? [from.trim(), get("to").trim()] : [];
  if (!texts.length) refuse(`${tag} without values`);
  if (texts.length > MAX_VALUES) throw new StickerError("too-big");
  const fits = turning ? (v) => numbers(v) && numbersIn(v).length <= TURNS.get(target) : CHANGES.get(target);
  const odd = texts.find((v) => !fits(v));
  if (odd !== undefined) refuse(`${target}: ${odd}`);
  if (target === "d" && texts.some((v) => /a/i.test(v))) refuse("an arc in an animated path"); // Its flags are not numbers one can go between.
  const additive = get("additive") ?? "replace";
  if (!["sum", "replace"].includes(additive) || (!turning && additive === "sum")) refuse(`additive="${additive}"`);
  const dur = seconds(get("dur") ?? "", "dur"), begin = seconds(get("begin") ?? "0", "begin");
  if (dur < LEAST_DUR || dur > MOST_DUR || Math.abs(begin) > 60) refuse(`dur="${get("dur")}"`);
  const pace = timing(get, texts.length);
  return pace && { target, turning, sum: additive === "sum", values: turning ? texts.map(numbersIn) : texts, dur, begin: ((begin % dur) + dur) % dur, ...pace };
}

// A transform-origin as [x, y]. Its box is the viewBox: as wide and high, and from 0 0 (CSS Transforms 1, 4 and 5; transform-box is not allowed).
const SHARES = { left: 0, top: 0, center: 0.5, right: 1, bottom: 1 }, UPRIGHT = /^(?:top|bottom)$/, FLAT = /^(?:left|right)$/;
function originOf(value, [, , width, height]) {
  const words = value.trim().toLowerCase().split(/\s+/), bad = () => refuse(`transform-origin="${value}"`);
  if (words.length === 1) words[UPRIGHT.test(words[0]) ? "unshift" : "push"]("center");
  const [x, y] = UPRIGHT.test(words[0]) || FLAT.test(words[1]) ? (words.every((w) => w in SHARES) ? words.toReversed() : bad()) : words;
  if (words.length !== 2 || UPRIGHT.test(x) || FLAT.test(y)) bad();
  return [[x, width], [y, height]].map(([word, side]) => {
    const [, n, unit] = /^([-+]?(?:\d+(?:\.\d+)?|\.\d+))(px|%)?$/.exec(word) ?? [];
    const at = Object.hasOwn(SHARES, word) ? SHARES[word] * side : unit === "%" ? (n * side) / 100 : Number(n);
    return Math.abs(at) <= MAX_NUMBER ? at : bad();
  });
}

// The same element without the origin: to turn around a point is to go there, turn, and go back (CSS Transforms 1, 3).
// An animated transform needs an element of its own for each of the three.
function turnedAround([x, y], node, parent, count) {
  const { transform: turn, ...set } = node.set, { moves: own = [], ...rest } = node, turns = own.filter((m) => m.turning), others = own.filter((m) => !m.turning);
  const there = `translate(${x} ${y})`, back = `translate(${-x} ${-y})`;
  if (!turns.length) return turn ? { ...node, set: { ...set, transform: `${there} ${turn} ${back}` } } : node;
  if (parent === "clipPath") refuse("transform-origin");
  if ((count.shapes += 2) > MAX_SHAPES) throw new StickerError("too-big");
  const inner = { ...rest, set: { ...set, transform: back }, ...(others.length && { moves: others }) };
  return { tag: "g", set: { transform: there }, kids: [{ tag: "g", set: turn ? { transform: turn } : {}, moves: turns, kids: [inner] }] };
}

// A path is drawn up to the command with the first error (SVG 2, 9.5.4). A character that no path has is one, so the rest is not written;
// a command that the cut leaves unfinished is in error in what is written, too.
function untilError(value) {
  const end = value.search(/[^MmLlHhVvCcSsQqTtAaZz\d\s,.eE+-]/), drawn = end < 0 ? value : value.slice(0, end);
  if (!path(drawn)) refuse(`d="${value}"`);
  leaveOut("d", value);
  return drawn;
}

function clean(node, parent, count) {
  const { tag, attrs, kids } = node, allowed = ELEMENTS.get(tag);
  if (!allowed || (INSIDE[parent] && !INSIDE[parent].has(tag))) refuse(`<${tag}>`);
  if (++count.shapes > MAX_SHAPES) throw new StickerError("too-big");
  const set = {};
  let origin;
  for (const [key, given] of known(attrs)) {
    if (TIMING.has(key)) { leaveOut(key, given); continue; }
    if (key === "transform-origin" && allowed.has("opacity") && parent !== "svg") { origin = originOf(given, count.box); continue; }
    if (!allowed.has(key) || (key === "clip-path" && parent === "clipPath")) refuse(key);
    const value = key === "d" ? untilError(given) : given, kind = allowed.get(key);
    if (!kind(value)) {
      if (!CSS.has(key) || !NO_CSS.get(kind)(value.trim())) refuse(`${key}="${value}"`);
      leaveOut(key, value);
      continue;
    }
    set[key] = value.trim();
    if (key === "stroke-dasharray") count.dash = Math.min(count.dash, numbersIn(value).reduce((sum, n) => sum + (n < 0 ? refuse(`${key}="${value}"`) : n), 0));
    if (["d", "points"].includes(key)) count.points += numbersIn(value).length;
    else count.points += 1;
  }
  const isMove = (kid) => kid.tag === "animate" || kid.tag === "animateTransform";
  const inner = kids.filter((kid) => typeof kid !== "string" && !IDLE_ELEMENTS.has(kid.tag));
  const text = kids.filter((kid) => typeof kid === "string").join("").replace(/\s+/g, " ").trim();
  const shapes = inner.filter((kid) => !isMove(kid));
  if (text && tag !== "text") throw new StickerError("unreadable");
  if (text.length > MAX_TEXT) throw new StickerError("too-big");
  if (shapes.length && !HOLDS.has(tag)) refuse(`<${shapes[0].tag}> in <${tag}>`);
  const own = inner.filter(isMove).map((kid) => movement(kid, { tag, set })).filter(Boolean);
  if ((count.moves += own.length) > MAX_MOVES) throw new StickerError("too-big");
  const made = { tag, set, ...(text && { text }), ...(own.length && { moves: own }), kids: shapes.map((kid) => clean(kid, tag, count)) };
  return origin ? turnedAround(origin, made, parent, count) : made;
}

function rootOf({ tag, attrs, kids }) {
  if (tag !== "svg") throw new StickerError("unreadable");
  const pairs = known(attrs).filter(([key]) => !IDLE_ROOT.has(key)), box = numbersIn(new Map(pairs).get("viewBox") ?? "");
  if (box.length !== 4 || box.some((n) => Math.abs(n) > MAX_NUMBER) || box[2] <= 0 || box[3] <= 0) refuse("viewBox");
  // Looks on the root go to a group of their own, where the same rules hold for them as anywhere else.
  return { box, root: { tag: "g", attrs: pairs.filter(([key]) => key !== "viewBox"), kids } };
}

// The drawing in a model's answer, which may stand between other words. Throws a StickerError that says what is wrong.
export function readSticker(answer) {
  const from = answer.indexOf("<svg"), to = answer.lastIndexOf("</svg>");
  if (from < 0) throw new StickerError("declined");
  const odd = /<!(?:DOCTYPE|ENTITY)/i.exec(answer);
  if (odd) refuse(odd[0]);
  if (to < from) throw new StickerError("unreadable");
  const text = answer.slice(from, to + 6);
  if (Buffer.byteLength(text) > MAX_BYTES) throw new StickerError("too-big");
  const { box, root } = rootOf(parseSvg(text));
  const count = { box, shapes: 0, moves: 0, points: 0, dash: Infinity };
  const tree = clean(root, "svg", count);
  if (count.dash === 0 || (count.points * LONGEST_LINE) / count.dash > MAX_DASHES) refuse("stroke-dasharray");
  const longest = (node) => Math.max(0, ...(node.moves ?? []).map((m) => m.dur), ...node.kids.map(longest));
  const art = { box, loop: longest(tree), root: tree };
  if (!moves(art)) throw new StickerError("still");
  return art;
}
