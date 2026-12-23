import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { ModelError } from "../public/provider-stream.js";
import { brokenScript } from "../server/check-code.mjs";
import { createSandbox } from "../server/sandbox/index.mjs";
import { triageMessages, writeMessages } from "../server/context.mjs";
import { SYSTEM } from "../server/instructions.mjs";
import { menuFor, PROVIDERS } from "../server/menu.mjs";
import { createAnswerReader } from "../server/patch.mjs";
import { costOf } from "../public/cost.js";
import { ratesFor } from "../server/prices.mjs";
import { MAX_OUTPUT_TOKENS, MAX_PLAN_TOKENS, MAX_THINKING_OUTPUT_TOKENS } from "../server/questions.mjs";
import { readTriage, TRIAGE_RULES } from "../server/triage.mjs";
import { checkKey, createKeyCook } from "../tools/key-cook.mjs";
import { delta, ending, fakeModel, routeTo } from "./fake-model.mjs";

const KEY = "sk-secret-0123456789";
const cookAt = (t, baseUrl, apiKey = KEY) => { routeTo(t, baseUrl); return createKeyCook({ provider: "deepseek", model: "deepseek-flash", apiKey }); };
const USAGE = { prompt_tokens: 100, completion_tokens: 20, total_tokens: 150, prompt_tokens_details: { cached_tokens: 40 } };

const PLAN = { action: "put", page: "home", target: "cat", box: [0, 0, 9, 9], request: "p", kind: "new", need: [], think: false };
const TRIAGE = { prompt: "p", page: "home", pieces: {}, past: [] }, WRITE = { prompt: "p", plan: PLAN, pieces: {}, past: { piece: [], visitor: [] }, faults: [] };

async function read(cook, extra = {}) {
  let text = "";
  for await (const chunk of cook.write({ ...WRITE, ...extra })) text += chunk;
  return text;
}

const failure = (cook) => read(cook).then(() => assert.fail("should have thrown"), (err) => err);
const everything = (err) => [err.message, err.stack, err.detail, JSON.stringify(err), String(err.cause)].join("\n");

test("every model goes to its provider's own address, thinks for hard things only, and is counted in dollars", async (t) => {
  const GEMINI = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", DEEPSEEK = "https://api.deepseek.com/v1/chat/completions";
  const off = { thinking: { type: "disabled" } }, on = (effort) => ({ thinking: { type: "enabled" }, reasoning_effort: effort });
  const menu = [
    ["deepseek", "deepseek-flash", DEEPSEEK, off, on("low"), MAX_PLAN_TOKENS],
    ["deepseek", "deepseek-v4-pro", DEEPSEEK, off, on("low"), MAX_PLAN_TOKENS],
    ["gemini", "gemini-3.5-flash-lite", GEMINI, { reasoning_effort: "minimal" }, { reasoning_effort: "high" }, MAX_PLAN_TOKENS],
    ["gemini", "gemini-3.8-flash", GEMINI, { reasoning_effort: "low" }, { reasoning_effort: "low" }, 3000],
  ];
  assert.deepEqual(Object.entries(PROVIDERS).flatMap(([p, { models }]) => models.map((m) => [p, m.id])), menu.map(([p, m]) => [p, m]));
  for (const [provider, model, address, quick, deep, planTokens] of menu) {
    const { baseUrl, requests } = await fakeModel(t, (res) => res.end(delta("h") + delta("i") + ending(USAGE)));
    const meant = routeTo(t, baseUrl), used = [], onUsage = (u) => used.push(u);
    const cook = createKeyCook({ provider, model, apiKey: KEY });
    assert.equal(await cook.triage({ ...TRIAGE, onUsage }), "hi");
    assert.equal(await read(cook, { onUsage }), "hi");
    assert.equal(await read(cook, { onUsage, plan: { ...PLAN, think: true } }), "hi");
    assert.equal(await read(createKeyCook({ provider, model, apiKey: KEY, effort: "low" }), { plan: { ...PLAN, think: true } }), "hi");
    assert.deepEqual(meant, Array(4).fill(address));
    const steps = [[TRIAGE_RULES, planTokens, quick], [SYSTEM, MAX_OUTPUT_TOKENS, quick], [SYSTEM, MAX_THINKING_OUTPUT_TOKENS, deep], [SYSTEM, MAX_THINKING_OUTPUT_TOKENS, { ...deep, reasoning_effort: "low" }]];
    requests.forEach(({ authorization, body: { messages, ...rest } }, i) => {
      const [rules, max_tokens, how] = steps[i];
      assert.equal(authorization, `Bearer ${KEY}`);
      assert.equal(messages[0].content, rules);
      assert.deepEqual(rest, { model, stream: true, stream_options: { include_usage: true }, max_tokens, ...how });
    });
    // 30 thinking tokens are outside completion_tokens here, and still count as output.
    const counts = { inputTokens: 100, cachedTokens: 40, outputTokens: 50 };
    const usd = costOf(counts, ratesFor(PROVIDERS[provider].models.find((m) => m.id === model), new Date()));
    assert.deepEqual(used, Array(3).fill({ ...counts, usd }));
    assert.ok(usd > 0);
  }
});

