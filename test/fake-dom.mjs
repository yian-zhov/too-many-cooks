// Just enough of a browser to run the shell's own code in Node. It lays nothing out and draws nothing.
import { readFile } from "node:fs/promises";

const anything = () => new Proxy(() => {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : key === "measureText" ? () => ({ width: 0 }) : anything()), set: () => true, apply: () => anything() });

// What a browser hands out instead of arrays, with nothing an array has besides. `list()` gives what is there now.
const listOf = (own) => (list) => new Proxy(Object.freeze(Object.assign(Object.create(null), own(list))), {
  get: (methods, key) => (key === "length" ? list().length : typeof key === "string" && /^\d+$/.test(key) ? list()[key] : methods[key]),
  has: (methods, key) => key === "length" || key in methods || (typeof key === "string" && /^\d+$/.test(key) && key in list()),
});
const each = (list) => ({ item: (i) => list()[i] ?? null, *[Symbol.iterator]() { for (let i = 0; i < list().length; i++) yield list()[i]; } });
export const htmlCollection = listOf((list) => ({ ...each(list), namedItem: (name) => list().find((el) => el.id === name || el.getAttribute("name") === name) ?? null }));
export const nodeList = listOf((list) => ({ ...each(list), forEach: (fn, self) => list().forEach((el, i) => fn.call(self, el, i)), entries: () => list().entries(), keys: () => list().keys(), values: () => list().values() }));

export class Text {
  constructor(text) { this.textContent = String(text); this.parent = null; }
  cloneNode() { return new Text(this.textContent); }
  get nodeType() { return 3; }
  get parentNode() { return this.parent; }
  get data() { return this.textContent; }
  get nextSibling() { return this.parent?.nodes[this.parent.nodes.indexOf(this) + 1] ?? null; }
  replaceData(from, count, text) { this.textContent = this.textContent.slice(0, from) + text + this.textContent.slice(from + count); }
}

class Style {
  setProperty(name, value) { this[name] = value; }
  getPropertyValue(name) { return this[name] ?? ""; }
  getPropertyPriority() { return ""; }
  removeProperty(name) { delete this[name]; }
}

