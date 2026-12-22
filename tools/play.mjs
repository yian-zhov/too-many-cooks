// Plays a jump-and-run piece without a browser: a clock turned by hand, a canvas that draws nothing, and a few simple players.
// It runs a model's code, so tools/eval-judge.mjs starts it in a worker with a time limit, in a container without network.
import { AsyncFunction } from "../public/piece-scope.js";
import { createClock } from "../public/trial-clock.js";
import { look, runCheck } from "../public/trial-play.js";
import { createKeep } from "../public/stage-keep.js";
import { createTrialShared } from "../public/trial-shared.js";
import { browserScripts } from "../server/sandbox/extract.mjs";

export const WALK_PX = 24; // A mushroom that covers less than this in ten seconds stands still.
// What the game calls its things. The user's own game uses the first of each, and an edit keeps the names.
const NAMES = {
  enemies: ["enemies", "goombas", "mushrooms", "foes", "monsters"], player: ["player", "hero", "mario"],
  goal: ["flagX", "goalX", "endX"], cols: ["cols", "COLS"], tile: ["TS", "TILE", "tile"],
};
const probe = `({ ${Object.entries(NAMES).map(([key, names]) => `${key}: ${names.map((n) => `typeof ${n} !== "undefined" ? ${n} : `).join("")}null`).join(", ")} })`;

// The methods of a 2D canvas.
const DRAWING = "arc arcTo beginPath bezierCurveTo clearRect clip closePath createConicGradient createImageData createLinearGradient createPattern createRadialGradient drawImage ellipse fill fillRect fillText getContextAttributes getLineDash getTransform isPointInPath isPointInStroke lineTo moveTo putImageData quadraticCurveTo rect reset resetTransform restore rotate roundRect save scale setLineDash setTransform stroke strokeRect strokeText transform translate".split(" ");

const SIZE = { left: 0, top: 0, right: 760, bottom: 430, x: 0, y: 0, width: 760, height: 430 }; // of everything

// One class for every kind of event. A piece begins at the corner of the window, so all its coordinates are the same.
class PretendEvent {
  constructor(type, options = {}) {
    const { clientX = 0, clientY = 0 } = options;
    Object.assign(this, { bubbles: false, repeat: false, button: 0, buttons: 0, pointerId: 1, pointerType: "mouse", isPrimary: true }, options,
      { type, clientX, clientY, x: clientX, y: clientY, pageX: clientX, pageY: clientY, offsetX: clientX, offsetY: clientY, target: null, defaultPrevented: false, stopped: false });
  }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this.stopped = true; }
  stopImmediatePropagation() { this.stopped = true; }
}
const EVENTS = Object.fromEntries(["Event", "CustomEvent", "UIEvent", "MouseEvent", "PointerEvent", "WheelEvent", "TouchEvent", "KeyboardEvent"].map((name) => [name, PretendEvent]));

// A piece that is not running yet, with everything a script may ask of a browser. `errors` is what its timers threw.
// `record` notes what is drawn, which takes time. `old` is the version it takes over from: { clock, kept }.
function prepare(record, old = null) {
  const errors = [], found = new Map(); // selector -> the one element that stands for it
  const broke = (e) => errors.push(e), clock = old?.clock ?? createClock({ onError: broke });
  clock.pass(broke);
  const keeper = createKeep({ dice: clock.dice, before: () => old?.kept ?? new Map() });
  let print = 0, strokes = 0;
  let ears = []; // { it, type, fn, once }

  // Anything may be read from it, called or drawn on; what is written stays.
  const plain = (own) => new Proxy(own, { get: (t, k) => (k in t ? t[k] : k === "then" ? undefined : k === Symbol.toPrimitive ? () => 0 : any), set: (t, k, v) => { t[k] = v; return true; } });
  const any = function any() { return plain({}); };
  // Something that can be listened to. Events go up from it as they do on the stage: the root, its host, the document, the window.
  const hearing = (own) => {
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
        e.target = it;
        for (const one of path) { tell(one, e); if (e.stopped) break; }
        return !e.defaultPrevented;
      },
    }));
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
  const g = { ...Object.fromEntries(DRAWING.map((name) => [name, /^(fill|stroke|draw|put|arc|ellipse|lineTo|translate)/.test(name) && record ? mark : () => drawn])), canvas: plain({ width: 320, height: 180 }), measureText: () => ({ width: 10 }), getImageData: (x, y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }) };
  const element = () => {
    let text = "";
    return hearing({
      get textContent() { return text; }, set textContent(value) { text = String(value ?? ""); },
      get innerText() { return text; }, set innerText(value) { text = String(value ?? ""); },
      style: {}, dataset: {}, classList: plain({}), getContext: (kind) => (kind === "2d" ? g : plain({})), width: 320, height: 180, clientWidth: 760, clientHeight: 430, getBoundingClientRect: () => ({ ...SIZE }),
    });
  };
  function Image() {
    let src = "";
    return Object.defineProperty(Object.assign(element(), { complete: true, naturalWidth: 320, naturalHeight: 180, decode: async () => {} }), "src", { get: () => src, set(url) { src = url; soon(() => tell(this, new PretendEvent("load"))); } });
  }
  const root = hearing({ querySelector: (selector) => { if (!found.has(selector)) found.set(selector, element()); return found.get(selector); }, querySelectorAll: () => [], getElementById: element });
  root.host = element();
  const document = hearing({ createElement: element, body: element(), hidden: false });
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
  const window = names.window = names.self = names.globalThis = hearing(names);
  const above = [root, root.host, document, window];
  // Nobody knows here what has the focus, so a key reaches everything that listens for keys.
  const press = (type) => (name) => {
    const code = name === " " ? "Space" : /^[a-z]$/i.test(name) ? `Key${name.toUpperCase()}` : name;
    const e = new PretendEvent(type, { code, key: code === "Space" ? " " : code.replace(/^Key/, "").replace(/^[A-Z]$/, (c) => c.toLowerCase()) });
    for (const it of new Set([...ears.filter((one) => one.type === type).map((one) => one.it), ...found.values(), ...above])) tell(it, e);
  };
  const step = () => { print = 0; clock.step(); }; // So that the print is of one frame, and a still picture keeps its own.
  return { names, step, errors, clock, leave: keeper.leave, press: press("keydown"), release: press("keyup"), picture: () => ({ print, blank: strokes === 0 }) };
}

