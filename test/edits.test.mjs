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

// What a model really answered on 2026-12-21, asked for thicker borders: the old theme once more, with the edit inside it.
const REAL_MIXED = `{"notes":{"is":"Cream buttons, parchment serif type","keep":"Cream buttons","open":""}}
<style>
button { border: 2px solid #222 !important; background: #ffe9b0 !important; color: #222 !important; }
h1, p, b { font-family: Georgia, serif !important; }
<<<<<<< SEARCH
button { border: 2px solid #222 !important; background: #ffe9b0 !important; color: #222 !important; }
=======
button { border: 5px solid #222 !important; background: #ffe9b0 !important; color: #222 !important; }
>>>>>>> REPLACE
</style>`;
const SWAP = edit("let speed = 1;", "let speed = 2;"), WHOLE = "<b>dog</b>";

test("complete code with edits in it or behind it goes back to the model, wherever the answer is cut", () => {
  const cases = {
    "a real answer": REAL_MIXED,
    "behind the code": `{}\n${WHOLE}\n${SWAP}`,
    "indented, with the line ends of Windows": `{}\n<style>\n  ${SWAP.replaceAll("\n", "\r\n  ")}</style>`,
    "begun and not finished": `{}\n${WHOLE}\n<<<<<<< SEARCH`,
    "only the end of one": `{}\n${WHOLE}\n>>>>>>> REPLACE\n`,
    "behind words": `{}\nHere are the edits:\n${SWAP}`,
    "in server code": `{}\n${WHOLE}<script type="server">\n${SWAP}</script>`,
    "behind a check": `{}\n<script type="check">return { ok: true, saw: "" };</script>\n${SWAP}`,
    "behind a closed fence": `{}\n\`\`\`html\n${WHOLE}\n\`\`\`\n${SWAP}`,
    "in a fence of its own": `{}\n\`\`\`html\n${WHOLE}\n\`\`\`\n\`\`\`\n${SWAP}\`\`\``,
  };
  for (const [name, answer] of Object.entries(cases)) {
    for (const size of [1, 7, 1000]) assert.throws(() => read(answer, { size }), mendable(/one or the other.*only edits.*only the complete code/s), `${name}, ${size}`);
  }
  assert.throws(() => read(REAL_MIXED, { old: null }), mendable(/no code yet.*complete code/s), "edits are not offered where there is nothing to edit");
  const kept = createAnswerReader({ plan: PLAN, old: OLD, kept: { html: WHOLE } });
  kept.push(cases["behind a check"]);
  assert.throws(() => kept.finish(), mendable(/one or the other/), "nor is the kept change replaced by markers");
});

test("an answer that changes nothing goes back to the model, however it is written", () => {
  const same = sourceOf(OLD), swap = edit("let speed = 1;", "let speed = 1;"), CHECK = '<script type="check">return { ok: true, saw: "" };</script>';
  for (const body of [same, `\n${same}\n`, `\`\`\`html\n${same}\n\`\`\``, swap, `${swap}${CHECK}`, `${same}\n${CHECK}`, `${SWAP}${edit("let speed = 2;", "let speed = 1;")}`]) {
    for (const head of ["{}", '{"box":[1,2,30,40]}', '{"notes":{"is":"new words"}}']) assert.throws(() => read(`${head}\n${body}`), mendable(/the same as before.*nothing was changed.*request/s), `${head} ${body}`);
  }
});

test("a new box, other server code or a new check for a kept change is a change", () => {
  const same = sourceOf(OLD);
  assert.deepEqual(read(`{"box":[1,2,60,40]}\n${same}`).box, [1, 2, 60, 40]);
  assert.equal(read(`{}\n${same.replace("= 7", "= 8")}`).code, "let secret = 8;");
  assert.equal(read(`{}\n${OLD.html}`).code, "", "server code that was left out is gone");
  assert.equal(read(`{}\n${same}`, { old: null }).code, OLD.code, "nothing was there before");
  const kept = createAnswerReader({ plan: PLAN, old: OLD, kept: { html: "<b>dog</b>" } });
  kept.push('{}\n<script type="check">return { ok: true, saw: "" };</script>');
  assert.equal(kept.finish().html, "<b>dog</b>");
});

test("an edit that swallowed the next one is not applied", () => {
  const swallowed = `<<<<<<< SEARCH\nlet speed = 1;\n=======\nlet speed = 2;\n${edit("let size = 1;", "let size = 2;")}`, reader = readerFor();
  reader.push(`{}\n${swallowed}`);
  assert.equal(reader.html, "", "nor shown");
  assert.throws(() => reader.finish(), mendable(/Edit 1 of 1.*marker line/s));
});

test("a piece may write about conflicts and edits, as long as no line is one of our markers", () => {
  const pieces = [
    "<pre>\n&lt;&lt;&lt;&lt;&lt;&lt;&lt; SEARCH\nold\n=======\nnew\n&gt;&gt;&gt;&gt;&gt;&gt;&gt; REPLACE\n</pre>",
    "<script>const conflict = `\n<<<<<<< HEAD\nmine\n=======\nyours\n>>>>>>> feature\n`;</script>",
    `<script>const lines = ["<<<<<<< SEARCH", "=======", ">>>>>>> REPLACE"];\nconst text = "<<<<<<< SEARCH\\nold";</script>`,
    "<p>It begins with <<<<<<< SEARCH\nand >>>>>>> REPLACE is its end.</p>",
    "<<<<<<< SEARCHING\n>>>>>>> REPLACED\n<b>x</b>",
  ].map((html) => `<h1>Edits</h1>\n${html}`);
  for (const html of pieces) for (const size of [1, 7, 1000]) assert.equal(read(`{}\n${html}`, { size }).html, html);
  assert.equal(read(`{}\n${edit("<b>cat</b>", pieces[1])}`).html, OLD.html.replace("<b>cat</b>", () => pieces[1]));
});

test("viewers never see a marker, not even the start of one, and the preview only ever grows", () => {
  for (const answer of [REAL_MIXED, `{}\n<b>a</b>\n<i\n>b</i>\n  ${SWAP}<b>c</b>`, `{}\n<b>a</b>\n>>>>>>> REPLACE\n<b>c</b>`]) {
    const reader = readerFor();
    let last = "";
    for (const c of answer) {
      reader.push(c);
      assert.equal(/<<|>>|SEARCH|REPLACE/.test(reader.html + reader.tail), false, reader.html);
      assert.ok(reader.html.startsWith(last), `${last} -> ${reader.html}`);
      last = reader.html;
    }
    assert.match(last, /<\/?b>|button/, "what stands before it is shown");
  }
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