export class El extends EventTarget {
  constructor(tag) {
    super();
    Object.assign(this, { tagName: tag, localName: tag, nodes: [], parent: null, attributes: {}, dataset: {}, style: new Style(), value: "", hidden: false, open: false, scrollTop: 0, clientWidth: 600, clientHeight: 400 });
    const names = new Set();
    this.classList = { add: (...n) => n.forEach((x) => names.add(x)), remove: (...n) => n.forEach((x) => names.delete(x)), toggle: (n, on) => (on ? names.add(n) : names.delete(n)), contains: (n) => names.has(n) };
    this.names = names;
    if (tag === "iframe") this.contentWindow = { heard: [], postMessage: (m) => this.contentWindow.heard.push(m) };
  }
  get nodeType() { return 1; }
  get parentNode() { return this.parent; }
  get nextSibling() { return this.parent?.nodes[this.parent.nodes.indexOf(this) + 1] ?? null; }
  get firstChild() { return this.nodes[0] ?? null; }
  get className() { return [...this.names].join(" "); }
  set className(text) { this.names.clear(); this.classList.add(...text.split(" ").filter(Boolean)); }
  hidePopover() { this.open = false; }
  get childNodes() { return nodeList(() => this.nodes); }
  get children() { return htmlCollection(() => this.nodes.filter((n) => n instanceof El)); }
  get lastElementChild() { return this.children.item(this.children.length - 1); }
  get textContent() { return this.nodes.map((n) => n.textContent).join(""); }
  set textContent(text) { this.replaceChildren(...(text === "" ? [] : [text])); }
  append(...nodes) {
    for (const n of nodes) {
      const node = n instanceof El || n instanceof Text ? n : new Text(n);
      node.parent?.drop(node);
      node.parent = this;
      this.nodes.push(node);
    }
  }
  drop(node) { this.nodes = this.nodes.filter((n) => n !== node); node.parent = null; }
  replaceChildren(...nodes) { for (const n of this.nodes) n.parent = null; this.nodes = []; this.append(...nodes); }
  insertBefore(node, before) {
    if (before && before.parent !== this) throw new Error("NotFoundError: the node before which it goes is not a child of this node");
    this.append(node);
    if (before) { this.nodes.pop(); this.nodes.splice(this.nodes.indexOf(before), 0, node); }
  }
  remove() { this.parent?.drop(this); }
  all() { return [...this.children].flatMap((c) => [c, ...c.all()]); }
  find(tag) { return this.all().filter((c) => c.tagName === tag); }
  querySelectorAll(tag) { const found = this.find(tag); return nodeList(() => found); }
  contains(el) { return el === this || this.all().includes(el); }
  querySelector(tag) { return this.find(tag)[0] ?? null; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  removeAttribute(name) { delete this.attributes[name]; }
  getContext() { return anything(); }
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  matches() { return false; }
  focus() { El.focused = this; }
  setSelectionRange(from, to) { Object.assign(this, { selectionStart: from, selectionEnd: to }); }
  requestSubmit() { return this.onsubmit(new Event("submit")); }
  showModal() { this.open = this.modal = true; }
  show() { this.open = true; this.modal = false; }
  close() { if (this.open) { this.open = false; this.dispatchEvent(new Event("close")); } }
}

class Storage {
  getItem(key) { return Object.hasOwn(this, key) ? this[key] : null; }
  setItem(key, value) { this[key] = String(value); }
  removeItem(key) { delete this[key]; }
}

// Puts the browser's globals in place. `answer(url, options)` stands in for the server.
export async function openBrowser({ words, menu, answer, path = "/", shared = null, version = "v1", session = new Storage() }) {
  const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  const byId = new Map([...html.matchAll(/<(\w+)[^>]*? id="([\w-]+)"[^>]*>/g)].map(([tag, name, id]) => {
    const el = new El(name);
    el.hidden = / hidden\b/.test(tag);
    return [id, el];
  }));
  byId.get("what").append(new El("b"), new El("span"), new El("small"));
  byId.get("words").textContent = JSON.stringify(words);
  byId.get("menu").textContent = JSON.stringify(menu);
  byId.get("share-of").textContent = JSON.stringify(shared);
  byId.get("version").content = version;
  const meta = Object.assign(new El("meta"), { content: "http://s{n}.localhost" });
  const document = Object.assign(new EventTarget(), {
    hidden: false, documentElement: Object.assign(new El("html"), { lang: words.lang, dir: words.dir }),
    getElementById: (id) => byId.get(id) ?? null, createElement: (tag) => new El(tag),
    querySelector: () => meta, querySelectorAll: () => nodeList(() => []),
  });
  Object.defineProperty(document, "activeElement", { get: () => El.focused });
  const page = new EventTarget(), location = { pathname: path, origin: "http://localhost", reload() { browser.reloads++; } };
  const browser = { $: (id) => byId.get(id), page, storage: new Storage(), session, reloads: 0, requests: [], sources: [], beats: [], copied: [], location, gesture: { isActive: false } };
  const { setTimeout } = globalThis;
  const globals = {
    setTimeout(run, ms, ...more) { // The page waits long for some things. A test that is over does not.
      const timer = setTimeout(run, ms, ...more);
      if (ms >= 30_000) timer.unref?.();
      return timer;
    },
    document, location, history: { pushState: (_, __, path) => { location.pathname = path; }, replaceState: (_, __, path) => { location.pathname = path; } }, navigator: { userActivation: browser.gesture, clipboard: { writeText: async (text) => { browser.copied.push(text); } } }, localStorage: browser.storage, sessionStorage: session, innerWidth: 1440, innerHeight: 900, devicePixelRatio: 1,
    addEventListener: page.addEventListener.bind(page), matchMedia: () => ({ matches: true, addEventListener() {} }),
    requestAnimationFrame: () => 0, cancelAnimationFrame() {}, setInterval: (beat) => browser.beats.push(beat), // A test calls them itself.
    IntersectionObserver: class { observe() {} },
    EventSource: class extends EventTarget { constructor(url) { super(); this.url = url; browser.sources.push(this); } close() { this.closed = true; } },
    fetch: async (url, options = {}) => { browser.requests.push({ url, body: options.body ?? "" }); return answer(url, options); },
  };
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  return browser;
}
