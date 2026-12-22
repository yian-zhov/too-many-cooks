// The real stage, put together as the server does it, in a stand-in for a browser. The test plays the shell.
import { readFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { El, nodeList, Text } from "./fake-dom.mjs";
import { inputs } from "./fake-input.mjs";

const read = (name) => readFile(new URL(`../${name}`, import.meta.url), "utf8");
export const tick = () => new Promise((r) => setImmediate(r));

export async function stageCode() {
  const [, list] = (await read("server/index.mjs")).match(/STAGE_PARTS = \[([^\]]*)\]/);
  const parts = await Promise.all([...list.matchAll(/"([^"]+)"/g)].map(([, name]) => read(`public/${name}`)));
  const [, main] = (await read("public/stage.html")).match(/<script type="module">([\s\S]*)<\/script>/);
  return main.replace("/* __PARTS__ */", () => parts.join("\n"));
}

export class Node extends El {
  width = 300; height = 150;
  constructor(tag) {
    super(tag);
    if (tag === "input" || tag === "textarea") Object.defineProperty(this, "value", { get: () => this.typed ?? (tag === "input" ? this.getAttribute("value") ?? "" : this.textContent), set: (text) => { this.typed = String(text); } });
  }
  // The class and the style can be reached as text and as objects.
  setAttribute(name, value) {
    super.setAttribute(name, value);
    if (name === "class") this.className = value;
    if (name === "style") for (const [, key, set] of value.matchAll(/([\w-]+)\s*:\s*([^;]+)/g)) this.style.setProperty(key, set.trim());
  }
  getAttributeNode(name) { const node = { name, value: this.getAttribute(name), cloneNode: () => node }; return node; }
  setAttributeNode({ name, value }) { this.setAttribute(name, value); }
  get activeElement() { const el = El.focused; return el?.isConnected && el.getRootNode() === this ? el : null; } // of a shadow root
  setSelectionRange(from, to, way) { Object.assign(this, { selectionStart: from, selectionEnd: to, selectionDirection: way }); }
  scrollTo({ top, left }) { Object.assign(this, { scrollTop: top, scrollLeft: left }); }
  getBoundingClientRect() { return this.rect ?? super.getBoundingClientRect(); }
  get isConnected() { return this.getRootNode().tagName === "html" || Boolean(this.getRootNode().host?.isConnected); }
  cloneNode(deep) {
    const copy = new this.constructor(this.tagName);
    Object.assign(copy.attributes, this.attributes);
    if (deep) copy.append(...[...this.childNodes].map((c) => c.cloneNode(true)));
    return copy;
  }
  getAttributeNames() { return Object.keys(this.attributes); }
  find(selector) { return selector === "*" ? this.all() : super.find(selector); }
  attachShadow() { this.shadowRoot = Object.assign(new Node("#shadow"), { host: this }); return this.shadowRoot; }
  getRootNode() { return this.parent ? this.parent.getRootNode() : this; }
  replaceWith(other) { this.parent.insertBefore(other, this); this.remove(); }
  moveBefore(node) { this.append(node); }
  animations = [];
  animate(frames, options) { const run = { frames, options, cancel() {}, effect: { getComputedTiming: () => ({ progress: null }) } }; this.animations.push(run); return run; }
  closest(selector) { return selector === `#${this.id}` ? this : this.parent?.closest(selector) ?? null; }
  hasAttribute(name) { return name in this.attributes; }
}
const EMPTY = new Set(["img", "input", "br", "hr"]), RAW = new Set(["script", "style", "textarea", "title"]);
const IN_HEAD = new Set(["script", "style", "title"]);
// As a browser reads a page, without repairing it: tags may stay open to the end, and what opens it goes to the head.
export const parse = (html, nodeFor) => {
  const head = new Node("head"), body = new Node("body");
  let at = 0, open = [body];
  const put = (node) => { const top = open.at(-1); (top === body && !body.nodes.length && IN_HEAD.has(node.tagName) ? head : top).append(node); };
  while (at < html.length) {
    const tag = /<(\/?)([a-z][\w-]*)((?:\s+[^\s=>]+(?:="[^"]*")?)*)\s*(?:>|$)/gi;
    tag.lastIndex = at;
    const found = tag.exec(html), text = html.slice(at, found?.index ?? html.length);
    if (text) put(new Text(text));
    if (!found) break;
    at = tag.lastIndex;
    const [, closes, name, rest] = found;
    if (closes) { const depth = open.findLastIndex((n) => n.tagName === name); if (depth > 0) open = open.slice(0, depth); continue; }
    const node = nodeFor(name);
    for (const [, key, value = ""] of rest.matchAll(/([^\s=]+)(?:="([^"]*)")?/g)) node.setAttribute(key, value);
    put(node);
    if (RAW.has(name)) {
      const end = html.indexOf(`</${name}`, at), to = end < 0 ? html.length : end;
      if (to > at) node.append(new Text(html.slice(at, to)));
      at = end < 0 ? to : html.indexOf(">", end) + 1;
    } else if (!EMPTY.has(name)) open = [...open, node];
  }
  return { head, body, querySelectorAll: (tag) => nodeList(() => [...head.find(tag), ...body.find(tag)]) };
};

// `globals` are added to the window. `heard` holds every message from the stage except heartbeats.
export async function openStage(globals = {}) {
  const heard = [], seals = new Set(), ears = [], frames = [], composing = {}; // The last has the stage's own listeners, because no event made here counts as trusted.
  const listeners = new EventTarget();
  const shell = { postMessage: ({ seal, ...m }) => { seals.add(seal); if (!m.beat) heard.push(m); } };
  const html = new Node("html"), body = new Node("body");
  html.append(body);
  // Its own canvas class, because the stage changes how a canvas gives out contexts.
  const realContext = { make: () => ({ drawImage() {} }) };
  class Canvas extends Node { getContext(kind) { return realContext.make(kind); } }
  const nodeFor = (tag) => (tag === "canvas" ? new Canvas(tag) : new Node(tag));
  const document = Object.assign(new EventTarget(), {
    documentElement: html, body, createElement: (tag) => nodeFor(tag), createElementNS: (_, tag) => nodeFor(tag),
    getElementById: () => null, getSelection: () => null, createTextNode: (text) => new Text(text),
  });
  const names = {
    ...inputs, Math, Date, document, parent: shell, innerWidth: 1000, innerHeight: 500, DOMParser: class { parseFromString(text) { return parse(text, nodeFor); } },
    matchMedia: () => ({ matches: false }), setInterval: (fn, ms) => { const id = setInterval(fn, ms); id.unref(); return id; }, clearInterval, setTimeout, clearTimeout, queueMicrotask, stop() {}, performance, MessageChannel: Channel,
    requestAnimationFrame: (fn) => frames.push(fn), cancelAnimationFrame: (n) => { frames[n - 1] = null; },
    addEventListener: (type, fn, o) => (type === "message" ? ears.push(fn) : /^composition/.test(type) ? composing[type] = fn : listeners.addEventListener(type, fn, o)), removeEventListener() {},
    navigator: { userActivation: { isActive: true } }, HTMLCanvasElement: Canvas, URL, Blob, OffscreenCanvas: class { getContext() {} }, CSSStyleSheet: class { text = ""; replaceSync(text) { this.text = text; } }, ...globals,
  };
  names.window = names;
  const dir = await mkdtemp(join(tmpdir(), "stage-")), file = join(dir, "stage.mjs");
  await writeFile(file, `export default (names) => { const { ${Object.keys(names).join(", ")} } = names;\n${(await stageCode()).replace(/^export /gm, "")}\n};`);
  (await import(file)).default(names);
  await rm(dir, { recursive: true });
  // A browser runs what a listener resolved before it calls the next one.
  const hear = async (e) => { for (const ear of ears) { ear(e); await tick(); } };
  const send = (data) => hear(new inputs.MessageEvent("message", { isTrusted: true, source: shell, data }));
  const sheet = (more) => ({ page: "home", enter: null, past: false, pieces: [], after: [], changed: [], split: 50, duels: [], previews: [], no: 1, ...more });
  let answered = 0;
  // Says go for every turn, as the shell does, until the stage has nothing more to run. Returns whose turns they were.
  async function letRun() {
    const turns = [];
    for (; answered < heard.length;) {
      const { running } = heard[answered++];
      if (running) { turns.push(running); await send({ go: running }); }
    }
    return turns;
  }
  const isWreck = (el) => el.classList.contains("wreck");
  const outers = () => [...body.children[0].children].filter((el) => !isWreck(el));
  const wrecks = () => [...body.children[0].children].filter(isWreck);
  return { realContext, composing, heard, seals, hear, send, sheet, letRun, outers, wrecks, document, names, listeners, async frame() { const now = frames.splice(0); for (const fn of now) fn?.(performance.now()); await tick(); } };
}
let jobs = 0;
class Channel { port1 = {}; port2 = { postMessage: (data) => setImmediate(() => this.port1.onmessage({ data })) }; } // Does not keep the test alive.
export const piece = (name, html, more) => ({ page: "home", name, box: [0, 0, 50, 50], html, rev: ++jobs, jobId: `job-${name}`, run: more?.jobId ?? `job-${name}`, ...more });
