// Changes a piece that is running, without stopping its script. The two sources alone decide whether that can be done.
// One rule for all of it: what this change left alone stays as it is on the screen now, and what it touched becomes new.
const ELEMENT = 1, TEXT = 3;

// What is code in an HTML text: its scripts, and the attributes that are handlers. Read as text, because the server has no DOM.
const TOKEN = /<!--[\s\S]*?(?:-->|$)|<([a-z][^\s/>]*)/gi;
const ATTRIBUTE = /[\s/]*([^\s/>][^\s/>=]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>][^\s>]*)?))?/y;
const ONLY_TEXT = new Set(["script", "style", "textarea", "title", "iframe", "xmp", "noembed", "noframes"]);
function matchAt(pattern, text, at) {
  pattern.lastIndex = at;
  return pattern.exec(text);
}
function codeIn(html) {
  const scripts = [], handlers = [];
  for (let at = 0, found; (found = matchAt(TOKEN, html, at));) {
    at = found.index + found[0].length;
    const tag = found[1]?.toLowerCase();
    if (!tag) continue;
    for (let one; (one = matchAt(ATTRIBUTE, html, at)); at += one[0].length) {
      if (/^on/i.test(one[1])) handlers.push([one[1].toLowerCase(), one[2] ?? one[3] ?? one[4] ?? ""]);
    }
    if (!ONLY_TEXT.has(tag)) continue;
    const start = html.indexOf(">", at) + 1, length = html.slice(start).search(new RegExp(`</${tag}[\\s/>]`, "i"));
    const end = !start || length < 0 ? html.length : start + length;
    if (tag === "script" && start) scripts.push(html.slice(start, end));
    at = end;
  }
  return JSON.stringify([scripts, handlers]);
}
// Whether two versions of a piece's browser HTML run the same code. This is the one rule for whose script it is:
// the stage keeps a script running by it, and the server decides by it which version `run` names.
export const sameScripts = (was, now) => was === now || codeIn(was) === codeIn(now);

// Where what the visitor did has parted from the attribute that was its first value.
const LIVE_STATE = { input: ["value", "checked"], option: ["selected"], audio: ["muted"], video: ["muted"] };

// What a source says, taken before any script runs. Each part keeps its own nodes, so it is found again wherever a script has put it.
// `texts[i]` is what stands before the child element `kids[i]`; the last one follows them all.
function outlineOf(el, childNodes, attributes) {
  const nodes = [...childNodes], places = nodes.flatMap((node, i) => (node.nodeType === ELEMENT ? [i] : []));
  const texts = [...places, nodes.length].map((end, i) => {
    const own = nodes.slice(i ? places[i - 1] + 1 : 0, end).filter((node) => node.nodeType === TEXT);
    return { text: own.map((node) => node.data).join(""), nodes: own };
  });
  const kids = places.map((i) => {
    const kid = nodes[i];
    return outlineOf(kid, kid.childNodes, new Map(kid.getAttributeNames().map((name) => [name, kid.getAttribute(name)])));
  });
  // What is in a template is not on the page: it is what a script makes elements from.
  return { el, tag: el?.localName, mold: el?.localName === "template" ? el.innerHTML : "", attributes, texts, kids };
}
// `root` is where the nodes go, or null for a source that is only compared.
export const sourceOf = (root, html, nodes) => ({ html, top: { ...outlineOf(root, nodes, new Map()), tag: null } });

const changedNames = (was, now) => [...new Set([...was.attributes.keys(), ...now.attributes.keys()])].filter((name) => was.attributes.get(name) !== now.attributes.get(name));

// The same elements in the same places.
const sameBuild = (was, now) => was.tag === now.tag && was.mold === now.mold && was.kids.length === now.kids.length
  && was.kids.every((kid, i) => sameBuild(kid, now.kids[i]));

// True if the script can go on. A new element needs the script anew, which may have looked for all of its kind at the start.
export const canGoOn = (was, now) => sameScripts(was.html, now.html) && sameBuild(was.top, now.top);

function setClasses(el, was = "", now = "") {
  const [before, after] = [was, now].map((text) => text.split(/\s+/).filter(Boolean));
  el.classList.remove(...before.filter((name) => !after.includes(name)));
  el.classList.add(...after.filter((name) => !before.includes(name)));
}