test("only the menu can be ordered from, and an address from outside is ignored", async (t) => {
  for (const [provider, model] of [["evil", "deepseek-flash"], ["__proto__", "x"], ["constructor", "x"], [undefined, undefined], ["gemini", "deepseek-flash"], ["gemini", "gemini-9"], ["gemini", undefined]]) {
    assert.throws(() => createKeyCook({ provider, model, apiKey: KEY }), /not on the menu/);
  }
  await assert.rejects(checkKey({ provider: "evil", apiKey: KEY }), /not on the menu/);
  const { baseUrl } = await fakeModel(t, (res) => res.end(delta("hi") + ending(USAGE)));
  const meant = routeTo(t, baseUrl);
  await read(createKeyCook({ provider: "deepseek", model: "deepseek-flash", apiKey: KEY, baseUrl: "http://169.254.169.254" }));
  assert.deepEqual(meant, ["https://api.deepseek.com/v1/chat/completions"]);
});

test("a key is checked with one free GET", async (t) => {
  const answers = { gemini: { object: "list", data: [] }, deepseek: { is_available: true, balance_infos: [] } };
  const addresses = { gemini: "https://generativelanguage.googleapis.com/v1beta/openai/models", deepseek: "https://api.deepseek.com/user/balance" };
  for (const provider of Object.keys(PROVIDERS)) {
    const { baseUrl, requests } = await fakeModel(t, (res) => res.end(JSON.stringify(answers[provider])));
    const meant = routeTo(t, baseUrl);
    assert.deepEqual(await checkKey({ provider, apiKey: KEY }), { valid: true });
    assert.deepEqual(meant, [addresses[provider]]);
    assert.deepEqual(requests.map((r) => [r.method, r.authorization, r.body]), [["GET", `Bearer ${KEY}`, null]]);
  }
});

test("a key that fails its check gets the same kinds as a cook, without the key", async (t) => {
  for (const [status, kind] of [[401, "key"], [403, "key"], [402, "balance"], [429, "rate"], [500, "other"]]) {
    const { baseUrl } = await fakeModel(t, (res) => res.writeHead(status).end(`problem with ${KEY}`));
    routeTo(t, baseUrl);
    const result = await checkKey({ provider: "gemini", apiKey: KEY });
    assert.equal(result.valid, false);
    assert.equal(result.kind, kind);
    assert.equal(JSON.stringify(result).includes(KEY), false);
  }
  const { baseUrl } = await fakeModel(t, (res) => res.end(JSON.stringify({ is_available: false, balance_infos: [] })));
  routeTo(t, baseUrl);
  assert.equal((await checkKey({ provider: "deepseek", apiKey: KEY })).kind, "balance");
});

test("a key check gives up on a silent or unreachable provider, and never sends a malformed key", async (t) => {
  const { baseUrl, requests } = await fakeModel(t, () => {});
  const meant = routeTo(t, baseUrl);
  assert.equal((await checkKey({ provider: "gemini", apiKey: KEY, timeoutMs: 50 })).kind, "other");
  assert.equal(requests.length, 1);
  routeTo(t, "http://127.0.0.1:1");
  assert.equal((await checkKey({ provider: "gemini", apiKey: KEY })).kind, "other");
  for (const apiKey of ["sk-secret\nx", "", undefined, { a: 1 }]) assert.equal((await checkKey({ provider: "gemini", apiKey })).kind, "key");
  assert.equal(meant.length, 1);
});

