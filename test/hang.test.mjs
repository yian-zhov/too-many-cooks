// The watchdog in the real main page script: which script is skipped after a stage has gone silent.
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
