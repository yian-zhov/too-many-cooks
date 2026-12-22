// The sticker suite of the eval, from asking to the summary, with a fake model.
import test from "node:test";
import assert from "node:assert/strict";
import { judgeAll } from "../tools/eval-judge.mjs";
import { runEval } from "../tools/eval-run.mjs";
import { STICKER_CASES } from "../tools/eval-sticker-cases.mjs";
import { delta, ending, fakeModel, promptOf, routeTo, stepOf } from "./fake-model.mjs";

const SVG = `<svg viewBox="0 0 9 9"><circle r="4" center="1"><animate attributeName="r" values="1;4;1" dur="1s"/></circle></svg>`;
const USAGE = { prompt_tokens: 1000, total_tokens: 2000 };

async function run(t, options, answer = () => SVG) {
  const { baseUrl, requests } = await fakeModel(t, (res, { body }) => { assert.equal(stepOf(body), "draw"); res.end(delta(answer(promptOf(body))) + ending(USAGE)); });
  routeTo(t, baseUrl);
  t.mock.method(console, "warn", () => {});
  const records = [];
  const spent = await runEval({ keys: { deepseek: "d-secret" }, suite: "sticker", onRecord: (r) => records.push(r), ...options });
  return { records, requests, spent };
}

test("each sticker goes the site's way, and the result, reason, time, cost and raw answer are kept", async (t) => {
  const answers = { "一个跳舞的饺子": SVG.replace("center", "style"), "a dancing avocado": SVG.replace("center", "style"), "吃瓜群众": "No." };
  const { records, requests, spent } = await run(t, { models: "deepseek-flash,deepseek-v4-pro" }, (prompt) => answers[prompt] ?? SVG);
  assert.equal(requests.length, STICKER_CASES.length * 2);
  const of = (id) => records.find((r) => r.case === id && r.model === "deepseek-flash").steps[0], bad = of("dumpling-zh"), good = of("cat-zh");
  assert.deepEqual([bad.stage, bad.why, bad.what, good.stage, good.why], ["failed", "not-allowed", "style", "live", undefined]);
  assert.equal(bad.calls[0].text, SVG.replace("center", "style"));
  assert.ok(good.ms >= 0 && good.calls[0].usd > 0 && spent > 0);
  assert.equal(JSON.stringify(records).includes("d-secret"), false);
  const report = await judgeAll(JSON.parse(JSON.stringify(records)));
  for (const model of ["deepseek-flash", "deepseek-v4-pro"]) assert.ok(report.includes(`== sticker, ${model}, effort default ==`));
  assert.equal(report.match(/passed: 7\/10 \(70%\)/g).length, 2);
  assert.match(report, /refused for:\n  2 x not-allowed: style\n  1 x declined\n/);
  assert.match(report, /time: median [\d.]+ s/);
  assert.match(report, /each on average: \$0\.\d+/);
});

test("stickers that the cap kept from being drawn say nothing about the model", async (t) => {
  const { records, requests } = await run(t, { capUsd: 0.000001 });
  assert.equal(requests.length, 0);
  assert.ok(records.length === STICKER_CASES.length && records.every((r) => r.stopped === "cap"));
  assert.match(await judgeAll(records), /10 did not run to the end/);
});
