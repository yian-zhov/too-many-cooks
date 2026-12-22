// When a new version of a piece needs its script started again, the elements that are in both sources take along what the
// visitor did: typing, choices, focus, selection, scrolling, open details, playing media. The two sources decide what is the
// same element, and a first value that the source has changed wins over what the visitor had.
const MOST_WAIT_MS = 1000; // A script may go on for ever; then its piece is shown as far as it is.
const TYPED = new Set(["text", "search", "url", "tel", "email", "password", "number", "range", "color", "date", "time", "month", "week", "datetime-local"]);

const everyPart = (outline) => [outline, ...outline.kids.flatMap(everyPart)];
const wordsIn = ({ texts, kids }) => texts.map(({ text }, i) => text + (kids[i] ? wordsIn(kids[i]) : "")).join("");
const attribute = ({ attributes }, name) => attributes.get(name) ?? null;
const typeOf = ({ tag, attributes }) => (tag === "input" ? (attributes.get("type") ?? "text").toLowerCase() : "");

// From the surest sign to the weakest. One counts only if exactly one element on each side has it.
const SIGNS = [
  (one) => (attribute(one, "id") ? [attribute(one, "id")] : null),
  (one) => [[...one.attributes].sort(), wordsIn(one)],
  (one) => [[...one.attributes].sort()],
  (one) => (attribute(one, "name") ? [attribute(one, "name")] : null),
].map((sign) => (one) => { const found = sign(one); return found && JSON.stringify([one.tag, typeOf(one), ...found]); });

// The elements that are in both sources, as pairs of outlines, the piece itself first.
export function pairsOf(was, now) {
  const pairs = new Map([[was, now]]), taken = new Set([now]);
  const pair = (a, b) => { pairs.set(a, b); taken.add(b); };
  const groups = (list, sign) => Map.groupBy(list.filter((one) => sign(one)), sign);
  const before = everyPart(was), after = everyPart(now);
  for (const sign of SIGNS) {
    const old = groups(before.filter((one) => !pairs.has(one)), sign), young = groups(after.filter((one) => !taken.has(one)), sign);
    for (const [key, [one, ...more]] of old) if (!more.length && young.get(key)?.length === 1) pair(one, young.get(key)[0]);
  }
  // The others go by their order, where their parent has as many of that kind as before.
  const kind = (one) => `${one.tag} ${typeOf(one)}`;
  function inOrder(a) {
    const b = pairs.get(a);
    if (b) {
      const young = groups(b.kids.filter((one) => !taken.has(one)), kind);
      for (const [key, list] of groups(a.kids.filter((one) => !pairs.has(one)), kind)) if (young.get(key)?.length === list.length) list.forEach((one, i) => pair(one, young.get(key)[i]));
    }
    a.kids.forEach(inOrder);
  }
  inOrder(was);
  return [...pairs];
}

// Whether the new version is still the old work, by the share of its code that is left. If not, it is seen to be smashed.
export function sameWork(was, now) {
  const parts = (html) => html.split(/[\n;{}<>]+/).map((part) => part.trim()).filter(Boolean), left = new Set(parts(now)), old = parts(was);
  return old.filter((part) => left.has(part)).length * 2 >= old.length;
}

const chosen = (outline) => everyPart(outline).filter(({ tag, attributes }) => tag === "option" && attributes.has("selected")).map((one) => attribute(one, "value") ?? wordsIn(one).trim());
const radiosOf = (all, one) => all.filter((other) => typeOf(other) === "radio" && attribute(other, "name") === attribute(one, "name"));

// What a control is worth now. `first` is what its source says about that, `get` and `set` are for the element.
function controlOf(one, all) {
  const { tag } = one, type = typeOf(one);
  if (tag === "textarea") return { first: wordsIn(one), get: (el) => el.value, set: (el, text) => { el.value = text; } };
  if (tag === "select") {
    return { first: chosen(one), get: (el) => [...el.options].filter((option) => option.selected).map((option) => option.value),
      set(el, values) { const options = [...el.options]; if (values.every((value) => options.some((option) => option.value === value))) for (const option of options) option.selected = values.includes(option.value); } };
  }
  if (tag === "details") return { first: one.attributes.has("open"), get: (el) => el.open, set: (el, open) => { el.open = open; } };
  if (type === "checkbox" || type === "radio") {
    const first = type === "radio" && attribute(one, "name") ? radiosOf(all, one).filter(({ attributes }) => attributes.has("checked")).map((other) => attribute(other, "value")) : one.attributes.has("checked");
    return { first, get: (el) => el.checked, set: (el, on) => { el.checked = on; } };
  }
  if (type === "file") return { first: null, get: (el) => el.files, set: (el, files) => { el.files = files; } };
  if (TYPED.has(type) && tag === "input") return { first: ["value", ...(type === "range" ? ["min", "max", "step"] : [])].map((name) => attribute(one, name)), get: (el) => el.value, set: (el, text) => { el.value = text; } };
  if (tag !== "input" && one.attributes.has("contenteditable")) return { first: wordsIn(one), get: (el) => el.innerHTML, set: (el, html) => { el.innerHTML = html; } };
  return null;
}
const sameValue = (a, b) => a === b || (Array.isArray(a) && Array.isArray(b) && JSON.stringify(a) === JSON.stringify(b));

