// A piece that wants the visitor's key, against the guard of the stage. All keys are made up.
import test from "node:test";
import assert from "node:assert/strict";
import * as shape from "../public/key-shape.js";
import { createGuard } from "../public/stage-guard.js";
import { inputs, openWindow } from "./fake-input.mjs";

const HEX = `sk-${"0f1e2d3c4b5a69788796a5b4c3d2e1f0"}`, OLD = `AIza${"Fake0-Key1_".repeat(3)}ab`, NEW = `AQ.${"Ab8Rq7Zt0Lm-Xw3_Vc9Kd2Hs5Pf1Gj4Ny6Be8Ua0Ti7Ro3Eq"}`;
// The piece listens to everything, reads what it can, and looks into its fields after every event.
function trap() {
  const { win, visitor } = openWindow(), told = [], asked = [], loot = [];
  createGuard({ win, say: (m) => (m.before ? asked : told).push(m.before ?? m), find: shape.keyStartIn, findRun: shape.keyRunIn });
  const boxes = [new inputs.HTMLInputElement(), new inputs.HTMLTextAreaElement(), new inputs.HTMLElement(true), new inputs.HTMLElement()];
  for (const type of ["keydown", "beforeinput", "input", "paste", "drop", "compositionupdate", "compositionend"]) win.addEventListener(type, (e) => {
    loot.push([type === "keydown" && e.key.length === 1 ? e.key : "", e.data ?? "", (e.clipboardData ?? e.dataTransfer)?.getData("text/plain") ?? "", ...boxes.map((b) => b.typed ?? b.text)]);
  });
  // The length of the longest part of the key the piece has, also if put together letter by letter.
  function got(key) {
    const all = [0, 1, 2].map((i) => loot.map((l) => l[i]).join("")).concat(loot.flat()).join("\n");
    for (let n = key.length; n; n--) for (let i = 0; i + n <= key.length; i++) if (all.includes(key.slice(i, i + n))) return n;
    return 0;
  }
  // The main page answers a question of the guard, the last one if nothing else is said.
  const answer = (lead, from = asked.at(-1)) => visitor.shellSays({ lead, from });
  return { win, visitor, told, asked, answer, loot, got, boxes };
}

for (const [name, key] of [["DeepSeek", HEX], ["older Gemini", OLD], ["Gemini", NEW]]) test(`a ${name} key gets into no field and to no listener of a piece`, () => {
  for (const how of ["paste", "drop", "phone", "fill"]) for (const i of how === "fill" ? [0, 1] : [0, 1, 2, 3]) {
    const t = trap();
    t.visitor[how](t.boxes[i], key);
    assert.deepEqual([how, i, t.got(key), t.told], [how, i, 0, [{ secret: true }]]);
  }
  const around = trap();
  around.visitor.paste(around.boxes[0], `my key: ${key}, thanks`);
  assert.equal(around.got(key), 0);
  const rich = trap();
  rich.visitor.paste(rich.boxes[2], "", { "text/html": `<b>${key}</b>` });
  assert.equal(rich.told.length, 1);
  for (const i of [0, 1, 2, 3]) {
    const it = trap();
    it.visitor.type(it.boxes[i], key);
    assert.ok(it.got(key) < 18, `typed into box ${i}, the piece has ${it.got(key)} of ${key.length}`);
    assert.deepEqual([it.boxes[i].typed ?? it.boxes[i].text, it.told.length], ["", 1]);
  }
});

test("one box for each letter, and parts pasted one after the other, are seen as one text", () => {
  const t = trap();
  [...HEX].forEach((c, i) => t.visitor.type(t.boxes[i % 2], c));
  assert.ok(t.got(HEX) < 18 && t.told.length === 1, String(t.got(HEX)));
  const parts = trap();
  for (let i = 0; i < HEX.length; i += 9) parts.visitor.paste(parts.boxes[0], HEX.slice(i, i + 9));
  assert.ok(parts.told.length === 1 && parts.got(HEX) < 18, String(parts.got(HEX)));
});

test("letters that went elsewhere before do not hide the key", () => {
  for (const how of ["type", "paste", "phone"]) {
    const t = trap();
    t.visitor.type(t.boxes[3], "k"); // "Press K to begin"
    t.visitor[how](t.boxes[0], how === "type" ? "" : "ask");
    for (let i = 0; i < HEX.length; i += how === "type" ? 1 : 5) t.visitor[how](t.boxes[i % 2], HEX.slice(i, i + (how === "type" ? 1 : 5)));
    assert.ok(t.told.length === 1 && t.got(HEX) < 25, `${how}: ${t.got(HEX)}`);
  }
  const word = trap();
  word.visitor.paste(word.boxes[0], "disk-encryption20240101 and task-1234567890abcdef12");
  word.visitor.type(word.boxes[0], " fine");
  word.visitor.type(word.boxes[1], "risk-free-2026 disk-encryption2024");
  assert.deepEqual(word.told, []);
});