test("characters and lines may be split anywhere", async (t) => {
  const bytes = Buffer.from(`: keep-alive\n\n${delta("你好")}${delta("🍲乱炖")}${ending(USAGE)}`);
  const { baseUrl } = await fakeModel(t, async (res) => {
    for (const byte of bytes) {
      res.write(Buffer.from([byte]));
      await sleep(0);
    }
    res.end();
  });
  assert.equal(await read(cookAt(t, baseUrl)), "你好🍲乱炖");
});

test("HTTP errors become stable kinds, and the key is never in them", async (t) => {
  const expected = [[401, "key"], [403, "key"], [402, "balance"], [429, "rate"], [400, "other"], [422, "other"], [500, "other"], [503, "other"]];
  for (const [status, kind] of expected) {
    const { baseUrl } = await fakeModel(t, (res) => res.writeHead(status).end(JSON.stringify({ error: { message: `problem with ${KEY}` } })));
    const err = await failure(cookAt(t, baseUrl));
    assert.ok(err instanceof ModelError);
    assert.equal(err.kind, kind);
    assert.equal(err.status, status);
    assert.equal(everything(err).includes(KEY), false);
    assert.equal(err.detail?.includes("problem with [key]"), kind === "other" ? true : undefined);
  }
});

// What Gemini really answered to a made-up key on 2026-12-21.
const GEMINI_BAD_KEY = `{"error":{"code":400,"message":"Please pass a valid API key","status":"INVALID_ARGUMENT"}}`;

test("a key check has nothing but the key to get wrong, so any 400 is about the key", async (t) => {
  for (const body of [GEMINI_BAD_KEY, "reworded"]) {
    const { baseUrl } = await fakeModel(t, (res) => res.writeHead(400).end(body));
    routeTo(t, baseUrl);
    assert.equal((await checkKey({ provider: "gemini", apiKey: KEY })).kind, "key");
  }
});

test("a chat 400 is about the key only when it says so", async (t) => {
  for (const [body, kind] of [[GEMINI_BAD_KEY, "key"], [`{"error":{"code":400,"message":"Unknown name","status":"INVALID_ARGUMENT"}}`, "other"]]) {
    const { baseUrl } = await fakeModel(t, (res) => res.writeHead(400).end(body));
    assert.equal((await failure(cookAt(t, baseUrl))).kind, kind);
  }
});

const [{ content: RULES }] = writeMessages(WRITE);
const readAnswer = (text) => { const reader = createAnswerReader({ plan: PLAN }); reader.push(text); return reader.finish(); };

test("a rewrite shows the model its own answer, server code and all, and what was wrong with it", () => {
  const answer = `{}\n<b>quiz</b><script type="server">let secret = 7;</script>`;
  const messages = writeMessages({ ...WRITE, fix: { kind: "code", answer, error: "The server code failed: no luck" } });
  assert.deepEqual(messages.map((m) => m.role), ["system", "user", "assistant", "user"]);
  assert.equal(messages[2].content, answer);
  assert.match(messages[3].content, /no luck/);
});

test("the server code in the instructions runs as it stands, and every name they give exists", async (t) => {
  const box = createSandbox({ state: { read: () => [], write: () => [] }, onStop() {}, onLog() {} });
  t.after(box.close);
  const [, example] = /^Example: <script type="server">(.*)<\/script>$/m.exec(RULES);
  assert.deepEqual(await box.dryRun(example), { ok: true, handlers: ["guess"] });
  assert.deepEqual(await box.dryRun(`random(); random(3); now(); log("x"); every(100, () => {})(); on("join", () => {}); on("leave", () => {}); for (const name of ["get", "all", "set", "add", "push", "send"]) if (typeof shared[name] !== "function") throw new Error(name); if (shared.on || shared.onMessage || shared.call || typeof setTimeout !== "undefined") throw new Error("more than was said");`), { ok: true, handlers: [] });
  assert.equal(brokenScript(`<script>const THREE = await use("three"); go("shop"); pieces(); page.remove();</script>`), null);
});

test("an empty page is called empty", () => {
  assert.equal(triageMessages({ ...TRIAGE, prompt: "hi", page: "shop" })[1].content, `There are no other pages.\nThe visitor is on page "shop". Page "shop" is empty now.\nRequest: hi`);
});

