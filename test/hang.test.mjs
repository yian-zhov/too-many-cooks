// The watchdog in the real main page script: which script is skipped after a stage has gone silent, and that none is after one was loaded again.
import test from "node:test";
import assert from "node:assert/strict";
import { menuFor, PROVIDERS } from "../server/cook-model.mjs";
import { wordsFor } from "../server/language.mjs";
import { openBrowser } from "./fake-dom.mjs";

let now = 1000;
Object.defineProperty(performance, "now", { value: () => now, configurable: true });
const browser = await openBrowser({ words: wordsFor("en"), menu: { demo: true, providers: menuFor(PROVIDERS) }, answer: async () => Response.json({}) });
const { $, sources, requests } = browser;
await import("../public/shell.js");

const frame = () => $("stage").children[0].contentWindow;
const fromStage = (data) => browser.page.dispatchEvent(Object.assign(new Event("message"), { source: frame(), data }));
const server = (state) => sources.at(-1).onmessage({ data: JSON.stringify({ page: "home", people: 1, here: 1, queued: 0, duels: [], jobs: [], order: [], previews: [], news: [], ...state }) });
const piece = (name, rev, jobId, run) => ({ page: "home", name, box: [0, 0, 9, 9], html: "<script>1</script>", rev, jobId, run });
const drawn = () => frame().heard.findLast((m) => m.pieces);
const shown = () => drawn().pieces.map((p) => p.jobId);
const crashes = () => requests.filter((r) => r.url.startsWith("/crash")).map((r) => JSON.parse(r.body));
const hang = () => { const old = frame(); now += 4000; browser.beats.forEach((beat) => beat()); assert.notEqual(frame(), old, "a new stage"); fromStage({ ready: true }); };
let rev = 0;
const show = (...pieces) => { now += 5000; fromStage({ beat: true }); server({ rev: ++rev, pieces }); };

test("a loop in an event is put down to the script that started last, not to the newest version", () => {
  fromStage({ ready: true });
  show(piece("cat", 1, "c1", "c1"), piece("dog", 2, "d1", "d1"));
  show(piece("cat", 3, "c2", "c1"), piece("dog", 2, "d1", "d1"));
  fromStage({ drawn: drawn().no, scripts: [["c2", "c1"], ["d1", "d1"]] });
  hang();
  assert.deepEqual(crashes(), [{ run: "d1" }]);
  assert.deepEqual(shown(), ["c2"]);
});

test("the open turn names the script, and a new color does not bring it back", () => {
  fromStage({ running: "c2", script: "c1" });
  hang();
  assert.deepEqual(crashes().at(-1), { run: "c1" });
  assert.deepEqual(shown(), []);
  show(piece("cat", 4, "c3", "c1"), piece("hat", 5, "h1", "h1"));
  assert.deepEqual(shown(), ["h1"]);
  show(piece("cat", 6, "c4", "c4"), piece("hat", 5, "h1", "h1"));
  assert.deepEqual(shown().sort(), ["c4", "h1"], "a new script may try again");
});

test("nobody is blamed for what an earlier stage ran, or for a list that is none", () => {
  const before = crashes().length;
  hang();
  for (const scripts of [undefined, 5, [], [null], [["x"]], [["x", 5]]]) { fromStage({ drawn: 1, scripts }); hang(); }
  assert.equal(crashes().length, before);
});

const loadAgain = () => { const old = $("stage").children[0]; old.onload(); old.onload(); assert.notEqual($("stage").children[0], old, "a new stage, because the page in the old one may be any"); };
const isPlaying = () => frame().heard.some((m) => m.pieces);
const click = () => { browser.gesture.isActive = true; fromStage({ touched: true }); browser.gesture.isActive = false; };

test("a piece that loads the page again gets a new stage with everything on it, and nobody is blamed", () => {
  const before = crashes().length;
  show(piece("game", 10, "g1", "g1"), piece("clock", 11, "k1", "k1"));
  fromStage({ drawn: drawn().no, scripts: [["g1", "g1"], ["k1", "k1"]] });
  fromStage({ running: "g1", script: "g1" });
  loadAgain();
  fromStage({ ready: true });
  assert.deepEqual([shown().sort(), crashes().length], [["g1", "k1"], before]);
  assert.ok(drawn().shared, "the shared data comes along, as with the first stage");
  assert.equal(drawn().enter, null);
});

test("a piece that does it again and again waits longer each time, but never more than ten seconds", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pass = (ms) => { now += ms; t.mock.timers.tick(ms); }, before = crashes().length;
  now += 60_000;
  const waits = [];
  for (let i = 0; i < 7; i++) {
    loadAgain();
    fromStage({ ready: true });
    let waited = 0;
    for (; !isPlaying(); waited += 100) { pass(100); fromStage({ beat: true }); assert.ok(waited < 20_000); }
    waits.push(waited);
  }
  assert.deepEqual(waits, [0, 1000, 2000, 4000, 8000, 10_000, 10_000]);
  assert.deepEqual([crashes().length, shown().sort()], [before, ["g1", "k1"]]);

  click(); // "Play again": what a visitor asked for does not wait, once for each stage.
  loadAgain();
  fromStage({ ready: true });
  assert.equal(isPlaying(), true);
  loadAgain();
  fromStage({ ready: true });
  assert.equal(isPlaying(), false);
  pass(10_000);
  assert.equal(isPlaying(), true);
  pass(10_000); // It has played for a while.
  loadAgain();
  fromStage({ ready: true });
  assert.equal(isPlaying(), true);
});

test("a piece that asks for a new stage after a click gets it at once, but only one for each click", () => {
  const old = frame(), before = crashes().length;
  fromStage({ again: true });
  assert.equal(frame(), old, "nobody clicked");
  click();
  fromStage({ again: true });
  assert.notEqual(frame(), old);
  const next = frame();
  fromStage({ ready: true });
  assert.deepEqual([isPlaying(), shown().sort(), crashes().length], [true, ["g1", "k1"], before]);
  fromStage({ again: true });
  assert.equal(frame(), next);
});

test("a stage cannot say by itself that somebody clicked", () => {
  loadAgain();
  fromStage({ ready: true });
  const before = isPlaying();
  fromStage({ touched: true });
  loadAgain();
  fromStage({ ready: true });
  assert.deepEqual([before, isPlaying()], [false, false]);
});

test("the keyboard stays in the crowd's page when it was there", () => {
  $("stage").children[0].focus();
  loadAgain();
  fromStage({ ready: true });
  assert.equal(document.activeElement, $("stage").children[0]);
  $("prompt").focus();
  loadAgain();
  fromStage({ ready: true });
  assert.equal(document.activeElement, $("prompt"));
});