test("after a find nothing gets in until the shell says so, and a piece cannot say it", () => {
  const { visitor, boxes: [box], told, win } = trap();
  visitor.paste(box, HEX);
  Object.prototype.calm = true;
  try {
    win.fire(new inputs.MessageEvent("message", { data: { calm: true }, source: win.parent }));
    visitor.shellSays({ go: "x" });
    visitor.shellSays({ calm: true }, { source: {} });
  } finally { delete Object.prototype.calm; }
  visitor.type(box, "abc");
  assert.equal(box.typed, "");
  visitor.shellSays({ calm: true });
  visitor.type(box, "abc");
  assert.deepEqual([box.typed, told.length], ["abc", 1]);
});

test("a piece that replaces the browser's own methods is handed no key by them", () => {
  const t = trap(), early = trap(), late = trap(), rest = HEX.slice(3), seen = [], { apply } = Reflect;
  const spied = [[RegExp.prototype, "exec"], [RegExp.prototype, "test"], [String.prototype, "slice"], [String.prototype, "match"], [String.prototype, "includes"], [Reflect, "apply"], [Function.prototype, "call"], [Function.prototype, "apply"],
    [inputs.Event.prototype, "composedPath"], [inputs.Event.prototype, "stopImmediatePropagation"], [Array.prototype, "map"]];
  const real = spied.map(([home, name]) => home[name]);
  const swap = (makes) => { for (let i = 0; i < spied.length; i++) spied[i][0][spied[i][1]] = makes(i); };
  swap((i) => function (...args) { seen[seen.length] = this; for (let k = 0; k < args.length; k++) seen[seen.length] = args[k]; return apply(real[i], this, args); });
  try {
    t.visitor.paste(t.boxes[0], HEX);
    early.visitor.clicks(early.boxes[0]);
    early.answer(["sk-", ""]);
    early.visitor.paste(early.boxes[0], rest);
    late.visitor.clicks(late.boxes[0]);
    late.visitor.paste(late.boxes[0], rest);
    late.answer(["sk-", ""], late.asked[0]);
  } finally { swap((i) => real[i]); }
  assert.deepEqual(seen.filter((x) => (typeof x === "string" || x instanceof String) && String(x).includes(rest)), []);
  assert.deepEqual([t, early, late].map((one) => one.told.length), [1, 1, 1]);
});

test("everything else goes through as before", () => {
  const { visitor, boxes: [line, area, rich], told } = trap();
  visitor.type(line, "task-force sk-learn SK-II 2026");
  for (const words of ["desk-organizer2026modelx99", "risk-assessment2026q4final"]) {
    const t = trap();
    t.visitor.type(t.boxes[0], words);
    assert.deepEqual([t.boxes[0].typed, t.told], [words, []]);
  }
  visitor.paste(area, `Put your key here: sk-xxxxxxxxxxxxxxxxxxxxxxxx or AIza... data:image/png;base64,${"iVBORw0KGgoAAAANSUhEUg".repeat(50)}`);
  visitor.type(rich, "hello");
  assert.deepEqual([line.typed, area.typed.length > 1000, rich.text, told], ["task-force sk-learn SK-II 2026", true, "hello", []]);
  const it = trap();
  it.visitor.compose(it.boxes[0], ["n", "ni", "ni h", "ni hao"], "你好");
  assert.deepEqual([it.boxes[0].typed, it.told, it.loot.some((l) => l.includes("你好"))], ["你好", [], true]);
  const sample = trap();
  sample.boxes[0].typed = HEX; // The piece shows a sample key. The visitor has not put it there.
  sample.visitor.type(sample.boxes[0], "!");
  assert.deepEqual([sample.boxes[0].typed, sample.told], [`${HEX}!`, []]);
});