// The way from an element down to a node in it, and back. Null if the node is not in there.
function wayTo(node, top) {
  const way = [];
  for (let at = node; at !== top; at = at.parentNode) {
    if (!at?.parentNode) return null;
    way.unshift([...at.parentNode.childNodes].indexOf(at));
  }
  return way;
}
const follow = (top, way) => way.reduce((node, i) => node?.childNodes[i], top);

// Both sides of one handover. `was` and `now` are what `sourceOf` gave, with the elements in them.
export function createCarry(was, now) {
  const pairs = pairsOf(was.top, now.top), all = [everyPart(was.top), everyPart(now.top)];
  const controls = pairs.flatMap(([a, b]) => {
    const control = controlOf(a, all[0]), next = controlOf(b, all[1]);
    return control && next && sameValue(control.first, next.first) ? [{ control, from: a.el, to: b.el }] : [];
  });
  const given = new Map(); // element -> the value it had when it was last looked at
  // Before the script starts, which can read them, and once more at the change, for what was typed meanwhile.
  function values() {
    for (const { control, from, to } of controls) {
      const value = control.get(from);
      if (given.has(from) && sameValue(given.get(from), value)) continue;
      given.set(from, value);
      if (!sameValue(control.get(to), value)) control.set(to, value);
    }
  }
  function scrolls(boxes) {
    for (const [a, b] of [boxes, ...pairs.slice(1).map((pair) => pair.map(({ el }) => el))]) {
      if (a.scrollTop || a.scrollLeft) b.scrollTo({ top: a.scrollTop, left: a.scrollLeft, behavior: "instant" });
    }
  }
  function media() {
    for (const [a, b] of pairs) {
      if (!["audio", "video"].includes(a.tag) || attribute(a, "src") !== attribute(b, "src")) continue;
      const { el } = b, { currentTime, paused, volume, muted, playbackRate } = a.el;
      a.el.pause();
      Object.assign(el, { currentTime, volume, playbackRate }, attribute(a, "muted") === attribute(b, "muted") ? { muted } : {});
      if (!paused) el.play().catch((e) => console.info(e.message)); // Its source may not be there yet, or the browser wants a click first.
    }
  }
  // The place of a node of the old piece in the new one, if the text there is the same.
  function placeOf(node, offset) {
    for (let top = node; top; top = top.parentNode) {
      const found = pairs.find(([a]) => a.el === top);
      if (!found) continue;
      const there = follow(found[1].el, wayTo(node, top));
      return there && there.nodeType === node.nodeType && there.textContent === node.textContent ? [there, offset] : null;
    }
    return null;
  }
  // Looks at the old piece. What it returns does the same to the new one, once the old one is gone.
  function attention(oldRoot) {
    const active = oldRoot.activeElement, focused = active && pairs.find(([a]) => a.el === active)?.[1].el;
    const { selectionStart: start = null, selectionEnd: end, selectionDirection: way } = active ?? {};
    const selection = document.getSelection(), [range] = selection?.getComposedRanges?.({ shadowRoots: [oldRoot] }) ?? [];
    const marked = range && !range.collapsed ? [placeOf(range.startContainer, range.startOffset), placeOf(range.endContainer, range.endOffset)] : [];
    const caret = range?.collapsed && active?.isContentEditable ? placeOf(range.startContainer, range.startOffset) : null;
    return () => {
      focused?.focus({ preventScroll: true });
      if (focused && start !== null && focused.selectionStart !== null) focused.setSelectionRange(start, end, way);
      // Words can be marked in the text while a field still has the focus. A selection inside a field does not show here.
      if (marked.length && marked.every(Boolean)) selection.setBaseAndExtent(...marked[0], ...marked[1]);
      else if (caret) selection.collapse(...caret);
    };
  }
  return { values, scrolls, media, attention };
}

// Which piece the visitor is writing in with an input method, whose letters must not be taken from under it.
// `done()` is called after the piece itself has heard of the end.
export function watchComposing(win, done) {
  const later = win.setTimeout.bind(win);
  let host = null;
  win.addEventListener("compositionstart", (e) => { if (e.isTrusted) host = e.target; }, true);
  // Chromium does not mark every end as trusted. A script that makes one up only gets its own piece changed sooner.
  win.addEventListener("compositionend", (e) => { if (e.target === host) { host = null; later(done, 0); } }, true);
  return ({ el }) => host === el && el.isConnected;
}

// Puts a new version in the place of the old one as soon as it can be seen. Until then the old one is on the screen, without
// its script, and can still be typed into. `swap()` makes the change, `isComposing()` holds it back, `after()` hears that it was made.
export function createWait({ win, isHidden }) {
  const later = win.setTimeout.bind(win), clear = win.clearTimeout.bind(win), frame = win.requestAnimationFrame.bind(win);
  return ({ isComposing, swap, after }) => {
    let over = false, due = false;
    const drop = () => { over = true; clear(alarm); };
    const now = () => { drop(); swap(); };
    const attempt = () => { due = true; if (!over && !isComposing()) { now(); after(); } };
    const alarm = later(attempt, MOST_WAIT_MS);
    return {
      now, // for whoever cannot wait
      drop,
      composed: () => { if (due) attempt(); },
      // The script has got to its end. What it has asked to be drawn is drawn in the same frame, just before.
      ready: () => { if (isHidden()) attempt(); else frame(attempt); },
    };
  };
}