// In a block of its own, as on the stage, so that a script may declare a name it was given.
const start = (names, extra, code, more) => new AsyncFunction(...Object.keys(names), extra[0], `{${code}\n${more}}`)(...Object.values(names), extra[1]);
const codeOf = (html) => browserScripts(html).join("\n;\n");

// Starts the piece. `frame()` lets a sixtieth of a second pass, `press(code, down)` is the keyboard, `look()` the game's own variables.
async function open(html) {
  const { names, step, errors, press, release } = prepare(false);
  let look = null, broken = null;
  await start(names, ["found", (fn) => { look = fn; }], codeOf(html), `\n;found(() => ${probe});`).catch((e) => { broken = e; });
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
export async function playPart(kind, html, check, next) {
  if (!/<canvas|createElement\(["'`]canvas/.test(html) || /trial\.click/.test(check ?? "")) return null;
  let library = false;
  const use = () => { library = true; return new Promise(() => {}); }; // The script goes no further, so nothing made up is played.
  function open(text, following, old) {
    const { names, clock, ...rest } = prepare(true, old), code = codeOf(text);
    const run = (more, hook) => start({ ...names, use }, ["trialHook", hook], code, more);
    return { code, env: { ...rest, AsyncFunction, idle: async () => {}, breathe: async () => {}, run, follow: following && ((kept) => open(following, undefined, { clock, kept })) } };
  }
  const { env, code } = open(html, next);
  const told = await (kind === "check" ? runCheck(env, code, check) : look(env, code));
  return library ? null : told;
}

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
async function jumper(html) {
  const game = await open(html);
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
async function runner(html, style) {
  const game = await open(html), first = game.look().player;
  if (typeof first?.x !== "number") return null;
  const start = first.x;
  let far = start, back = 0, last = start, still = 0;
  game.press("ArrowRight", true);
  for (let i = 0; i < 3600; i++) {
    const jumps = style ? i % style === 0 : still > 3;
    if (jumps) for (const key of ["Space", "ArrowUp"]) game.press(key, true);
    if (i % (style || 12) === (style ? Math.min(style - 1, 10) : 11)) for (const key of ["Space", "ArrowUp"]) game.press(key, false);
    game.frame();
    const { x } = game.look().player;
    if (last - x > 30) back++;
    still = x - last < 0.05 ? still + 1 : 0;
    far = Math.max(far, x);
    last = x;
  }
  return { far: far - start, back };
}

// One version plays for two seconds with "right" held down, then the next one takes over, as on the stage. What was kept before and
// at the end of the new script, and what the new one threw: { left, got, errors } or { error }.
export async function relay(was, is) {
  const run = ({ names }, html) => start(names, ["none", null], codeOf(html), "");
  try {
    const old = prepare(false);
    await run(old, was);
    old.press("ArrowRight");
    for (let i = 0; i < 120; i++) old.step();
    const { kept: left } = old.leave(true), next = prepare(false, { clock: old.clock, kept: left });
    await run(next, is);
    const { kept: got } = next.leave(true);
    for (let i = 0; i < 60; i++) next.step();
    return { left, got, errors: [...next.errors, ...next.leave(true).errors].map((e) => `${e?.name}: ${e?.message}`.slice(0, 200)) };
  } catch (e) {
    return { error: `${e.name}: ${e.message}`.slice(0, 200) };
  }
}

const STYLES = [0, 24, 40, 55, 75];

// { mushrooms, walking, most, length, far, back, jump } or { error }. null stands for what could not be found in the code.
export async function play(html) {
  try {
    const { goal, cols, tile } = (await open(html)).look();
    const runs = (await Promise.all(STYLES.map((style) => runner(html, style)))).filter(Boolean);
    const best = runs.toSorted((a, b) => b.far - a.far)[0];
    return { ...await watch(html), length: goal ?? (cols && tile ? cols * tile : null), far: best ? Math.round(best.far) : null, back: best?.back ?? null, jump: await jumper(html) };
  } catch (e) {
    return { error: `${e.name}: ${e.message}`.slice(0, 200) };
  }
}