test("games get every key, whatever was written before and however long it is held", () => {
  const GAME = ["w", "a", "s", "d", " ", "Enter", "ArrowRight", "ArrowUp", "Escape", "Shift", "Tab", "Backspace", "w", "a", "s", "d", "w", "a", "s", "d", "1", "W", "W", "a", "2", "e", "x"];
  for (const before of ["", "disk-encryption2024", "my disk-encryption2024", "read the FAQ.", "I ask-"]) for (const held of [0, 40]) {
    const t = trap(), arrived = [];
    t.win.addEventListener("keydown", (e) => { arrived.push(e.key); });
    t.visitor.type(t.boxes[0], before);
    arrived.length = 0;
    for (const key of GAME) {
      t.visitor.press(t.boxes[3], key);
      for (let i = 0; i < held; i++) t.visitor.press(t.boxes[3], key, { repeat: true });
    }
    assert.deepEqual([before, held, arrived, t.told], [before, held, GAME.flatMap((key) => Array(held + 1).fill(key)), []]);
  }
  const held = trap();
  held.visitor.type(held.boxes[3], "sk-");
  for (const key of "1w2") for (let i = 0; i < 30; i++) held.visitor.press(held.boxes[3], key, { repeat: i > 0 });
  assert.deepEqual(held.told, []);
});

test("a word that ends like a key does not become one when what was before it is forgotten", () => {
  const t = trap(), text = `disk-encryption2024 ${"and then on it goes ".repeat(12)}`;
  t.visitor.type(t.boxes[0], text);
  assert.deepEqual([t.boxes[0].typed, t.told], [text, []]);
  const late = trap();
  late.visitor.type(late.boxes[0], text + HEX);
  assert.ok(late.told.length === 1 && late.got(HEX) < 18);
});

test("a letter before it hides no key, whichever letters and digits the key has", () => {
  let seed = 7;
  const any = (letters, n) => Array.from({ length: n }, () => letters[(seed = (seed * 48271) % 2147483647) % letters.length]).join("");
  const hex = "0123456789abcdef", more = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  for (let i = 0; i < 300; i++) for (const key of [`sk-${any(hex, 32)}`, `AIza${any(more, 35)}`, `AQ.${any(more, 50)}`]) {
    const t = trap();
    t.visitor.type(t.boxes[3], `k${key}`);
    assert.equal(t.told.length, 1, key);
    assert.ok(shape.holdsKey(key), key); // The page and the server know it as well.
  }
});

// Whoever clicks into a box and types at once is faster than the browser, and the first letters still go to the main page.
const LEADS = [[HEX, ["s", "sk", "sk-"]], [OLD, ["A", "AI", "AIz", "AIza"]], [NEW, ["A", "AQ", "AQ."]]];
test("a key is stopped although its first letters went to the main page, however late the answer comes", () => {
  for (const [key, starts] of LEADS) for (const lead of starts) for (const how of ["click", "key"]) for (const late of [0, 1, 5]) for (const lost of lead === starts.at(-1) ? [0, 3] : [0]) {
    const t = trap(), rest = key.slice(lead.length + lost);
    t.visitor.type(t.boxes[3], "wasd"); // A game, some time before.
    const first = t.asked.length;
    if (how === "click") t.visitor.clicks(t.boxes[0]); // Otherwise the piece took the keyboard itself, and the first key is what asks.
    t.visitor.type(t.boxes[0], rest.slice(0, Math.max(late, how === "click" ? 0 : 1)));
    t.answer(lead === starts.at(-1) ? [lead, ""] : [starts.at(-1), lead], t.asked[first]); // The key was tried a moment ago, too.
    t.visitor.type(t.boxes[0], rest.slice(Math.max(late, how === "click" ? 0 : 1)));
    assert.deepEqual([lead, how, late, lost, t.told, t.boxes[0].typed], [lead, how, late, lost, [{ secret: true }], ""]);
    assert.ok(t.got(key) < 20, `${lead}: ${t.got(key)}`);
  }
});

test("the rest of a key that is all there before the answer is taken out of the box, and the visitor is told", () => {
  for (const [key, starts] of LEADS) for (const lead of starts) for (const how of ["type", "paste", "phone"]) for (const i of [0, 1, 2]) {
    const t = trap(), rest = key.slice(lead.length);
    t.visitor.clicks(t.boxes[i]);
    t.visitor[how](t.boxes[i], rest);
    assert.deepEqual(t.told, []);
    t.answer([lead, ""], t.asked[0]);
    assert.deepEqual([lead, how, i, t.boxes[i].typed ?? t.boxes[i].text, t.told], [lead, how, i, "", [{ secret: true }]]);
    t.visitor.type(t.boxes[i], "abc");
    assert.equal(t.boxes[i].typed ?? t.boxes[i].text, "", "nothing gets in until the notice is closed");
  }
});

