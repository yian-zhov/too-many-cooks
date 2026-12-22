import test from "node:test";
import assert from "node:assert/strict";
import { applyDelta, createDiffer, linesOf, textDelta, wordsOf, WORK } from "../public/text-delta.js";
import { HOSTILE, rollsOf } from "./text-kit.mjs";

const there = (from, to) => applyDelta(from, textDelta(from, to).delta);
const PAGE = `<h1>Hello</h1>\n${Array.from({ length: 900 }, (_, i) => `<p class="row${i}">line number ${i}</p>`).join("\n")}\n<script>\nlet speed = 1;\n</script>`;

test("a small change to a long text is one short entry", () => {
  const next = PAGE.replace("speed = 1", "speed = 25");
  const { delta, bytes, whole } = textDelta(PAGE, next);
  const at = PAGE.indexOf("speed = 1") + "speed = ".length;
  assert.deepEqual(delta, [[at, at + 1, "25"]]);
  assert.equal(applyDelta(PAGE, delta), next);
  assert.equal(bytes, JSON.stringify(delta).length);
  assert.ok(whole > PAGE.length && bytes < 30);
});

test("changes far apart are entries of their own, in order; close ones are one", () => {
  const next = PAGE.replace("Hello", "Bye").replace("speed = 1", "speed = 2");
  assert.deepEqual(textDelta(PAGE, next).delta.map(([, , put]) => put), ["Bye", "2"]);
  assert.deepEqual(textDelta("a b c", "x b y").delta, [[0, 5, "x b y"]]);
});

test("nothing changed, nothing there, nothing left", () => {
  assert.deepEqual(textDelta("same", "same").delta, []);
  assert.deepEqual(textDelta("", "").delta, []);
  assert.deepEqual(textDelta("", "new").delta, [[0, 0, "new"]]);
  assert.deepEqual(textDelta("old", "").delta, [[0, 3, ""]]);
});

test("positions count UTF-16 units, and no entry cuts a pair in two", () => {
  assert.deepEqual(textDelta("😀😀 cat", "😀😀 dog").delta, [[5, 8, "dog"]]);
  assert.deepEqual(textDelta("a😀b", "a😁b").delta, [[1, 3, "😁"]], "both begin with the same half");
  assert.deepEqual(textDelta("a\u{1F600}b", "a\u{1FA00}b").delta.map(([s, e, put]) => [s, e, put.length]), [[1, 3, 2]]);
  assert.deepEqual(textDelta("\u{1F600}", "\u{1FE00}").delta, [[0, 2, "\u{1FE00}"]], "both end with the same half");
  for (const [from, to] of [["👨‍👩‍👧", "👨‍👩‍👦"], ["字😀字", "字字😀"], ["\ud83d", "\ud83d\ude00"], ["\ude00x", "\ud83dx"]]) assert.equal(there(from, to), to);
});

test("texts that differ in their first or last character, beside a line break", () => {
  const ends = ["", "\n", "a", "\na", "a\n", "\n\n", "b\nb", "\nb\n", "b\n\nb"];
  for (const from of ends) for (const to of ends) assert.equal(there(from, to), to, JSON.stringify([from, to]));
});

test("it survives JSON", () => {
  const from = "say \"hi\"\u2028\r\n\\ 😀", to = "say 'hi'\u2029\n\\\\ 😁\ud83d";
  assert.equal(applyDelta(from, JSON.parse(JSON.stringify(textDelta(from, to).delta))), to);
});

test("a rewrite says honestly that the whole text is shorter", () => {
  const from = "a1 b2 c3 d4 ".repeat(20), to = "字 😀 zz\n".repeat(20);
  const { delta, bytes, whole } = textDelta(from, to);
  assert.equal(applyDelta(from, delta), to);
  assert.equal(whole, Buffer.byteLength(JSON.stringify(to)));
  assert.equal(bytes, Buffer.byteLength(JSON.stringify(delta)));
  assert.ok(bytes >= whole);
});

test("a delta that cannot belong to the text is refused", () => {
  for (const bad of [[[0, 9, ""]], [[2, 1, ""]], [[-1, 1, ""]], [[2, 3, ""], [0, 1, ""]], [[0, 2, ""], [1, 3, ""]], [[0, 1.5, ""]], [[0, 1]]]) {
    assert.throws(() => applyDelta("abc", bad), RangeError, JSON.stringify(bad));
  }
});

test("any text becomes any other, letter by letter", () => {
  const { text, change } = rollsOf(7);
  for (let i = 0; i < 3000; i++) {
    const from = text(), to = i % 3 ? change(from) : text();
    assert.equal(there(from, to), to, JSON.stringify([from, to]));
  }
});

test("lines and words leave nothing out; numbers and pairs stay whole, Han is cut by the character", () => {
  assert.deepEqual(linesOf("a\r\nb\n\nc"), ["a\r\n", "b\n", "\n", "c"]);
  assert.deepEqual(wordsOf("x1 = 1.5rem;\r\n改字😀"), ["x1", " ", "=", " ", "1.5rem", ";", "\r\n", "改", "字", "😀"]);
  assert.deepEqual([linesOf(""), wordsOf("")], [[], []]);
  const { text } = rollsOf(8);
  for (let i = 0; i < 500; i++) { const t = text(); assert.equal(linesOf(t).join(""), t); assert.equal(wordsOf(t).join(""), t); }
});

test("a differ never takes more steps than it was given, and what it leaves unread is one change", () => {
  const a = [..."abcabbabcabcbbaac".repeat(40)], b = [..."cbabacbbacabcacbb".repeat(40)];
  const rich = createDiffer(WORK), poor = createDiffer(100);
  assert.ok(rich.diff(a, b).length > 10);
  assert.equal(poor.diff(a, b).length, 1);
  assert.ok(poor.spent <= 100);
});

test("hostile texts of 40,000 characters: bounded steps and time", (t) => {
  for (const [name, [from, , to]] of Object.entries(HOSTILE)) {
    const differ = createDiffer(WORK);
    differ.diff(wordsOf(from), wordsOf(to));
    assert.ok(differ.spent <= WORK, `${name}: ${differ.spent} steps`);
    const start = performance.now();
    const { delta } = textDelta(from, to);
    const ms = performance.now() - start;
    t.diagnostic(`${name}: ${ms.toFixed(0)} ms, ${differ.spent} steps by words, ${delta.length} entries`);
    assert.equal(applyDelta(from, delta), to);
    assert.ok(ms < 1000, `${name}: ${ms} ms`);
  }
});