// "color:red;--a:url(x;y)" -> name -> { value, priority }. The browser's own list has no value for a shorthand with a var() in it.
export function declarations(text = "") {
  const parts = text.replace(/\/\*[\s\S]*?\*\//g, "").match(/(?:[^;"'(]|"[^"]*"|'[^']*'|\((?:[^()"']|"[^"]*"|'[^']*'|\([^()]*\))*\))+/g) ?? [];
  return new Map(parts.filter((part) => part.includes(":")).map((part) => {
    const colon = part.indexOf(":"), name = part.slice(0, colon).trim(), value = part.slice(colon + 1).trim();
    const important = /\s*!\s*important$/i;
    return [name.startsWith("--") ? name : name.toLowerCase(), { value: value.replace(important, ""), priority: important.test(value) ? "important" : "" }];
  }));
}
function setStyles({ style }, was, now) {
  const before = declarations(was), after = declarations(now);
  const read = (name) => ({ value: style.getPropertyValue(name), priority: style.getPropertyPriority(name) });
  const same = (a, b) => a?.value === b?.value && a?.priority === b?.priority;
  const kept = new Map([...after].filter(([name, set]) => same(before.get(name), set)).map(([name]) => [name, read(name)]));
  for (const name of before.keys()) if (!after.has(name)) style.removeProperty(name);
  for (const [name, set] of after) {
    // A shorthand that was set before it, such as margin, has run over this one, such as margin-top.
    const next = kept.get(name) ?? set;
    if (!same(read(name), next)) style.setProperty(name, next.value, next.priority);
  }
}

function setAttributes({ el, attributes }, now, names) {
  for (const name of names) {
    if (name === "class") setClasses(el, attributes.get(name), now.attributes.get(name));
    else if (name === "style") setStyles(el, attributes.get(name), now.attributes.get(name));
    else if (now.attributes.has(name)) el.setAttributeNode(now.el.getAttributeNode(name).cloneNode()); // Takes every name the parser takes.
    else el.removeAttribute(name);
  }
  for (const key of LIVE_STATE[el.localName] ?? []) if (names.includes(key)) el[key] = key === "value" ? now.el.value : now.attributes.has(key);
}

// Only the letters that differ, so a selection elsewhere in the same text stays.
function retype(node, text) {
  const old = node.data, most = Math.min(old.length, text.length);
  let head = 0, tail = 0;
  while (head < most && old[head] === text[head]) head++;
  while (tail < most - head && old.at(-1 - tail) === text.at(-1 - tail)) tail++;
  node.replaceData(head, old.length - head - tail, text.slice(head, text.length - tail));
}

// Puts a new text at place `i` of an element. Returns the nodes that hold it from now on.
function setText({ el, texts, kids }, i, text) {
  const [first, ...rest] = texts[i].nodes.filter((node) => node.parentNode === el);
  if (first) {
    retype(first, text);
    for (const node of rest) retype(node, "");
    return [first, ...rest];
  }
  const node = document.createTextNode(text);
  // The script has written over it, as with textContent.
  if (!kids.length && !el.children.length) { el.replaceChildren(node); return [node]; }
  if (texts[i].nodes.length) return []; // The script has put elements of its own in the place of this text.
  const next = kids[i]?.el, last = kids[i - 1]?.el;
  if (next?.parentNode === el) el.insertBefore(node, next);
  else if (last?.parentNode === el) el.insertBefore(node, last.nextSibling);
  else if (!kids.length) el.insertBefore(node, el.firstChild);
  else return []; // The script has taken away what it stood between.
  return [node];
}

// Brings the running elements from one source to the next, for which `canGoOn` is true.
// Returns what the page now goes by, and the elements that were touched.
function patchOutline(was, now) {
  const names = changedNames(was, now), touchedTexts = was.texts.map(({ text }, i) => text !== now.texts[i].text);
  setAttributes(was, now, names);
  const texts = was.texts.map((had, i) => (touchedTexts[i] ? { text: now.texts[i].text, nodes: setText(was, i, now.texts[i].text) } : had));
  const own = names.length > 0 || touchedTexts.includes(true);
  if (own && was.tag === "textarea" && touchedTexts.includes(true)) was.el.value = now.el.value;
  const kids = was.kids.map((kid, i) => patchOutline(kid, now.kids[i]));
  return {
    outline: { ...was, attributes: now.attributes, texts, kids: kids.map(({ outline }) => outline) },
    touched: [...(own ? [was.el] : []), ...kids.flatMap(({ touched }) => touched)],
  };
}
export function patch(was, now) {
  const { outline, touched } = patchOutline(was.top, now.top);
  return { source: { html: now.html, top: outline }, touched };
}

const GLINT_MS = 700, MOST_GLINTS = 6; // The style sheet's animation is over by then.

// A short light passes over what has changed. It lies outside the piece's own root, where no script of the piece looks.
// `later` is the browser's setTimeout, taken before any of the crowd's code could replace it.
export function createGlint({ later }) {
  // In percent of the frame, cut off at its edges, or null if nothing of it is to be seen.
  function placeIn(frame, rect) {
    const cut = (n) => Math.min(100, Math.max(0, n));
    const [left, right] = [rect.left, rect.right].map((x) => cut(((x - frame.left) / frame.width) * 100));
    const [top, bottom] = [rect.top, rect.bottom].map((y) => cut(((y - frame.top) / frame.height) * 100));
    return right > left && bottom > top ? [left, top, right - left, bottom - top] : null;
  }
  // `touched` is empty for a piece that has only moved. A style sheet can reach all of the piece.
  return ({ outer, root }, touched) => {
    const whole = !touched.length || touched.length > MOST_GLINTS || touched.some((el) => el === root || el.localName === "style");
    const frame = whole ? null : outer.getBoundingClientRect();
    const places = whole ? [[0, 0, 100, 100]] : touched.map((el) => placeIn(frame, el.getBoundingClientRect())).filter(Boolean);
    const lights = places.map(([x, y, w, h]) => {
      const light = Object.assign(document.createElement("div"), { className: "glint" });
      light.style.cssText = `left:${x}%;top:${y}%;width:${w}%;height:${h}%`;
      return light;
    });
    outer.append(...lights);
    if (lights.length) later(() => lights.forEach((light) => light.remove()), GLINT_MS);
  };
}
