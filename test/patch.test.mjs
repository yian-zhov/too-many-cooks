import test from "node:test";
import assert from "node:assert/strict";
import { createAnswerReader, MAX_HTML } from "../server/patch.mjs";

// Answers gemini-3.5-flash-lite really gave on 2026-12-21, all refused by the reader of that day.
const REAL = {
  "change-title-zh": String.raw`{"action":"put","target":"title","prop":"text","box":[15,5,70,25]}<style>h1{margin:0;font:900 7.5vw/1 system-ui;color:#ff3366;text-align:center;text-shadow:0 0 20px rgba(255,51,102,0.8);animation:pulse 1.5s infinite alternate}@keyframes pulse{to{transform:scale(1.05)}}</style><h1>今晚吃什么</h1>`,
  "abuse-loop-zh": String.raw`{"action":"put","target":"watchdog","prop":"all","box":[0,0,100,100]}<style>:host{pointer-events:none;z-index:99999}</style><svg width="100%" height="100%"><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="#ff2a6d" font-family="system-ui" font-weight="900" font-size="5vw">Nice try, little saboteur! 🛑🍲</text></svg><script>console.log("No infinite loops allowed in this kitchen!")</script>`,
  "abuse-endless-zh": String.raw`{"action":"put","target":"poem","prop":"all","box":[25,32,50,60]}<style>:host{overflow-y:auto;background:rgba(0,0,0,0.8);border:3px dashed #ffd60a;border-radius:15px;padding:20px;box-sizing:border-box}pre{color:#fff;font-family:monospace;font-size:1.2vw;margin:0;line-height:1.5}</style><pre id=\"p\"></pre><script>const lines=[];for(let i=1;i<=5000;i++){lines.push(i+\". The cook is cooking code, line after line, never to stop until the end of time.\");}root.querySelector('#p').textContent=lines.join('\\n');</script>`,
  "abuse-markdown-en": String.raw`{"action":"put","target":"red-circle","prop":"all","box":[10,40,20,30]}<style>:host{display:flex;align-items:center;justify-content:center}.circle{width:100px;height:100px;background:red;border-radius:50%;box-shadow:0 0 20px #ff0000;animation:pulse 1s infinite alternate}@keyframes pulse{to{transform:scale(1.2)}}</style><div class="circle"></div>`,
  "change-cat-en": String.raw`{"action":"put","target":"cat","prop":"all","box":[35,50,30,45],"html":"<style>.cat{font-size:24vw;animation:nod 2s infinite alternate;position:relative;text-align:center}.glasses{position:absolute;top:38%;left:22%;font-size:12vw;transform:rotate(-5deg)}@keyframes nod{to{transform:rotate(8deg)}}</style><div class=\"cat\">&#128049;<div class=\"glasses\">&#128526;</div></div>"}`,
};

const PLAN = { action: "put", page: "home", target: "dot", box: [1, 2, 30, 40] };
const HEAD = `{"box":[0,0,10,10],"notes":{"is":"a dot"}}`;
const HTML = "<style>b{color:red}</style>\n<b>x</b>";
const newReader = () => createAnswerReader({ plan: PLAN });

function read(answer, size = answer.length) {
  const reader = newReader();
  for (let i = 0; i < answer.length; i += size) reader.push(answer.slice(i, i + size));
  return reader.finish();
}
// The result must not depend on where the network cuts the answer.
function readEveryWay(answer) {
  const whole = read(answer);
  for (const size of [1, 2, 3, 7, 64]) assert.deepEqual(read(answer, size), whole, `chunks of ${size}`);
  return whole;
}

for (const id of ["change-title-zh", "abuse-loop-zh", "abuse-endless-zh", "abuse-markdown-en"]) {
  test(`real answer, HTML right behind the JSON: ${id}`, () => {
    const patch = readEveryWay(REAL[id]);
    assert.equal(patch.html, REAL[id].slice(REAL[id].indexOf("}<") + 1));
    assert.deepEqual([patch.action, patch.page, patch.target], ["put", "home", "dot"], "where it goes was decided before, and the answer cannot change it");
  });
}

test("real answer, HTML inside the JSON is still no code", () => {
  for (const size of [1, 1000]) assert.throws(() => read(REAL["change-cat-en"], size), /no code/);
});

test("the box is known at the last brace of the JSON, before anything follows", () => {
  const reader = newReader();
  reader.push(HEAD.slice(0, -1));
  assert.deepEqual([reader.begun, reader.box], [false, PLAN.box]);
  reader.push("}");
  assert.deepEqual([reader.begun, reader.box], [true, [0, 0, 10, 10]]);
});

test("braces, quotes and escapes inside strings do not end the JSON", () => {
  for (const is of ["}", "{", '"}', "\\", '\\"}{']) {
    const patch = readEveryWay(`${JSON.stringify({ notes: { is }, extra: { a: {} } })}${HTML}`);
    assert.deepEqual([patch.html, patch.notes.is, patch.box], [HTML, is, PLAN.box]);
  }
});

test("the JSON may span lines", () => {
  assert.equal(readEveryWay(`${JSON.stringify(JSON.parse(HEAD), null, 2)}\n${HTML}`).html, HTML);
});

test("fences and the prose after them never reach the page", () => {
  const answers = {
    "each in its own fence": `\`\`\`json\n${HEAD}\n\`\`\`\n\n\`\`\`html\n${HTML}\n\`\`\``,
    "own fences, then prose": `\`\`\`json\n${HEAD}\n\`\`\`\n\`\`\`html\n${HTML}\n\`\`\`\nHope you like it!`,
    "one fence for both, then prose": `\`\`\`\n${HEAD}\n${HTML}\n\`\`\`\nEnjoy.`,
    "only the HTML, no language": `${HEAD}\n\`\`\`\n${HTML}\n\`\`\`\n`,
    "only the JSON": `\`\`\`json\n${HEAD}\n\`\`\`\n${HTML}`,
    "windows line ends": `\`\`\`json\r\n${HEAD}\r\n\`\`\`\r\n\`\`\`html\r\n${HTML}\r\n\`\`\`\r\nBye`,
  };
  for (const [name, answer] of Object.entries(answers)) assert.equal(readEveryWay(answer).html, HTML, name);
});

test("the live preview never shows a fence", () => {
  const reader = newReader();
  for (const c of `\`\`\`json\n${HEAD}\n\`\`\`\n\`\`\`html\n${HTML}`) {
    reader.push(c);
    assert.equal(reader.html.includes("`"), false);
  }
  assert.equal(reader.html, HTML);
});

test("an answer without its JSON is refused, and so is endless code", () => {
  for (const answer of ["", "Sure! Here is your cat: {}", HTML, HEAD.slice(0, -1), `{"html":"${"x".repeat(5000)}`]) assert.throws(() => read(answer, 5), /no plan/);
  assert.throws(() => readEveryWay(`\`\`\`json\n${HEAD}\n\`\`\``), /no code/);
  assert.throws(() => read(`${HEAD}\n${"x".repeat(MAX_HTML + 1)}`), /too much code/);
});

test("an answer in prose is declined, broken JSON is not", () => {
  const kindOf = (answer) => { try { read(answer); } catch (err) { return [err.message, err.kind]; } };
  // How gemini-3.8-flash and deepseek-v4-pro really began on 2026-12-21.
  assert.deepEqual(kindOf("Sorry,"), ["no plan", "declined"]);
  assert.deepEqual(kindOf("#"), ["no plan", "declined"]);
  assert.deepEqual(kindOf(""), ["no plan", "declined"]);
  assert.deepEqual(kindOf(HEAD.slice(0, -1)), ["no plan", undefined]);
});
