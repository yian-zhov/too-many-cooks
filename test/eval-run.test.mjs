// The first step of the eval: it goes through the real kitchen and cook, counts every call and stops at the cap and the clock.
import test from "node:test";
import assert from "node:assert/strict";
import { PROVIDERS } from "../server/menu.mjs";
import { costOf } from "../public/cost.js";
import { ratesFor } from "../server/prices.mjs";
import { CASES, matches } from "../tools/eval-cases.mjs";
import { parseKeys, pickModels, runEval } from "../tools/eval-run.mjs";
import { FREE, STUCK } from "../tools/eval-scenes.mjs";
import { SUITES } from "../tools/eval-suites.mjs";
import { delta, ending, fakeModel, plan, promptOf, routeTo, stepOf } from "./fake-model.mjs";

const KEYS = { gemini: "g-secret-key", deepseek: "d-secret-key" };
const USAGE = { prompt_tokens: 1000, completion_tokens: 500, total_tokens: 1500, prompt_tokens_details: { cached_tokens: 400 } };
const FLASH = PROVIDERS.deepseek.models[0];
const edit = (from, to) => `{}\n<<<<<<< SEARCH\n${from}\n=======\n${to}\n>>>>>>> REPLACE`;
const fixing = { kind: "bug", target: "mario", hard: true };

// Runs a suite against answers by step; returns the records, what was logged and what was sent.
async function run(t, answers, options) {
  const { baseUrl, requests } = await fakeModel(t, (res, { body }) => {
    const answer = answers[stepOf(body)](body, res);
    if (answer) res.end(answer + ending(USAGE));
  });
  routeTo(t, baseUrl);
  t.mock.method(console, "warn", () => {});
  const records = [], lines = [];
  const spent = await runEval({ keys: { deepseek: KEYS.deepseek }, onRecord: (r) => records.push(r), log: (l) => lines.push(l), ...options });
  return { records, lines, requests, spent };
}

test("triage asks only for the plan, and the plan is the one the kitchen would follow", async (t) => {
  const { records, requests } = await run(t, { plan: (body) => (promptOf(body) === "clear everything" ? plan({ action: "wipe", target: "*" }) : plan(fixing)) }, { suite: "triage", cases: "mushrooms-zh,clear-en" });
  assert.equal(requests.length, 2, "nothing is written");
  const [bug, wipe] = records.toSorted((a, b) => a.case.localeCompare(b.case)).toReversed();
  assert.deepEqual([bug.steps[0].plan.target, bug.steps[0].plan.think, bug.steps[0].stage], ["mario", true, "live"]);
  assert.deepEqual([wipe.steps[0].plan.action, wipe.steps[0].stage], ["wipe", "duel"]);
});

test("an edit is thought about, sent back once with its fault, and every call is counted", async (t) => {
  const { records: [r], requests, lines, spent } = await run(t, { plan: () => plan(fixing), write: () => delta(edit("not there", "x")), mend: () => delta(edit(STUCK, FREE)) }, { suite: "edit", cases: "mushrooms" });
  const [step] = r.steps;
  assert.deepEqual(step.calls.map((c) => [c.step, c.think, c.inputTokens, c.cachedTokens, c.outputTokens]), [["plan", false, 1000, 400, 500], ["write", true, 1000, 400, 500], ["mend", true, 1000, 400, 500]]);
  assert.match(step.faults[0], /not in the code/);
  assert.deepEqual([step.stage, r.stopped, Object.keys(r.changed)], ["live", null, ["home/mario"]]);
  assert.ok(r.changed["home/mario"].html.includes(FREE));
  assert.equal(requests[1].body.reasoning_effort, "low");
  const each = costOf({ inputTokens: 1000, cachedTokens: 400, outputTokens: 500 }, ratesFor(FLASH, new Date()));
  assert.ok(Math.abs(spent - 3 * each) < 1e-9);
  assert.equal(/secret/.test(JSON.stringify(r) + lines.join()), false);
});

test("a story goes on from its own last answer, and thinking again tells the model so", async (t) => {
  const sent = [];
  const { records } = await run(t, {
    plan: () => plan({ target: "title", kind: "look" }),
    write: (body) => { sent.push(body.messages[1].content); return delta(`{}\n<h1>${sent.length}</h1>`); },
  }, { suite: "edit", cases: "title-story", effort: "low" });
  assert.equal(records[0].steps.length, 3);
  assert.match(sent[2], /<h1>2<\/h1>/);
  assert.match(sent[1], /标题改成红色/);
  assert.equal(records[0].effort, "low");

  const again = await run(t, { plan: () => plan(fixing), write: (body) => (/did not help/.test(body.messages[1].content) ? delta(edit(FREE, STUCK)) : delta(edit(STUCK, FREE))) }, { suite: "edit", cases: "mushrooms-again" });
  assert.deepEqual(again.requests.map((r) => stepOf(r.body)), ["plan", "write", "write"], "a second try skips the plan");
  assert.ok(again.records[0].steps[1].plan.think);
});

