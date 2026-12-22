import test from "node:test";
import assert from "node:assert/strict";
import { createDemoCook } from "../server/cook-demo.mjs";
import { createAnswerReader } from "../server/patch.mjs";
import { readTriage } from "../server/triage.mjs";
import { checkScript } from "../public/piece-scope.js";

// Both calls of the demo cook, as the kitchen makes them.
async function cook(prompt) {
  const demo = createDemoCook({ pace: 0 }), here = { page: "home", pieces: {} };
  const plan = readTriage(await demo.triage({ prompt, ...here }), here);
  if (plan.action !== "put") return plan;
  const reader = createAnswerReader({ plan });
  for await (const chunk of demo.write({ prompt, plan, pieces: {} })) reader.push(chunk);
  return reader.finish();
}

for (const [prompt, target] of [["留言板", "guestbook"], ["抢分", "score"], ["下雨", "rain"], ["加个时钟", "clock"], ["来个立体的", "knot"], ["physics", "blocks"], ["重力", "effects"]]) {
  test(`the ${target} dish is a complete piece whose script compiles`, async () => {
    const { target: name, html } = await cook(prompt);
    assert.equal(name, target);
    const [, code] = html.match(/<script>([\s\S]*)<\/script>/);
    assert.doesNotThrow(() => checkScript(code));
  });
}

test("a door leads to the shop and the shop leads back, and the effects can be taken off", async () => {
  assert.match((await cook("a door")).html, /data-go="shop"/);
  const shop = await cook("shop");
  assert.equal(shop.page, "shop");
  assert.match(shop.html, /data-go="home"/);
  assert.match((await cook("disco")).html, /\.page\{/);
  const { action, target } = await cook("去掉特效");
  assert.deepEqual([action, target], ["remove", "effects"]);
});
