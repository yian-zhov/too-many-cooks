// Just enough of the browser's input for public/stage-guard.js: events that give out what they hold as the real ones do, and a visitor
// who pastes, types and drops. Listeners run in the order in which they were added, like those on a real window in the capturing phase.
const getters = (type, names) => { for (const name of names) Object.defineProperty(type.prototype, name, { get() { return this.own[name]; }, configurable: true }); return type; };
class Event {
  constructor(type, own = {}) { this.own = { type, ...own }; this.isTrusted = own.isTrusted ?? false; }
  composedPath() { return [this.own.target]; }
  preventDefault() { this.own.prevented = true; }
  stopImmediatePropagation() { this.own.stopped = true; }
}
const kind = (...names) => getters(class extends Event {}, names);
let current = null; // the window that is open
class Target { dispatchEvent(e) { e.own.target = this; current.fire(e); } }
class Node extends Target { text = ""; get textContent() { return this.text; } set textContent(text) { this.text = text; } }
class HTMLElement extends Node { constructor(editable = false) { super(); this.editable = editable; } get isContentEditable() { return this.editable; } }
const field = () => class extends HTMLElement { typed = ""; get value() { return this.typed; } set value(text) { this.typed = String(text); } };
class DataTransfer { constructor(texts) { this.texts = texts; } getData(type) { return this.texts[type] ?? ""; } }

export const inputs = {
  Event: getters(Event, ["type", "target"]), EventTarget: Target, Node, HTMLElement, HTMLInputElement: field(), HTMLTextAreaElement: field(), DataTransfer,
  KeyboardEvent: kind("key", "ctrlKey", "metaKey", "altKey", "repeat"), ClipboardEvent: kind("clipboardData"), DragEvent: kind("dataTransfer"),
  InputEvent: kind("data", "inputType", "dataTransfer"), CompositionEvent: kind("data"), MessageEvent: kind("data", "source"),
};

export function openWindow() {
  const listeners = [], parent = {};
  const win = { ...inputs, parent, addEventListener: (type, fn) => listeners.push([type, fn]) };
  win.fire = (e) => { for (const [type, fn] of listeners) if (type === e.own.type && !e.own.stopped) fn(e); return !e.own.prevented; };
  current = win;
  const fire = (Type, type, target, own) => win.fire(new inputs[Type](type, { isTrusted: true, target, ...own }));
  const put = (el, text) => { if (el.editable) el.text += text; else if ("typed" in el) el.typed += text; };
  function enter(el, text, inputType) {
    if (!fire("InputEvent", "beforeinput", el, { data: text, inputType })) return;
    put(el, text);
    fire("InputEvent", "input", el, { data: text, inputType });
  }
  const visitor = {
    press(el, key, own) { if (fire("KeyboardEvent", "keydown", el, { key, ...own }) && key.length === 1 && (el.editable || "typed" in el)) enter(el, key, "insertText"); }, // A game that is no field hears of the key only.
    type(el, text) { for (const key of text) visitor.press(el, key); },
    paste(el, text, more) { if (fire("ClipboardEvent", "paste", el, { clipboardData: new DataTransfer({ "text/plain": text, ...more }) })) enter(el, text, "insertFromPaste"); },
    drop(el, text) { if (fire("DragEvent", "drop", el, { dataTransfer: new DataTransfer({ "text/plain": text }) })) enter(el, text, "insertFromDrop"); },
    fill(el, text) { el.typed = text; fire("InputEvent", "input", el, {}); }, // A password manager tells nobody before.
    phone(el, text) { fire("KeyboardEvent", "keydown", el, { key: "Unidentified" }); enter(el, text, "insertText"); },
    compose(el, steps, last) {
      for (const data of steps) {
        fire("KeyboardEvent", "keydown", el, { key: "Process" });
        fire("InputEvent", "beforeinput", el, { data, inputType: "insertCompositionText" });
        fire("CompositionEvent", "compositionupdate", el, { data });
        el.typed = data;
        fire("InputEvent", "input", el, { data, inputType: "insertCompositionText" });
      }
      el.typed = last;
      fire("CompositionEvent", "compositionend", el, { data: last });
    },
    enters: () => fire("Event", "focus", win), // The keyboard comes into the stage.
    shellSays: (data, own) => win.fire(new inputs.MessageEvent("message", { isTrusted: true, data, source: parent, ...own })),
  };
  return { win, visitor };
}