test("the examples in both sets of rules are answers their readers accept", () => {
  const [, whole] = /^Example of a whole answer that makes a new piece:\n([^]*?)\n\n/m.exec(RULES);
  const { html, notes, box } = readAnswer(whole);
  assert.deepEqual([box, notes.is], [[70, 5, 20, 30], "A big moon"]);
  assert.match(html, /^<style>/);
  const [, effects] = /^Example: (\{"notes"[^]*?<\/style>)\n/m.exec(RULES);
  assert.match(readAnswer(effects).html, /hue-rotate/);
  const [, edit] = /^(<<<<<<< SEARCH\n[^]*?>>>>>>> REPLACE)$/m.exec(RULES);
  const reader = createAnswerReader({ plan: PLAN, old: { html: "<script>\nlet speed = 1;\n</script>", code: "", notes: {} } });
  reader.push(`{}\n${edit}`);
  assert.equal(reader.finish().html, "<script>\nlet speed = 3;\n</script>");
  const [, plan] = /^(\{"request":"Make the snake.*\})$/m.exec(TRIAGE_RULES);
  assert.deepEqual([JSON.parse(plan).complaint, readTriage(plan, { page: "home", pieces: {} }).think], [false, true]);
});

test("Gemini's documented 400 for a bad key counts as a key error", async (t) => {
  const { baseUrl } = await fakeModel(t, (res) => res.writeHead(400).end(JSON.stringify({ error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT" } })));
  assert.equal((await failure(cookAt(t, baseUrl))).kind, "key");
});

test("a key that cannot be a header is refused before anything is cooked, without being quoted", () => {
  for (const apiKey of ["sk-secret\nsk-secret", "sk-secret-钥匙", "", undefined, { a: 1 }]) {
    assert.throws(() => createKeyCook({ provider: "deepseek", model: "deepseek-flash", apiKey }), (err) => err instanceof ModelError && err.kind === "key" && !everything(err).includes("sk-secret"));
  }
});

test("a stream that cannot be read is an error without the provider's words", async (t) => {
  const { baseUrl } = await fakeModel(t, (res) => res.end(`data: {"oops": ${KEY}\n\n`));
  const err = await failure(cookAt(t, baseUrl));
  assert.equal(err.kind, "other");
  assert.equal(everything(err).includes(KEY), false);
});

test("the menu for the page starts with DeepSeek and holds only what the page needs", () => {
  const menu = menuFor(PROVIDERS);
  assert.deepEqual(menu.map((p) => [p.id, p.models[0].id]), [["deepseek", "deepseek-flash"], ["gemini", "gemini-3.5-flash-lite"]]);
  for (const { keyPage, name, models } of menu) {
    assert.match(keyPage, /^https:/);
    assert.ok(name && models.every((m) => Object.keys(m).join() === "id,name"));
  }
});

test("the instructions explain everything a script can do with shared data", () => {
  for (const call of ["get(", "all(", "set(", "add(", "push(", "on(", "send(", "onMessage(", "call("]) assert.ok(RULES.includes(`shared.${call}`), call);
  assert.match(RULES, /undefined/);
});

test("a cut-off answer fails instead of passing for a whole one", async (t) => {
  for (const tail of [ending(USAGE, "length"), ""]) {
    const { baseUrl } = await fakeModel(t, (res) => res.end(delta("half") + tail));
    const err = await failure(cookAt(t, baseUrl));
    assert.equal(err.kind, "other");
    assert.match(err.detail, tail ? /length/ : /no finish/);
  }
});

test("a reader that gives up closes the connection", async (t) => {
  const closed = Promise.withResolvers();
  const { baseUrl } = await fakeModel(t, (res) => { res.on("close", closed.resolve); res.write(delta("x")); });
  for await (const _ of cookAt(t, baseUrl).write(WRITE)) break;
  await closed.promise;
});

test("other pages are only outlined, and however many there are the outline stays short", () => {
  const pieces = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`p${i}/thing`, { page: `p${i}`, name: "thing", box: [0, 0, 9, 9], html: `<b>code of ${i}</b>`, rev: i }]));
  const { content } = triageMessages({ ...TRIAGE, page: "p5", pieces })[1];
  assert.equal(content.includes("code of"), false);
  assert.ok(content.includes("p399: thing") && !content.includes("p0: thing"), "the latest pages come first");
  assert.match(content, /and \d+ more pages/);
  assert.ok(content.length < 1600, `${content.length}`);
});