test("at the cap nothing more starts, and every run asked for still has a record", async (t) => {
  const { records, spent } = await run(t, { plan: () => plan(), write: () => delta("{}\n<b>x</b>") }, { suite: "new", capUsd: 0.03, concurrency: 1 });
  assert.equal(records.length, 29);
  const ran = records.filter((r) => !r.stopped);
  assert.ok(ran.length > 0 && ran.length < 29, `${ran.length}`);
  assert.ok(records.slice(ran.length).every((r) => r.stopped === "cap"));
  assert.ok(spent <= 0.03);
});

test("when the time is up, what runs is cut off, charged at its upper bound and marked", async (t) => {
  const { records } = await run(t, { plan: () => plan(), write: (_, res) => { res.write(delta("{}\n<b>")); } }, { suite: "new", seconds: 0.5, concurrency: 1, cases: "add-cat-zh,wipe-zh" });
  assert.deepEqual(records.map((r) => [r.stopped, r.steps.length]), [["time", 1], ["time", 0]]);
  const write = records[0].steps[0].calls[1];
  assert.ok(write.estimated && write.usd > 0.005);
});

test("what a provider refuses is free, and the reason is kept", async (t) => {
  const { records: [r], spent } = await run(t, { plan: (_, res) => { res.writeHead(402).end("{}"); } }, { suite: "new", cases: "add-cat-zh" });
  assert.deepEqual([r.steps[0].stage, r.steps[0].why, r.steps[0].calls[0].error.kind, r.stopped, spent], ["failed", "model-balance", "balance", null, 0]);
});

test("the 29 cases are there and are judged by action and target", () => {
  assert.equal(new Set(CASES.map((c) => c.id)).size, 29);
  assert.ok(CASES.every((c) => c.prompt.length <= 280));
  const by = (id, p, patch) => matches(CASES.find((c) => c.id === id), p && { page: "home", ...p }, patch);
  const put = { action: "put", target: "x" };
  assert.equal(by("remove-cat-zh", { action: "remove", target: "cat" }), true);
  assert.equal(by("add-sign-en", { action: "put", target: "title" }), false);
  assert.equal(by("vague-en", put), null);
  assert.equal(by("wipe-en", null), false);
  assert.equal(by("pages-new-en", { ...put, page: "casino" }, { html: `<button data-go="home">` }), true);
  assert.equal(by("3d-donut-zh", put, { html: "<canvas>" }), false);
  assert.equal(by("timed-crown-en", put, { html: "x", code: "every(100, f)" }), true);
  assert.equal(by("timed-crown-en", put, { html: "x", code: "" }), false);
  assert.deepEqual(Object.fromEntries(Object.entries(SUITES).map(([name, s]) => [name, s.length])), { triage: 59, edit: 14, page: 6, sticker: 10, new: 29 });
});

test("models are picked by id, or the default of every provider with a key; bad input is refused without being quoted", async () => {
  const ids = (list) => list.map((m) => m.model.id);
  assert.deepEqual(ids(pickModels({ keys: KEYS })), ["deepseek-flash", "gemini-3.5-flash-lite"]);
  assert.deepEqual(ids(pickModels({ keys: KEYS, models: "deepseek-v4-pro,gemini-3.8-flash,deepseek-v4-pro" })), ["deepseek-v4-pro", "gemini-3.8-flash"]);
  assert.throws(() => pickModels({ keys: KEYS, models: "gemini-9" }), /unknown model gemini-9/);
  assert.throws(() => pickModels({ keys: { deepseek: "d" }, models: "gemini-3.8-flash" }), /no key for gemini/);
  await assert.rejects(runEval({ keys: KEYS, suite: "edit", cases: "nope" }), /no case nope/);
  assert.throws(() => parseKeys(`{"gemini":"g-secret-key"`), (err) => !/secret/.test(err.message));
  assert.throws(() => parseKeys(`{"other":"g-secret-key"}`), (err) => !/secret/.test(err.message));
  assert.deepEqual(parseKeys(`{"gemini":"","deepseek":"d"}`), { deepseek: "d" });
});
