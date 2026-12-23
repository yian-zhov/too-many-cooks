// The whole body of each request to a provider, letter by letter: a player's browser sends on what it is given.
import test from "node:test";
import assert from "node:assert/strict";
import { triageMessages, writeMessages } from "../server/context.mjs";
import { PROVIDERS } from "../server/menu.mjs";
import { createQuestions, MAX_OUTPUT_TOKENS, MAX_PLAN_TOKENS, MAX_STICKER_TOKENS, MAX_THINKING_OUTPUT_TOKENS } from "../server/questions.mjs";
import { stickerMessages } from "../server/sticker-rules.mjs";
import { MAX_TRANSLATION_TOKENS, translateMessages } from "../server/translate-rules.mjs";
import { createKeyCook } from "../tools/key-cook.mjs";
import { delta, ending, fakeModel, routeTo } from "./fake-model.mjs";

const PLAN = { action: "put", page: "home", target: "cat", box: [0, 0, 9, 9], request: "p", kind: "new", need: [], think: false };
const TRIAGE = { prompt: "更大 🍲", page: "home", pieces: {}, past: [] }, WRITE = { prompt: "p", plan: PLAN, pieces: {}, past: { piece: [], visitor: [] }, faults: [] };
const THINK = { ...WRITE, plan: { ...PLAN, think: true } }, MEND = { ...THINK, fix: { kind: "code", answer: "{}\n<b>x", error: "no luck" } };
const MENU = Object.entries(PROVIDERS).flatMap(([provider, { models }]) => models.map((model) => ({ provider, model })));

test("each step has its messages, its room for an answer and its depth of thought, in one order for every model", () => {
  for (const { provider, model: { id, quick, deep, planTokens } } of MENU) {
    const ask = createQuestions({ provider, model: id }), more = planTokens ?? 0;
    const expected = [
      [ask.triage(TRIAGE), planTokens ?? MAX_PLAN_TOKENS, quick, triageMessages(TRIAGE)],
      [ask.write(WRITE), MAX_OUTPUT_TOKENS, quick, writeMessages(WRITE)],
      [ask.write(THINK), MAX_THINKING_OUTPUT_TOKENS, deep, writeMessages(THINK)],
      [ask.write(MEND), MAX_THINKING_OUTPUT_TOKENS, deep, writeMessages(MEND)],
      [ask.draw({ prompt: "a cat" }), MAX_STICKER_TOKENS + more, quick, stickerMessages("a cat")],
      [ask.translate({ text: "hi", lang: "de" }), MAX_TRANSLATION_TOKENS + more, quick, translateMessages("hi", "de")],
    ];
    for (const [body, max_tokens, how, messages] of expected) {
      assert.equal(JSON.stringify(body), JSON.stringify({ model: id, stream: true, stream_options: { include_usage: true }, max_tokens, ...how, messages }));
      assert.equal(JSON.stringify(JSON.parse(JSON.stringify(body))), JSON.stringify(body), "the way through a browser changes no letter");
    }
  }
});

test("the cook with a key sends exactly these bodies, and only those of the eval may think deeper", async (t) => {
  for (const { provider, model: { id, deep } } of MENU) {
    const { baseUrl, requests } = await fakeModel(t, (res) => res.end(delta("hi") + ending({ prompt_tokens: 1, total_tokens: 2 })));
    routeTo(t, baseUrl);
    const cook = createKeyCook({ provider, model: id, apiKey: "sk-" + "made-up" }), ask = createQuestions({ provider, model: id });
    const drain = async (stream) => { for await (const _ of stream); };
    await cook.triage(TRIAGE);
    for (const order of [WRITE, THINK, MEND]) await drain(cook.write(order));
    await drain(cook.draw({ prompt: "a cat" }));
    await drain(cook.translate({ text: "hi", lang: "de" }));
    assert.deepEqual(requests.map((r) => JSON.stringify(r.body)), [
      ask.triage(TRIAGE), ask.write(WRITE), ask.write(THINK), ask.write(MEND), ask.draw({ prompt: "a cat" }), ask.translate({ text: "hi", lang: "de" }),
    ].map((body) => JSON.stringify(body)));
    assert.deepEqual(createQuestions({ provider, model: id, effort: "max" }).write(THINK), { ...ask.write(THINK), ...deep, reasoning_effort: "max" });
  }
});

test("only what is on the menu can be asked", () => {
  for (const [provider, model] of [["evil", "deepseek-flash"], ["__proto__", "x"], [undefined, undefined], ["gemini", "deepseek-flash"]]) {
    assert.throws(() => createQuestions({ provider, model }), /not on the menu/);
  }
});