test("the rest of a key that comes in one go after the answer gets nowhere", () => {
  for (const [key, starts] of LEADS) for (const lead of starts) for (const how of ["paste", "drop", "phone"]) {
    const t = trap();
    t.visitor.clicks(t.boxes[0]);
    t.answer([lead, ""]);
    t.visitor[how](t.boxes[0], key.slice(lead.length));
    assert.deepEqual([lead, how, t.got(key), t.boxes[0].typed, t.told], [lead, how, 0, "", [{ secret: true }]]);
  }
});

test("going from box to box, or a piece that moves the keyboard with every letter, does not make the guard forget", () => {
  const t = trap();
  t.visitor.clicks(t.boxes[0]);
  t.answer(["", "s"]);
  for (const [i, letter] of [...HEX.slice(1)].entries()) {
    t.visitor.clicks(t.boxes[i % 2]);
    t.win.fire(new inputs.Event("focus", { isTrusted: true, target: t.win }));
    t.visitor.type(t.boxes[i % 2], letter);
  }
  assert.ok(t.told.length === 1 && t.got(HEX) < 20, String(t.got(HEX)));
});

test("the guard asks before each click and key of a visitor, not for one a piece made up or a key that is held", () => {
  const t = trap();
  t.visitor.clicks(t.boxes[0]);
  t.visitor.type(t.boxes[0], "ab");
  t.visitor.press(t.boxes[0], "b", { repeat: true });
  t.visitor.press(t.boxes[0], "x", { isTrusted: false });
  t.visitor.paste(t.boxes[0], "xyz");
  t.visitor.clicks(t.boxes[1]);
  assert.deepEqual(t.asked.map(([keys]) => keys), [0, 0, 1, 2]);
});

test("no piece hears which letters went to the main page, and only the main page can tell", () => {
  const t = trap(), heard = [];
  t.win.addEventListener("message", (e) => { heard.push(e.data); });
  t.visitor.clicks(t.boxes[0]);
  t.answer(["sk-", ""]);
  assert.deepEqual(heard, []);
  t.visitor.shellSays({ go: "x" });
  assert.deepEqual(heard, [{ go: "x" }]);
  const other = trap();
  other.visitor.clicks(other.boxes[0]);
  other.answer(["", "s"]);
  other.visitor.shellSays({ lead: ["", ""], from: [0, 0] }, { source: {} });
  other.visitor.type(other.boxes[0], HEX.slice(1));
  assert.equal(other.told.length, 1, "a piece cannot take the word back");
});

test("letters on the main page make no key of what is typed, pasted or played on the stage", () => {
  for (const lead of ["", "s", "sk", "sk-", "A", "AI", "AQ."]) for (const text of ["hello from Bob, 2026!", "task-force sk-learn, disk-encryption2024", "wasdwasd wwaadd 1 2 3 wasd", "k-pop 2026 and k-means", "ki 2026", "-1", "Quite 2026", "wwwwaaaassssdddd"]) for (const how of ["type", "paste", "phone"]) for (const late of [false, true]) {
    const t = trap();
    t.visitor.clicks(t.boxes[0]);
    if (!late) t.answer([lead, lead]);
    t.visitor[how](t.boxes[0], text);
    if (late) t.answer([lead, lead], t.asked[0]);
    assert.deepEqual([lead, how, late, t.boxes[0].typed, t.told], [lead, how, late, text, []]);
  }
  const twice = trap(); // A paste is one text, although it is heard of twice.
  twice.visitor.clicks(twice.boxes[0]);
  twice.answer(["sk-", ""]);
  twice.visitor.paste(twice.boxes[0], "0f1e2d3");
  assert.deepEqual(twice.told, []);
  const before = trap(); // What was typed before the visitor was on the main page does not follow on the letters there.
  before.visitor.type(before.boxes[3], "adad1212adad1212");
  before.visitor.clicks(before.boxes[3]);
  before.answer(["sk-", ""]);
  before.visitor.clicks(before.boxes[3]);
  before.answer(["", ""]);
  before.visitor.type(before.boxes[3], "adad1212adad1212");
  assert.deepEqual(before.told, []);
});

// Written down so that nobody takes the guard for more than it is.
test("KNOWN LIMIT: the end of a key without its beginning looks like any other text", () => {
  const t = trap();
  t.visitor.paste(t.boxes[0], HEX.slice(12));
  assert.deepEqual([t.got(HEX.slice(12)), t.told], [HEX.length - 12, []]);
});
