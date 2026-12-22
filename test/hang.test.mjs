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
const wait = (ms) => { for (; ms > 0; ms -= 500) { now += 500; browser.beats.forEach((beat) => beat()); } };
const hang = () => { const old = frame(); wait(6000); assert.notEqual(frame(), old, "a new stage"); fromStage({ ready: true }); };
let rev = 0;
const show = (...pieces) => { now += 5000; fromStage({ beat: true }); server({ rev: ++rev, pieces }); };

const listed = (...scripts) => fromStage({ drawn: drawn().no, scripts });
const note = () => ($("held").hidden ? null : $("held-say").textContent.replace(/[\u2068\u2069]/g, ""));

test("a script that was ended from the inside is skipped at once and reported, and everything else goes on where it was", () => {
  fromStage({ ready: true });
  show(piece("cat", 1, "c1", "c1"), piece("dog", 2, "d1", "d1"));
  listed(["c1", "c1"], ["d1", "d1"]);
  const old = frame();
  fromStage({ stuck: "c1" });
  fromStage({ stuck: "c1" });
  assert.equal(frame(), old);
  assert.deepEqual([crashes(), shown(), note()], [[{ run: "c1" }], ["d1"], "Not running here, because it froze this page: cat"]);
  now += 2500; // public/steady.js
  $("held-run").onclick();
  assert.deepEqual([shown(), note()], [["c1", "d1"], null], "the visitor wants it back");
  fromStage({ stuck: 5 });
  assert.equal(crashes().length, 1);
});

test("a hang that no turn explains is put down to nobody, and the next stage gives turns for everything", () => {
  const before = crashes().length;
  assert.equal(drawn().careful, false);
  hang();
  assert.deepEqual([crashes().length, shown(), drawn().careful], [before, ["c1", "d1"], true]);
  listed(["d1", "d1"], ["c1", "c1"]);
  hang();
  assert.deepEqual([crashes().length, shown(), note()], [before, ["d1"], "Not running here, because it froze this page: cat"], "held back here alone");
  $("held-run").onclick();
});

test("the open turn names the script, and a new color does not bring it back", () => {
  show(piece("cat", 3, "c2", "c1"), piece("dog", 2, "d1", "d1"));
  fromStage({ running: "c2", script: "c1" });
  hang();
  assert.deepEqual(crashes().at(-1), { run: "c1" });
  assert.deepEqual(shown(), ["d1"]);
  show(piece("cat", 4, "c3", "c1"), piece("hat", 5, "h1", "h1"));
  assert.deepEqual(shown(), ["h1"]);
  show(piece("cat", 6, "c4", "c4"), piece("hat", 5, "h1", "h1"));
  assert.deepEqual(shown().sort(), ["c4", "h1"], "a new script may try again");
});

test("nobody is held back for what an earlier stage ran, or for a list that is none", () => {
  const before = crashes().length;
  hang();
  for (const scripts of [undefined, 5, [], [null], [["x"]], [["x", 5]]]) { fromStage({ drawn: 1, scripts }); hang(); }
  assert.deepEqual([crashes().length, shown().sort()], [before, ["c4", "h1"]]);
});

test("a page that was busy itself, asleep or out of sight does not take the stage for hung", () => {
  const old = frame();
  fromStage({ running: "h1", script: "h1" });
  for (const ms of [3000, 8000, 3_600_000]) { now += ms; browser.beats.forEach((beat) => beat()); wait(3000); fromStage({ beat: true }); }
  document.hidden = true;
  wait(60_000);
  document.hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  wait(3000);
  assert.equal(frame(), old);
  fromStage({ ran: "h1" });
});

test("the turn that is on is in the storage before the stage hears its go, and nowhere after it", () => {
  const kept = () => Object.keys(localStorage).filter((key) => key.startsWith("turn.")).map((key) => JSON.parse(localStorage[key])[0]);
  const { contentWindow } = $("stage").children[0], real = contentWindow.postMessage;
  let atGo = null;
  contentWindow.postMessage = (m) => { if (m.go) atGo = kept(); real(m); };
  fromStage({ running: "c4", script: "c4" });
  assert.deepEqual(atGo, ["c4"]);
  fromStage({ ran: "c4" });
  assert.deepEqual(kept(), []);
  contentWindow.postMessage = real;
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

test("only the stage itself can say whose turn it is or which script hung, not a piece on it", () => {
  now += 60_000; // The stages before it were loaded again too often to play at once.
  loadAgain();
  fromStage({ ready: true, seal: "s1" });
  now += 10_000;
  const say = (m) => fromStage({ ...m, seal: "s1" }), before = crashes().length, goes = () => frame().heard.filter((m) => m.go).length;
  say({ beat: true });
  server({ rev: ++rev, pieces: [piece("game", 20, "g2", "g2"), piece("clock", 21, "k2", "k2")] });
  for (const seal of [undefined, null, "", "s2"]) {
    fromStage({ stuck: "k2", seal });
    fromStage({ ready: true, seal });
    fromStage({ running: "k2", script: "k2", seal });
  }
  assert.deepEqual([crashes().length, goes(), shown().sort()], [before, 0, ["g2", "k2"]]);
  say({ running: "g2", script: "g2" });
  fromStage({ ran: "g2" });
  hang();
  assert.deepEqual(crashes().at(-1), { run: "g2" }, "nor can it take back what the stage said");
});
