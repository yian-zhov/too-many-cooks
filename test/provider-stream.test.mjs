// Reading what a provider answers, as the page and the eval both do it. No network: each Response is made by hand.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { bearer, cutOff, END_ERRORS, ModelError, readAnswer, reasonOf } from "../public/provider-stream.js";
import { delta, ending, sse } from "./fake-model.mjs";

const KEY = "sk-" + "made-up-0123456789";
const USAGE = { prompt_tokens: 100, completion_tokens: 20, total_tokens: 150, prompt_tokens_details: { cached_tokens: 40 } };

// Resolves to { text, end } or to { text, err }.
async function read(res) {
  const parts = readAnswer(res, KEY);
  let text = "";
  try {
    for (;;) {
      const { value, done } = await parts.next();
      if (done) return { text, end: value };
      text += value;
    }
  } catch (err) {
    return { text, err };
  }
}

test("the text comes in parts, and the end says how many tokens it took and why it ended", async () => {
  assert.deepEqual(await read(new Response(delta("你") + delta("好🍲") + ending(USAGE))), { text: "你好🍲", end: { usage: { inputTokens: 100, cachedTokens: 40, outputTokens: 50 }, finish: "stop" } });
  assert.deepEqual(await read(new Response(delta("half") + ending(USAGE, "length"))), { text: "half", end: { usage: { inputTokens: 100, cachedTokens: 40, outputTokens: 50 }, finish: "length" } });
  assert.deepEqual(await read(new Response(delta("x") + sse("[DONE]"))), { text: "x", end: { usage: null, finish: "stop" } }, "a goodbye without a reason is a good end");
  assert.deepEqual(await read(new Response(delta("x"))), { text: "x", end: { usage: null, finish: null } });
});

test("only a whole answer is not cut off", () => {
  assert.equal(cutOff("stop"), null);
  assert.match(cutOff("length").detail, /ended with length/);
  assert.match(cutOff(null).detail, /no finish/);
});

test("whoever stops reading ends the request, and a line that breaks is an error", async () => {
  let canceled = false;
  const bytes = new TextEncoder().encode(delta("x"));
  const parts = readAnswer(new Response(new ReadableStream({ start: (c) => c.enqueue(bytes), cancel() { canceled = true; } })), KEY);
  await parts.next();
  await parts.return();
  assert.equal(canceled, true);
  let pulls = 0;
  const { text, err } = await read(new Response(new ReadableStream({ pull(c) { if (pulls++) c.error(new Error("the line broke")); else c.enqueue(bytes); } })));
  assert.deepEqual([text, err.message], ["x", "the line broke"]);
});

test("every way to fail has one of the reasons that may be told to the server", async () => {
  const ofStatus = async (status, body = "") => reasonOf((await read(new Response(body, { status }))).err);
  assert.deepEqual(await Promise.all([401, 403, 402, 429, 500, 400].map((status) => ofStatus(status))), ["key", "key", "balance", "rate", "other", "other"]);
  assert.equal(await ofStatus(400, "Please pass a valid API key"), "key");
  assert.deepEqual([cutOff("length"), cutOff("content_filter"), cutOff(null), new TypeError("no network")].map(reasonOf), ["length", "declined", "other", "other"]);
  assert.deepEqual(END_ERRORS.toSorted(), ["balance", "declined", "key", "length", "other", "rate", "unreachable"]);
});

test("no error holds the key", async () => {
  const { err } = await read(new Response(`no luck with ${KEY}`, { status: 500 }));
  assert.equal(err.detail, "no luck with [key]");
  const { err: odd } = await read(new Response(`data: {"oops": ${KEY}\n\n`));
  assert.equal([err, odd].some((e) => [e.message, e.stack, e.detail, String(e.cause)].join().includes(KEY)), false);
  assert.throws(() => bearer(`${KEY}\nx`), (e) => e instanceof ModelError && e.kind === "key" && !e.stack.includes(KEY));
  assert.deepEqual(bearer(KEY), { authorization: `Bearer ${KEY}` });
});

test("the page can load it: it takes nothing from the server or from Node", async () => {
  const code = await readFile(new URL("../public/provider-stream.js", import.meta.url), "utf8");
  assert.doesNotMatch(code, /^import|\bprocess\b|\bBuffer\b|for await/m, "not every browser can loop over a stream with for await");
});
