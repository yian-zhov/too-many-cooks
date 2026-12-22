// Keeps API keys out of the crowd's page. A piece can draw a box that looks like ours and asks for a key. So whatever a visitor pastes, drops,
// types or has filled in is looked at here first, and nothing that looks like a key gets any further.
//
// It listens on the window, in the capturing phase, and before any piece runs, so no listener of a piece comes earlier.
// The crowd's code runs beside it and can replace every method there is, and would then be handed the text. So all it uses is taken at the start,
// and nothing is looked up on a text, a list or an event later on. Keep it that way: no methods, no spreading, no for...of below "see".
//
// `find(text)` returns the beginning of a key, or "", and `findRun(text)` does so for what came bit by bit. `say` tells the shell, which shows a notice; until that is closed, `quiet` lets nothing in.
export function createGuard({ win, say, find, findRun }) {
  const { apply, getOwnPropertyDescriptor: lookUp } = Reflect;
  const reads = (type, name) => { const { get } = lookUp(win[type].prototype, name); return (it) => apply(get, it, []); };
  const calls = (type, name) => { const fn = win[type].prototype[name]; return (it, args) => apply(fn, it, args); };
  const typeOf = reads("Event", "type"), pathOf = calls("Event", "composedPath"), stop = calls("Event", "stopImmediatePropagation"), cancel = calls("Event", "preventDefault");
  const keyOf = reads("KeyboardEvent", "key"), ctrlOf = reads("KeyboardEvent", "ctrlKey"), metaOf = reads("KeyboardEvent", "metaKey"), altOf = reads("KeyboardEvent", "altKey"), isHeld = reads("KeyboardEvent", "repeat");
  const pasted = reads("ClipboardEvent", "clipboardData"), dropped = reads("DragEvent", "dataTransfer"), getData = calls("DataTransfer", "getData");
  const dataOf = reads("InputEvent", "data"), kindOf = reads("InputEvent", "inputType"), carried = reads("InputEvent", "dataTransfer"), composed = reads("CompositionEvent", "data");
  const editable = reads("HTMLElement", "isContentEditable"), textOf = reads("Node", "textContent"), setText = lookUp(win.Node.prototype, "textContent").set;
  const madeBy = (type) => { const has = Function.prototype[Symbol.hasInstance]; return (el) => apply(has, type, [el]); };
  const kinds = [win.HTMLInputElement, win.HTMLTextAreaElement], isField = kinds.map(madeBy), fields = kinds.map((type) => lookUp(type.prototype, "value"));
  const isElement = madeBy(win.HTMLElement), messageOf = reads("MessageEvent", "data"), senderOf = reads("MessageEvent", "source"), shell = win.parent;
  const { CompositionEvent } = win, dispatch = calls("EventTarget", "dispatchEvent"), sliceNative = String.prototype.slice;
  const cut = (text, from, to) => apply(sliceNative, text, [from, to]);

  const MOST = 100; // What is kept of what was typed, which may go into one box after the other.
  // What was before is forgotten then, and a word cut in two must not look like the beginning of one: "disk-" is not "sk-".
  const add = (kept, text) => { const all = kept + text; return all.length > MOST ? "a" + cut(all, -MOST) : all; };
  let lead = ["", ""], since = ""; // The beginning of a key that still went to the main page, one of two, as that says, and what was typed since the keyboard came here.
  let quiet = false, keys = "", texts = "", known = ""; // `known` is what looked like a key in the field before, so the visitor has not put it there.

  const contents = (el) => {
    for (let i = 0; i < 2; i++) if (isField[i](el)) return apply(fields[i].get, el, []);
    return isElement(el) && editable(el) ? textOf(el) : "";
  };
  function empty(el) {
    for (let i = 0; i < 2; i++) if (isField[i](el)) return apply(fields[i].set, el, [""]);
    if (isElement(el) && editable(el)) apply(setText, el, [""]);
  }
  // A text that comes in one go may be a key, or the next part of one. A word such as "disk-..." that came whole is none.
  const inWord = (text) => findRun(text) !== "";
  const isPart = (text) => find(text) !== "" || find(texts + text) !== "" || (!inWord(text) && inWord(texts + text));
  function comes(text) {
    if (isPart(text)) return true;
    texts = inWord(text) ? "" : add(texts, text);
    return false;
  }
  function brings(transfer) {
    if (!transfer) return false;
    const plain = getData(transfer, ["text/plain"]);
    return Boolean(find(getData(transfer, ["text/html"])) || find(getData(transfer, ["text/uri-list"]))) || comes(plain);
  }
  const goesOn = (start) => start !== "" && find(start + since) !== "";
  function types(key) {
    if (key === "Backspace") { keys = cut(keys, 0, -1); since = cut(since, 0, -1); }
    else if (key.length === 1) { keys = add(keys, key); if (since.length < MOST) since += key; }
    return find(keys) !== "" || inWord(keys) || goesOn(lead[0]) || goesOn(lead[1]);
  }
  function writes(e, field) {
    known = find(contents(field));
    const kind = kindOf(e), text = dataOf(e), transfer = carried(e);
    if (kind === "deleteContentBackward") texts = cut(texts, 0, -1);
    if (transfer && (find(getData(transfer, ["text/plain"])) || find(getData(transfer, ["text/html"])))) return true;
    if (typeof text !== "string") return false;
    // What is being composed comes again, longer, with every key. It counts once it is done.
    if (kind === "insertText" || kind === "insertReplacementText") return comes(text);
    return isPart(text);
  }
  function holds(field) {
    const found = find(contents(field)), isNew = found !== "" && found !== known;
    known = "";
    return isNew;
  }

  function isKey(type, e, field) {
    if (type === "paste") return brings(pasted(e));
    if (type === "drop") return brings(dropped(e));
    if (type === "keydown") return !isHeld(e) && (!(ctrlOf(e) || metaOf(e)) || altOf(e)) && types(keyOf(e)); // Nobody holds a key down to type a secret, but games are played like that.
    if (type === "beforeinput") return writes(e, field);
    if (type === "input") return holds(field);
    if (type === "compositionupdate") return isPart(composed(e));
    if (type === "compositionend") return comes(composed(e));
    return false;
  }
  function see(e) {
    if (!e.isTrusted) return; // Cannot be faked: it is the event's own, and no script can change it.
    const type = typeOf(e), field = pathOf(e, [])[0];
    if (!quiet) {
      if (!isKey(type, e, field)) return;
      quiet = true;
      keys = texts = known = since = "";
      lead = ["", ""];
      say({ secret: true });
      if (type !== "paste" && type !== "drop") empty(field); // Those two have not put anything in yet.
    } else if (type === "input") empty(field);
    cancel(e, []);
    stop(e, []);
    if (type === "compositionend") dispatch(field, [new CompositionEvent("compositionend", { bubbles: true, composed: true })]); // Whoever waits for the end still hears of it.
  }
  // "textInput" is an old one that only Chromium and Safari have.
  for (const type of ["keydown", "keypress", "keyup", "beforeinput", "textInput", "input", "paste", "drop", "compositionupdate", "compositionend"]) win.addEventListener(type, see, { capture: true, passive: false });
  win.addEventListener("message", (e) => {
    if (!e.isTrusted || senderOf(e) !== shell) return;
    const told = messageOf(e);
    if (!told) return;
    if (lookUp(told, "calm")) quiet = false; // Its own property, because a script can give one to every object.
    const early = lookUp(told, "lead");
    if (!early) return;
    lead = early.value;
    stop(e, []); // No piece hears what was typed on the main page.
  }, true);
  win.addEventListener("focus", (e) => { if (e.isTrusted && pathOf(e, [])[0] === win) since = ""; }, true);
}
