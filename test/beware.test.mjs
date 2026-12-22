// The main page when a key is about to go where others can read it: the notice, and that nothing leaves the browser. All keys are made up.
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { menuFor, PROVIDERS } from "../server/cook-model.mjs";
import { wordsFor } from "../server/language.mjs";
import { openBrowser } from "./fake-dom.mjs";

const MINE = `sk-${"0f1e2d3c4b5a69788796a5b4c3d2e1f0"}`, OTHER = `AQ.${"Ab8Rq7Zt0Lm-Xw3_Vc9Kd2Hs5Pf1Gj4Ny6Be8Ua0Ti7Ro3Eq"}`;
let loads = 0;
async function openPage(demo = false) {
  const browser = await openBrowser({ words: wordsFor("en"), menu: { demo, providers: menuFor(PROVIDERS) }, answer: async (url, { body }) => Response.json(url.startsWith("/shared") ? { answers: JSON.parse(body).ops.map(() => true) } : { ok: true, value: 1, id: "j1" }) });
  browser.storage["key.deepseek"] = MINE;
  await import(`../public/shell.js?beware=${++loads}`);
  const { $ } = browser, frame = () => $("stage").children[0];
  const stage = frame().contentWindow;
  const say = async (data, source = frame().contentWindow) => { browser.page.dispatchEvent(Object.assign(new Event("message"), { source, data })); await sleep(120); };
  const sent = (path) => browser.requests.filter((r) => r.url.startsWith(path));
  const ask = async (text) => { $("prompt").value = text; await $("ask").requestSubmit(); };
  const pieces = [{ page: "home", name: "box", box: [0, 0, 9, 9], html: "x", rev: 1, jobId: "j1", run: "j1" }];
  browser.sources[0].onmessage({ data: JSON.stringify({ page: "home", people: 1, here: 1, queued: 0, duels: [], gone: [], jobs: [], order: [], previews: [], pieces, pages: [["home", 1]], news: [] }) });
  return { ...browser, $, frame, stage, say, sent, ask, box: $("beware") ?? {} }; // Without the notice a test says what left the browser.
}
const calms = (stage) => stage.heard.filter((m) => m.calm).length;

test("the stage's word opens the notice over everything, and closing it lets the stage listen again", async () => {
  const { box, say, stage, $ } = await openPage();
  await say({ secret: true }, {});
  assert.equal(box.open, false, "only the stage may say so");
  await say({ secret: true });
  assert.deepEqual([box.open, box.modal, calms(stage)], [true, true, 0]);
  await say({ secret: true });
  $("beware-close").onclick();
  assert.deepEqual([box.open, calms(stage)], [false, 1]);
  await say({ secret: true });
  assert.deepEqual([box.open, box.modal], [true, false], "a piece that asks again and again does not lock the page");
  $("beware-key").onclick();
  assert.deepEqual([box.open, $("panel").open, calms(stage)], [false, true, 2]);
});

test("the notice can send a report instead", async () => {
  const { box, say, $ } = await openPage();
  await say({ secret: true });
  $("beware-report").onclick();
  assert.deepEqual([box.open, $("report").open], [false, true]);
});

test("the stage hears which beginning of a key came to this page before the keyboard went there, and nothing else", async () => {
  const { page, stage, say, $ } = await openPage(), leads = () => stage.heard.filter((m) => "lead" in m);
  $("prompt").focus();
  for (const key of "sk-0f") page.dispatchEvent(Object.assign(new Event("keydown"), { key }));
  assert.deepEqual(leads(), []);
  await say({ before: [0, 0] }, {});
  assert.deepEqual(leads(), [], "only the stage may ask");
  await say({ before: [3, 2] });
  assert.deepEqual(leads(), [{ lead: ["sk-", ""], from: [3, 2] }]);
});

test("the demo has no keys and so no button for them", async () => {
  assert.equal((await openPage(true)).$("beware-key").hidden, true);
});

test("a key in a prompt is not sent, and the rest of the prompt comes back", async () => {
  const { ask, sent, box, $ } = await openPage();
  for (const [text, back] of [[`a poem ${OTHER} about keys`, "a poem [key] about keys"], [MINE, "[key]"], [[...MINE].reverse().join(""), ""]]) {
    await ask(text);
    assert.deepEqual([sent("/prompt").length, box.open, $("prompt").value], [0, true, back]);
    $("beware-close").onclick();
  }
  await ask("a lesson: export KEY=sk-...");
  assert.deepEqual([sent("/prompt").length, JSON.parse(sent("/prompt")[0].body).apiKey, box.open], [1, MINE, false]);
});

test("shared data and calls with a key in them stay here, and the piece is told why", async () => {
  const { say, sent, stage, box, $ } = await openPage(), WHY = "looks like an API key";
  const answers = () => Object.fromEntries(stage.heard.flatMap((m) => m.answers ?? []));
  const hex = Buffer.from(MINE).toString("hex");
  const tries = [["set", "k", MINE], ["push", "list", { a: [OTHER] }], ["send", "", hex], ["set", MINE, 1], ["call", "keep", [MINE]], ["call", "keep", [[...MINE].map((c) => c.charCodeAt(0))]]];
  for (const [id, [op, key, value]] of tries.entries()) {
    await say({ shared: { id, piece: "home/box", op, key, json: JSON.stringify(value) } });
    assert.deepEqual([answers()[id], box.open], [op === "call" ? { error: WHY } : WHY, true], `${op} ${JSON.stringify(value).slice(0, 30)}`);
    $("beware-close").onclick();
  }
  assert.deepEqual([sent("/shared").length, sent("/call").length], [0, 0]);
  await say({ shared: { id: 50, piece: "home/box", op: "set", key: "k", json: `"hello"` } });
  assert.deepEqual([answers()[50], sent("/shared").length], [true, 1]);
  assert.equal(JSON.stringify(sent("/")).includes(MINE), false);
});

test("a page name that is a key takes nobody anywhere", async () => {
  const { say, location, box, gesture, $ } = await openPage(), key = MINE.slice(3);
  gesture.isActive = true;
  await say({ visit: "shop" });
  assert.equal(location.pathname, "/p/shop");
  await say({ visit: `sk-${key.slice(0, 29)}` });
  assert.deepEqual([location.pathname, box.open], ["/p/shop", true]);
  $("beware-close").onclick();
  await say({ visit: key.slice(0, 16) });
  await say({ visit: key.slice(16) });
  assert.equal(location.pathname.includes(key.slice(16)), false, "nor in two parts");
});

test("a stage that loads a second page is thrown away: the new one would have no guard", async () => {
  const { frame, $ } = await openPage(), first = frame();
  first.onload();
  assert.equal(frame(), first, "it loads once");
  first.onload();
  assert.notEqual(frame(), first);
  assert.equal($("stage").children.length, 1);
  first.onload();
  const second = frame();
  second.onload();
  assert.equal(frame(), second, "the new one counts for itself");
});
