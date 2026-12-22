// Plays a jump-and-run piece without a browser: a clock turned by hand, a canvas that draws nothing, and a few simple players.
// It runs a model's code, so tools/eval-judge.mjs starts it in a worker with a time limit, in a container without network.
import { AsyncFunction } from "../public/piece-scope.js";
import { createClock } from "../public/trial-clock.js";
import { look, namesIn, runCheck } from "../public/trial-play.js";
import { createKeep } from "../public/stage-keep.js";
import { createTrialShared } from "../public/trial-shared.js";
import { browserScripts } from "../server/sandbox/extract.mjs";

export const WALK_PX = 24; // A mushroom that covers less than this in ten seconds stands still.
// What the game calls its things. The user's own game uses the first of each, and an edit keeps the names.
const NAMES = {
  enemies: ["enemies", "goombas", "mushrooms", "foes", "monsters"], player: ["player", "hero", "mario"],
  goal: ["flagX", "goalX", "endX", "FLAG_X"], cols: ["cols", "COLS"], rows: ["rows", "ROWS"], tile: ["TS", "TILE", "tile"], solid: ["solid"],
};
// `player` is the name of the player if it is none of these.
const probeFor = (player) => `({ ${Object.entries({ ...NAMES, ...(player && { player: [player] }) }).map(([key, names]) => `${key}: ${names.map((n) => `typeof ${n} !== "undefined" ? ${n} : `).join("")}null`).join(", ")} })`;

// The methods of a 2D canvas.
const DRAWING = "arc arcTo beginPath bezierCurveTo clearRect clip closePath createConicGradient createImageData createLinearGradient createPattern createRadialGradient drawImage ellipse fill fillRect fillText getContextAttributes getLineDash getTransform isPointInPath isPointInStroke lineTo moveTo putImageData quadraticCurveTo rect reset resetTransform restore rotate roundRect save scale setLineDash setTransform stroke strokeRect strokeText transform translate".split(" ");

const SIZE = { left: 0, top: 0, right: 760, bottom: 430, x: 0, y: 0, width: 760, height: 430 }; // of everything

// One class for every kind of event. A piece begins at the corner of the window, so all its coordinates are the same.
class PretendEvent {
  constructor(type, options = {}) {
    const { clientX = 0, clientY = 0 } = options;
    Object.assign(this, { bubbles: false, repeat: false, button: 0, buttons: 0, pointerId: 1, pointerType: "mouse", isPrimary: true }, options,
      { type, clientX, clientY, x: clientX, y: clientY, pageX: clientX, pageY: clientY, offsetX: clientX, offsetY: clientY, target: null, defaultPrevented: false, stopped: false, path: [] });
  }
  composedPath() { return this.path; }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this.stopped = true; }
  stopImmediatePropagation() { this.stopped = true; }
}
const EVENTS = Object.fromEntries(["Event", "CustomEvent", "UIEvent", "MouseEvent", "PointerEvent", "WheelEvent", "TouchEvent", "KeyboardEvent"].map((name) => [name, PretendEvent]));

