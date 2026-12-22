import test from "node:test";
import assert from "node:assert/strict";
import { sourceOf } from "../server/edits.mjs";
import { mergeFields, mergeText } from "../server/merge.mjs";
import { NOTE_LIMITS } from "../server/notes.mjs";
import { takeServerCode } from "../server/sandbox/extract.mjs";
import { HOSTILE, rollsOf } from "./text-kit.mjs";

const CAT = sourceOf({
  html: `<style>\n  .cat { color: orange; font-size: 20px; }\n  .tail { width: 4px; }\n</style>\n<h1>The cat</h1>\n<p>It sleeps all day.</p>\n<button>Pet</button>\n<script>\n  let speed = 1;\n  let size = 2;\n  root.querySelector("button").onclick = () => size++;\n</script>`,
  code: `let pets = 0;\nshared.on("pet", () => pets++);`,
});
const clean = (text) => ({ text, overlaps: [] });
const both = (base, live, next) => mergeText(base, live, next);

test("ten changes to the same version that do not touch each other are all there", () => {
  const swaps = [
    ["orange", "teal"], ["20px", "32px"], ["width: 4px", "width: 9px"], ["The cat", "The big cat"], ["all day", "all night"],
    ["<button>Pet</button>", "<button>Pet</button>\n<button>Feed</button>"], ["speed = 1", "speed = 3"],
    ["  let size = 2;\n", "  let size = 2;\n  let mood = 0;\n"], ["size++", "size += 5"], ["let pets = 0", "let pets = 100"],
  ];
  const { text, overlaps } = swaps.reduce((had, [from, to]) => {
    const { text, overlaps } = mergeText(CAT, had.text, CAT.replace(from, to));
    return { text, overlaps: [...had.overlaps, ...overlaps] };
  }, clean(CAT));
  assert.equal(text, swaps.reduce((now, [from, to]) => now.replace(from, to), CAT));
  assert.deepEqual(overlaps, []);
  assert.match(takeServerCode(text).code, /pets = 100/);
});

test("two changes in one line are both kept", () => {
  assert.deepEqual(both(".a { color: red; top: 1px }", ".a { color: blue; top: 1px }", ".a { color: red; top: 7px }"), clean(".a { color: blue; top: 7px }"));
  assert.deepEqual(both("left 1.5rem", "left 2.5rem", "right 1.5rem"), clean("right 2.5rem"));
  assert.deepEqual(both("猫在睡觉", "狗在睡觉", "猫在跑步"), clean("狗在跑步"));
});

test("where both changed the same place the later one wins, there alone, and it is told what was covered", () => {
  const live = CAT.replace("orange", "teal").replace("speed = 1", "speed = 5"), next = CAT.replace("orange", "pink").replace("The cat", "A cat");
  const { text, overlaps } = mergeText(CAT, live, next);
  assert.equal(text, CAT.replace("orange", "pink").replace("speed = 1", "speed = 5").replace("The cat", "A cat"));
  assert.deepEqual(overlaps, [{ at: text.indexOf("pink"), was: "orange", lost: "teal", won: "pink" }]);
});

test("several covered places are told one by one, each where it now stands", () => {
  const { text, overlaps } = mergeText("a 1\nb 1\nc 1\n", "a 2\nb 2\nc 1\nd\n", "zero\na 3\nb 1\nc 1\ne 9\n");
  assert.equal(text, "zero\na 3\nb 2\nc 1\nd\ne 9\n");
  assert.deepEqual(overlaps, [{ at: 7, was: "1", lost: "2", won: "3" }]);
});

test("the same change on both sides is there once and covers nothing", () => {
  const same = CAT.replace("orange", "teal").replace("</h1>", "</h1>\n<b>new</b>");
  assert.deepEqual(mergeText(CAT, same, same), clean(same));
  assert.deepEqual(both("a\nb\nc", "a\nx\nb\nc", "a\nx\nb\nC"), clean("a\nx\nb\nC"));
});

test("new lines at the same place are both kept, those that were live first", () => {
  assert.deepEqual(both("a\nz\n", "a\nmine\nz\n", "a\nyours\nz\n"), clean("a\nmine\nyours\nz\n"));
  assert.deepEqual(both("a", "a\nmine", "a\nyours"), clean("a\nmine\nyours"), "the last line has no line break");
  assert.deepEqual(both("a", "a\n", "a\nyours"), clean("a\n\nyours"));
});

test("new words at the same place are not strung together: the later ones win", () => {
  assert.deepEqual(both("let x;", "let x = 1;", "let x = 2;"), { text: "let x = 2;", overlaps: [{ at: 5, was: "", lost: " = 1", won: " = 2" }] });
});

test("one side deletes what the other changes", () => {
  const base = "top\nit is red\nend", without = "top\nend", changed = "top\nit is blue\nend";
  const kept = mergeText(base, without, changed), gone = mergeText(base, changed, without);
  assert.equal(kept.text, changed);
  assert.deepEqual(kept.overlaps, [{ at: 4, was: "it is red\n", lost: "", won: "it is blue\n" }]);
  assert.equal(gone.text, without);
  assert.deepEqual(gone.overlaps, [{ at: 4, was: "it is red\n", lost: "it is blue\n", won: "" }]);
  assert.deepEqual(both("a\nb\nc", "b\nc", "a\nb"), clean("b"), "two deletions apart from each other");
});

