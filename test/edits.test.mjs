import test from "node:test";
import assert from "node:assert/strict";
import { applyEdits, readEdits, sourceOf } from "../server/edits.mjs";
import { mergeNotes, NOTE_LIMITS } from "../server/notes.mjs";
import { createAnswerReader, MAX_HTML } from "../server/patch.mjs";

export const edit = (search, replace) => `<<<<<<< SEARCH\n${search}\n=======\n${replace}\n>>>>>>> REPLACE\n`;
const PLAN = { action: "put", page: "home", target: "cat", box: [1, 2, 30, 40] };
const OLD = { page: "home", name: "cat", box: [1, 2, 30, 40], html: "<b>cat</b>\n<script>let speed = 1;\nlet size = 1;</script>", code: "let secret = 7;", notes: { is: "a cat", keep: "it is orange", open: "" } };
const readerFor = (old = OLD) => createAnswerReader({ plan: PLAN, old });
const mendable = (words) => (err) => err.kind === "mendable" && words.test(err.message);

function read(answer, { old, size = answer.length } = {}) {
  const reader = readerFor(old);
  for (let i = 0; i < answer.length; i += size) reader.push(answer.slice(i, i + size));
  return reader.finish();
}

test("edits are applied one after the other, wherever the answer is cut", () => {
  const answer = `{}\n${edit("let speed = 1;", "let speed = 2;")}\n${edit("let speed = 2;\nlet size = 1;", "let speed = 3;")}`;
  for (const size of [1, 2, 7, 1000]) {
    const { html, code, box } = read(answer, { size });
    assert.equal(html, "<b>cat</b>\n<script>let speed = 3;</script>");
    assert.deepEqual([code, box], ["let secret = 7;", [1, 2, 30, 40]]);
  }
});

test("text is put in as it stands, may be deleted, and may be server code", () => {
  assert.match(read(`{}\n${edit("let speed = 1;", "let speed = `$&$1`;")}`).html, /`\$&\$1`/);
  assert.equal(read(`{}\n${"<<<<<<< SEARCH\nlet speed = 1;\n=======\n>>>>>>> REPLACE\n"}`).html, "<b>cat</b>\n<script>\nlet size = 1;</script>");
  assert.equal(read(`{}\n${edit("let secret = 7;", "let secret = 8;")}`).code, "let secret = 8;");
  assert.match(sourceOf(OLD), /<script type="server">let secret = 7;<\/script>$/);
});

test("an edit that does not match exactly once goes back to the model, which is told which one and why", () => {
  const good = edit("let speed = 1;", "let speed = 2;");
  const cases = [
    [`${good}${edit("let sped = 1;", "x")}`, /Edit 2 of 2.*not in the code.*let sped = 1;/s],
    [edit("let s", "x"), /Edit 1 of 1.*3 times/s],
    ["<<<<<<< SEARCH\n\n=======\nx\n>>>>>>> REPLACE", /Edit 1 of 1.*empty/s],
    [`${good}<<<<<<< SEARCH\nlet size = 1;\n=======\nx`, /not finished/],
    ["<<<<<<< SEARCH\nlet size", /not finished/],
  ];
  for (const [body, words] of cases) assert.throws(() => read(`{}\n${body}`), mendable(words), body);
  assert.throws(() => read(`{}\n${good}`, { old: null }), mendable(/no code yet/));
});

test("a piece cannot grow past its limit by edits, nor by letters that cost more tokens", () => {
  const big = "x".repeat(MAX_HTML - 50);
  assert.throws(() => read(`{}\n${edit("<b>cat</b>", big)}`), /too much code/);
  assert.throws(() => read(`{}\n<b>${"字".repeat(20_000)}</b>`), /too much code/);
});

test("whole new code is still welcome, and the first line may move the piece", () => {
  const patch = read(`{"box":[5,5,200,20],"notes":{"is":"a dog"}}\n<b>dog</b>`);
  assert.deepEqual(patch, { ...PLAN, box: [5, 5, 100, 20], html: "<b>dog</b>", code: "", check: "", notes: { is: "a dog", keep: "it is orange", open: "" } });
});

test("the preview shows finished edits and never server code", () => {
  const seen = [], reader = readerFor();
  const answer = `{}\n${edit("let secret = 7;", "let secret = 99;")}${edit("<b>cat</b>", "<b>dog</b>")}${edit("<b>dog</b>", `<i>x</i><script type="server">let secret2;</script>`)}`;
  for (const c of answer) { reader.push(c); seen.push(reader.html, reader.tail); }
  assert.equal(seen.some((s) => /secret|SEARCH/.test(s)), false);
  assert.equal(seen[0], "", "nothing before the first edit is finished");
  assert.ok(seen.includes(OLD.html.replace("cat", "dog")) && seen.includes("<b>dog</b>"));
});

test("notes keep to their limits, and what the model leaves out stays", () => {
  const long = mergeNotes({ is: "x".repeat(9999), keep: ["a"], open: "broken\njump", extra: "y" }, OLD.notes);
  assert.deepEqual(Object.keys(long), ["is", "keep", "open"]);
  assert.equal(long.is.length, NOTE_LIMITS.is);
  assert.deepEqual([long.keep, long.open], ["it is orange", "broken\njump"]);
  assert.deepEqual(mergeNotes(undefined, undefined), { is: "", keep: "", open: "" });
  assert.deepEqual(mergeNotes("text", OLD.notes), OLD.notes);
});

test("a piece of code with many edits is read in order", () => {
  const edits = readEdits(`${edit("a", "b")}some words\n${edit("c\n\nd", "")}`);
  assert.deepEqual(edits, [{ search: "a", replace: "b" }, { search: "c\n\nd", replace: "" }]);
  assert.equal(applyEdits("a c\n\nd", edits), "b ");
});