// A piece that is not running yet, with everything a script may ask of a browser. `errors` is what its timers threw.
// `record` notes what is drawn, which takes time. `old` is the version it takes over from: { clock, kept }.
// Nothing is really drawn, so whoever looks at the pixels learns nothing: `blind()` says whether anybody did.
function prepare(code, record, old = null) {
  const errors = [], found = new Map(); // selector -> the one element that stands for it
  const broke = (e) => errors.push(e), clock = old?.clock ?? createClock({ onError: broke });
  clock.pass(broke);
  const keeper = createKeep({ dice: clock.dice, before: () => old?.kept ?? new Map() });
  let print = 0, strokes = 0, peeked = false;
  const peek = (made) => (...args) => { peeked = true; return made(...args); };
  let ears = []; // { it, type, fn, once }

  // Anything may be read from it, called or drawn on; what is written stays. `missing` are the names that are not there.
  const plain = (own, missing = new Set()) => new Proxy(own, { get: (t, k) => (k in t ? t[k] : k === "then" || missing.has(k) ? undefined : k === Symbol.toPrimitive ? () => 0 : any), set: (t, k, v) => { t[k] = v; return true; } });
  const any = function any() { return plain({}); };
  // Something that can be listened to. Events go up from it as they do on the stage: the root, its host, the document, the window.
  const hearing = (own, missing) => {
    const forget = (type, fn) => { ears = ears.filter((e) => e.it !== it || e.type !== type || e.fn !== fn); };
    const it = plain(Object.assign(own, {
      addEventListener(type, fn, options) {
        if (typeof fn !== "function" || ears.some((e) => e.it === it && e.type === type && e.fn === fn)) return;
        ears = [...ears, { it, type, fn, once: Boolean(options?.once) }];
        options?.signal?.addEventListener("abort", () => forget(type, fn));
      },
      removeEventListener: forget,
      dispatchEvent(e) {
        const at = above.indexOf(it), path = !e.bubbles ? [it] : at < 0 ? [it, ...above] : above.slice(at);
        Object.assign(e, { target: it, path });
        for (const one of path) { tell(one, e); if (e.stopped) break; }
        return !e.defaultPrevented;
      },
    }), missing);
    return it;
  };
  function tell(it, e) {
    const handler = Object.hasOwn(it, `on${e.type}`) ? it[`on${e.type}`] : null;
    for (const { fn, once } of [...(typeof handler === "function" ? [{ fn: handler }] : []), ...ears.filter((one) => one.it === it && one.type === e.type)]) {
      if (once) it.removeEventListener(e.type, fn);
      try { fn.call(it, e); } catch (error) { errors.push(error); }
    }
  }
  const soon = (fn) => clock.names.setTimeout(fn, 0);
  // Tells once about each thing it is given, as a browser does. Nothing changes its size or place afterwards.
  const observer = (entry) => class {
    #fn; #seen = new Set();
    constructor(fn) { this.#fn = fn; }
    observe(target) { this.#seen.add(target); soon(() => { if (this.#seen.has(target)) this.#fn([{ target, ...entry }], this); }); }
    unobserve(target) { this.#seen.delete(target); }
    disconnect() { this.#seen.clear(); }
  };
  // A game draws thousands of times a frame. A real object with the real names is several times faster than one that answers to anything.
  const drawn = plain({});
  const mark = (...args) => { strokes++; for (const a of args) if (typeof a === "number") print = (print * 31 + a * 64) % 2147483647; return drawn; };
  const g = { ...Object.fromEntries(DRAWING.map((name) => [name, /^(fill|stroke|draw|put|arc|ellipse|lineTo|translate)/.test(name) && record ? mark : () => drawn])), canvas: plain({ width: 320, height: 180 }), measureText: () => ({ width: 10 }), getImageData: peek((x, y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) })) };
  const element = () => {
    let text = "";
    return hearing({
      get textContent() { return text; }, set textContent(value) { text = String(value ?? ""); },
      get innerText() { return text; }, set innerText(value) { text = String(value ?? ""); },
      style: {}, dataset: {}, classList: plain({}), getContext: (kind) => (kind === "2d" ? g : plain({})), toDataURL: peek(() => "data:,"), toBlob: peek((fn) => { soon(() => fn(null)); }), width: 320, height: 180, clientWidth: 760, clientHeight: 430, getBoundingClientRect: () => ({ ...SIZE }),
    });
  };
  function Image() {
    let src = "";
    return Object.defineProperty(Object.assign(element(), { complete: true, naturalWidth: 320, naturalHeight: 180, decode: async () => {} }), "src", { get: () => src, set(url) { src = url; soon(() => tell(this, new PretendEvent("load"))); } });
  }
  const root = hearing({ querySelector: (selector) => { if (!found.has(selector)) found.set(selector, element()); return found.get(selector); }, querySelectorAll: () => [], getElementById: element });
  root.host = element();
  const document = hearing({ createElement: element, body: Object.assign(element(), { tagName: "BODY", isContentEditable: false, matches: () => false, closest: () => null }), hidden: false });
  const names = {
    ...clock.names, Math: Object.create(Math, { random: { value: clock.random } }), use: async () => plain({}), go() {},
    root, document, performance: { now: clock.now },
    shared: createTrialShared(), keep: keeper.keep, localStorage: plain({ getItem: () => null }),
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1, Audio: function Audio() { return plain({}); }, AudioContext: function AudioContext() { return plain({}); },
    ...EVENTS, Image, Path2D: function Path2D() { return plain({}); },
    ResizeObserver: observer({ contentRect: SIZE, contentBoxSize: [{ inlineSize: SIZE.width, blockSize: SIZE.height }] }),
    IntersectionObserver: observer({ isIntersecting: true, intersectionRatio: 1, boundingClientRect: SIZE }),
    MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
    matchMedia: (media) => plain({ media, matches: false }), getComputedStyle: () => plain({ getPropertyValue: () => "" }),
  };
  // What a script puts on the window itself, such as window.__stop, is not there before.
  const own = new Set([...code.matchAll(/\b(?:window|self|globalThis)\.([\w$]+)\s*(?:\?\?|\|\|)?=(?![=>])/g)].map(([, name]) => name));
  const window = names.window = names.self = names.globalThis = hearing(names, own);
  const above = [root, root.host, document, window];
  // Nobody knows here what has the focus, so a key reaches everything that listens for keys.
  const press = (type) => (name) => {
    const code = name === " " ? "Space" : /^[a-z]$/i.test(name) ? `Key${name.toUpperCase()}` : name;
    const e = new PretendEvent(type, { code, key: code === "Space" ? " " : code.replace(/^Key/, "").replace(/^[A-Z]$/, (c) => c.toLowerCase()) });
    Object.assign(e, { target: document.body, path: [document.body, document, window] });
    for (const it of new Set([...ears.filter((one) => one.type === type).map((one) => one.it), ...found.values(), ...above])) tell(it, e);
  };
  const step = () => { print = 0; clock.step(); }; // So that the print is of one frame, and a still picture keeps its own.
  return { names, step, errors, clock, blind: () => peeked, leave: keeper.leave, press: press("keydown"), release: press("keyup"), picture: () => ({ print, blank: strokes === 0 }) };
}

// In a block of its own, as on the stage, so that a script may declare a name it was given.
const start = (names, extra, code, more) => new AsyncFunction(...Object.keys(names), extra[0], `{${code}\n${more}}`)(...Object.values(names), extra[1]);
const codeOf = (html) => browserScripts(html).join("\n;\n");

// Starts the piece. `frame()` lets a sixtieth of a second pass, `press(code, down)` is the keyboard, `look()` the game's own variables.
async function open(html, player) {
  const code = codeOf(html), { names, step, errors, press, release } = prepare(code, false);
  let look = null, broken = null;
  await start(names, ["found", (fn) => { look = fn; }], code, `\n;found(() => ${probeFor(player)});`).catch((e) => { broken = e; });
  if (broken) throw broken;
  return {
    look: () => look(),
    press: (code, down) => (down ? press : release)(code),
    frame() {
      step();
      if (errors.length) throw errors[0];
    },
  };
}

// One part of a trial, as public/trial.html does it in a browser. There is no layout and no DOM here, so a piece without a canvas,
// a check that clicks, or a piece that asks for a library, which would need the real things, cannot be tried: null.
// Nor can a check that looks at pixels: its yes would be worth as little as its no.
export async function playPart(kind, html, check, next) {
  if (!/<canvas|createElement\(["'`]canvas/.test(html) || /trial\.click/.test(check ?? "")) return null;
  let library = false;
  const use = () => { library = true; return new Promise(() => {}); }; // The script goes no further, so nothing made up is played.
  function open(text, following, old) {
    const code = codeOf(text), { names, clock, blind, ...rest } = prepare(code, true, old);
    const run = (more, hook) => start({ ...names, use }, ["trialHook", hook], code, more);
    return { code, blind, env: { ...rest, AsyncFunction, idle: async () => {}, breathe: async () => {}, run, follow: following && ((kept) => open(following, undefined, { clock, kept })) } };
  }
  const { env, code, blind } = open(html, next);
  const told = await (kind === "check" ? runCheck(env, code, check) : look(env, code));
  return library || (kind === "check" && blind()) ? null : told;
}

const THROWN = 30, SAME_HEIGHT = 14; // Pixels. Nobody walks back or jumps up as far as the first in one frame.
const isAlive = (e) => !e.dead && e.alive !== false;

// Nobody plays for ten seconds. How many living mushrooms are there, and how many get anywhere?
// A mushroom may reach the player and start the level over, with new mushrooms. So the best moment counts, and of equal ones the last.
async function watch(html) {
  const game = await open(html), seen = new Map(), none = { mushrooms: null, walking: null, most: null };
  let best = { mushrooms: 0, walking: 0 }, most = 0;
  const share = ({ mushrooms, walking }) => (mushrooms ? walking / mushrooms : 0);
  for (let i = 0; i < 600; i++) {
    game.frame();
    const { enemies } = game.look();
    if (!Array.isArray(enemies) || enemies.some((e) => typeof e?.x !== "number")) return none;
    const alive = enemies.filter(isAlive);
    most = Math.max(most, alive.length);
    for (const e of alive) {
      const { lo, hi } = seen.get(e) ?? { lo: e.x, hi: e.x };
      seen.set(e, { lo: Math.min(lo, e.x), hi: Math.max(hi, e.x) });
    }
    const here = { mushrooms: alive.length, walking: alive.filter((e) => seen.get(e).hi - seen.get(e).lo >= WALK_PX).length };
    if (share(here) >= share(best)) best = here;
  }
  return { ...best, most };
}

// Stands for a second, then jumps once. How far off the ground does that take the player?
async function jumper(html, player) {
  const game = await open(html, player);
  for (let i = 0; i < 60; i++) game.frame();
  const ground = game.look().player?.y;
  if (typeof ground !== "number") return null;
  let top = ground;
  for (const key of ["Space", "ArrowUp"]) game.press(key, true);
  for (let i = 0; i < 40; i++) {
    game.frame();
    top = Math.min(top, game.look().player.y);
  }
  return Math.round(ground - top);
}

// Runs to the right for a minute. When it jumps depends on `style`: every so many frames, or when it stands still.
async function runner(html, style, player) {
  const game = await open(html, player), first = game.look().player;
  if (typeof first?.x !== "number") return null;
  const start = first.x;
  let far = start, last = start, still = 0;
  game.press("ArrowRight", true);
  for (let i = 0; i < 3600; i++) {
    const jumps = style ? i % style === 0 : still > 3;
    if (jumps) for (const key of ["Space", "ArrowUp"]) game.press(key, true);
    if (i % (style || 12) === (style ? Math.min(style - 1, 10) : 11)) for (const key of ["Space", "ArrowUp"]) game.press(key, false);
    game.frame();
    const { x } = game.look().player;
    still = x - last < 0.05 ? still + 1 : 0;
    far = Math.max(far, x);
    last = x;
  }
  return { far: far - start };
}

// Where the ground is missing, from left to right in pixels: [{ from, to }]. The game's own map says it, a list of rows or a function
// (column, row): a hole is where nothing is solid in the lowest row that has anything solid. null if there is no such map.
function holesIn({ solid, rows, cols, tile }) {
  const isTable = Array.isArray(solid) && solid.every(Array.isArray);
  const high = isTable ? solid.length : rows, wide = isTable ? solid[0]?.length : cols;
  if (!(isTable || typeof solid === "function") || !(high > 0 && wide > 0 && tile > 0)) return null;
  const rowAt = (y) => Array.from({ length: wide }, (_, x) => Boolean(isTable ? solid[y][x] : solid(x, y)));
  const ground = Array.from({ length: high }, (_, i) => rowAt(high - 1 - i)).find((row) => row.includes(true));
  return ground ? ground.flatMap((isSolid, x) => (isSolid ? [] : [{ from: x * tile, to: (x + 1) * tile }])) : null;
}

// Runs to the right until it is at the flag, for a minute at most, and looks where it is going, as somebody who can play does. It jumps
// `ahead` pixels before a hole and before a living mushroom at its own height, and when something stops it. Whoever runs into everything
// is thrown back in a good game, too, so `runner` cannot tell that. It learns nothing from being thrown back: a hole can be seen
// beforehand and a bug cannot, so whoever jumps where it was thrown back before hides the bug.
async function looker(html, ahead, player) {
  const game = await open(html, player), { player: first, goal, ...map } = game.look(), holes = holesIn(map);
  if (typeof first?.x !== "number" || typeof goal !== "number" || !holes) return null;
  const wide = first.w ?? 12;
  let { x, y } = first, back = 0, held = 0, spot = x, still = 0;
  game.press("ArrowRight", true);
  for (let i = 0; i < 3600; i++) {
    const { enemies } = game.look(), isNear = (from, to) => to > x && from - x - wide < ahead;
    const wants = still > 3 || holes.some(({ from, to }) => isNear(from, to)) || (Array.isArray(enemies) && enemies.some((e) => isAlive(e) && isNear(e.x, e.x + wide) && Math.abs(e.y - y) < SAME_HEIGHT));
    if (wants && !held) held = 21;
    if (held) for (const key of ["Space", "ArrowUp"]) game.press(key, held > 1);
    held = Math.max(0, held - 1);
    game.frame();
    const was = { x, y };
    ({ x, y } = game.look().player);
    if (was.x - x > THROWN || was.y - y > THROWN) back++;
    if (x + wide >= goal) return { back, arrived: true };
    // A game may let the player creep into a block and push it back out, so its place is never quite the same.
    if (Math.abs(x - spot) > 1) [spot, still] = [x, 0];
    else still++;
  }
  return { back, arrived: false };
}

// The name of whatever goes right when "right" is held and stays when it is not, for a game whose player has a name of its own.
async function moverIn(html) {
  const code = codeOf(html), values = namesIn(code).map((n) => `${n}: typeof ${n} === "undefined" ? null : ${n}`).join(", ");
  async function placesAfter(held) {
    const { names, step, press } = prepare(code, false);
    let look = null;
    await start(names, ["found", (fn) => { look = fn; }], code, `\n;found(() => ({ ${values} }));`);
    if (held) press("ArrowRight");
    for (let i = 0; i < 60; i++) step();
    return Object.entries(look()).filter(([, v]) => typeof v?.x === "number" && typeof v.y === "number").map(([name, v]) => [name, v.x]);
  }
  const still = new Map(await placesAfter(false)), went = (await placesAfter(true)).map(([name, x]) => [name, x - still.get(name)]);
  return went.filter(([, far]) => far > WALK_PX).toSorted(([, a], [, b]) => b - a)[0]?.[0];
}

// One version plays for two seconds with "right" held down, then the next one takes over, as on the stage. What was kept before and
// at the end of the new script, and what the new one threw: { left, got, errors } or { error }.
export async function relay(was, is) {
  const run = ({ names }, html) => start(names, ["none", null], codeOf(html), "");
  try {
    const old = prepare(codeOf(was), false);
    await run(old, was);
    old.press("ArrowRight");
    for (let i = 0; i < 120; i++) old.step();
    const { kept: left } = old.leave(true), next = prepare(codeOf(is), false, { clock: old.clock, kept: left });
    await run(next, is);
    const { kept: got } = next.leave(true);
    for (let i = 0; i < 60; i++) next.step();
    return { left, got, errors: [...next.errors, ...next.leave(true).errors].map((e) => `${e?.name}: ${e?.message}`.slice(0, 200)) };
  } catch (e) {
    return { error: `${e.name}: ${e.message}`.slice(0, 200) };
  }
}

const STYLES = [0, 24, 40, 55, 75], LOOKS = [10, 16, 22, 28, 36];

// { mushrooms, walking, most, length, far, back, arrived, jump } or { error }. `back` is how often three players together were thrown back,
// `arrived` how many of five reached the flag. null stands for what could not be found in the code.
export async function play(html) {
  try {
    const { goal, cols, tile, player } = (await open(html)).look(), name = typeof player?.x === "number" ? undefined : await moverIn(html);
    const runs = (await Promise.all(STYLES.map((style) => runner(html, style, name)))).filter(Boolean);
    const best = runs.toSorted((a, b) => b.far - a.far)[0];
    const seen = await Promise.all(LOOKS.map((ahead) => looker(html, ahead, name))), told = !seen.includes(null);
    // Without the luckiest and the clumsiest.
    const back = told ? seen.map((one) => one.back).toSorted((a, b) => a - b).slice(1, -1).reduce((a, b) => a + b, 0) : null;
    const arrived = told ? seen.filter((one) => one.arrived).length : null;
    return { ...await watch(html), length: goal ?? (cols && tile ? cols * tile : null), far: best ? Math.round(best.far) : null, back, arrived, jump: await jumper(html, name) };
  } catch (e) {
    return { error: `${e.name}: ${e.message}`.slice(0, 200) };
  }
}