test("empty texts", () => {
  assert.deepEqual(both("", "", ""), clean(""));
  assert.deepEqual(both("", "", "new"), clean("new"));
  assert.deepEqual(both("", "live", ""), clean("live"));
  assert.deepEqual(both("gone", "", ""), clean(""));
  assert.deepEqual(both("", "a\nb", "c\nd"), { text: "c\nd", overlaps: [{ at: 0, was: "", lost: "a\nb", won: "c\nd" }] }, "two pieces made at once are never strung together");
  assert.deepEqual(both("old", "", "new"), { text: "new", overlaps: [{ at: 0, was: "old", lost: "", won: "new" }] });
});

test("Windows line breaks stay, also when only one side has them", () => {
  assert.deepEqual(both("a\r\nb\r\nc", "A\r\nb\r\nc", "a\r\nb\r\nc\r\nd"), clean("A\r\nb\r\nc\r\nd"));
  assert.deepEqual(both("a\r\nb 1\r\nc", "a\r\nb 2\r\nc", "a\nb 1\nc"), clean("a\nb 2\nc"));
});

test("one very long line without a break is merged by words", () => {
  const base = Array.from({ length: 5000 }, (_, i) => `.r${i}{top:1px}`).join("");
  const { text, overlaps } = mergeText(base, base.replace(".r7{top:1px}", ".r7{top:2px}"), base.replace(".r4000{top:1px}", ".r4000{top:3px}"));
  assert.equal(text, base.replace(".r7{top:1px}", ".r7{top:2px}").replace(".r4000{top:1px}", ".r4000{top:3px}"));
  assert.deepEqual(overlaps, []);
});

test("a side that changed nothing gives way to the other; a text merged with itself stays", () => {
  const { text, change } = rollsOf(11);
  for (let i = 0; i < 3000; i++) {
    const base = text(), other = i % 2 ? change(base) : text(), say = JSON.stringify([base, other]);
    assert.deepEqual(mergeText(base, base, other), clean(other), say);
    assert.deepEqual(mergeText(base, other, base), clean(other), say);
    assert.deepEqual(mergeText(base, other, other), clean(other), say);
  }
});

test("whatever is merged, every overlap says truly what stands there, and only texts that came in come out", () => {
  const { text, change } = rollsOf(12);
  let seen = 0;
  for (let i = 0; i < 3000; i++) {
    const base = text(), live = change(base), next = change(base), say = JSON.stringify([base, live, next]);
    const merged = mergeText(base, live, next);
    let end = 0;
    for (const { at, was, lost, won } of merged.overlaps) {
      assert.equal(merged.text.slice(at, at + won.length), won, say);
      assert.ok(base.includes(was) && live.includes(lost) && next.includes(won) && lost !== won && at >= end, say);
      end = at + won.length;
      seen++;
    }
  }
  assert.ok(seen > 100);
});

test("what comes in is not changed", () => {
  const box = Object.freeze([1, 2, 30, 40]), notes = Object.freeze({ is: "a", keep: "b", open: "" });
  const piece = Object.freeze({ box, notes });
  assert.deepEqual(mergeFields(piece, piece, piece), { box: [1, 2, 30, 40], notes: { is: "a", keep: "b", open: "" } });
});

test("box: one moves it, the other makes it bigger, and both happen; the same number goes to the later one", () => {
  const of = (...box) => ({ box, notes: undefined });
  assert.deepEqual(mergeFields(of(1, 2, 30, 40), of(9, 2, 30, 40), of(1, 2, 60, 40)).box, [9, 2, 60, 40]);
  assert.deepEqual(mergeFields(of(1, 2, 30, 40), of(9, 2, 30, 40), of(5, 2, 30, 40)).box, [5, 2, 30, 40]);
  assert.deepEqual(mergeFields(null, of(9, 9, 9, 9), of(5, 2, 30, 40)).box, [5, 2, 30, 40], "both made the piece at once");
});

test("notes go field by field, and what must stay is kept from both sides within the limit", () => {
  const of = (is, keep, open) => ({ box: [0, 0, 10, 10], notes: { is, keep, open } });
  const base = of("a cat", "orange", "blinks");
  assert.deepEqual(mergeFields(base, of("a cat", "orange", ""), of("a big cat", "orange", "blinks")).notes, { is: "a big cat", keep: "orange", open: "" });
  assert.equal(mergeFields(base, of("a cat", "orange, purrs", ""), base).notes.keep, "orange, purrs");
  assert.equal(mergeFields(base, of("a cat", "orange, purrs", ""), of("a cat", "orange, has a hat", "")).notes.keep, "orange, has a hat\norange, purrs");
  assert.equal(mergeFields(base, of("", "same", ""), of("", "same", "")).notes.keep, "same");
  assert.equal(mergeFields(base, of("", "teal, purrs", ""), of("", "teal", "")).notes.keep, "teal, purrs", "one holds the other");
  const long = mergeFields(base, of("", "l".repeat(NOTE_LIMITS.keep), ""), of("", "n".repeat(300), "")).notes.keep;
  assert.equal(long.length, NOTE_LIMITS.keep);
  assert.ok(long.startsWith("n".repeat(300)) && long.endsWith("l"));
  assert.deepEqual(mergeFields({ box: [0, 0, 10, 10] }, { box: [0, 0, 10, 10] }, { box: [0, 0, 10, 10] }).notes, { is: "", keep: "", open: "" }, "old pieces have no notes");
});

test("hostile texts of 40,000 characters are merged in bounded time", (t) => {
  for (const [name, [base, live, next]] of Object.entries(HOSTILE)) {
    const start = performance.now();
    const { text, overlaps } = mergeText(base, live, next);
    const ms = performance.now() - start;
    t.diagnostic(`${name}: ${ms.toFixed(0)} ms, ${overlaps.length} overlaps, ${text.length} characters`);
    assert.ok(ms < 1000, `${name}: ${ms} ms`);
    assert.equal(mergeText(base, live, live).text, live);
  }
});
