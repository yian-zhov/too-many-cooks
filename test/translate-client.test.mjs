// The button beside a prompt: asking for a translation, showing it, and every way it can go wrong. Runs in a stand-in for a browser.
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { TRANSLATE_MS } from "../public/errand.js";
import { createWords } from "../public/i18n.js";
import { ModelError } from "../public/provider-stream.js";
import { wordsFor } from "../server/language.mjs";
import { El, openBrowser } from "./fake-dom.mjs";

const browser = await openBrowser({ words: wordsFor("en"), menu: {}, answer: () => new Response("[]") });
const { $ } = browser, words = createWords(wordsFor("en")), { t } = words;
const { createTranslations } = await import("../public/translate.js");
const { createFeed } = await import("../public/feed.js");
const { createReplay } = await import("../public/replay.js");

const posts = [], asked = [];
const HOW = { provider: "p", model: "m" }, RATES = { input: 1, cached: 1, output: 1 };
let order = () => HOW, reply = null;
const say = (body, status = 200) => new Response(JSON.stringify(body), { status });
// What the model answers, or how that fails; `usd` is what it cost.
const model = ({ text, err, usd }) => () => { answer = async (provider, body, { onText }) => { if (err) throw err; onText(text); return { usage: usd ? { inputTokens: usd * 1e6, cachedTokens: 0, outputTokens: 0 } : null, finish: "stop" }; }; return say({ ticket: "t", body: { model: "m" }, rates: RATES }); };
let answer = null;
reply = model({ text: "Hello", usd: 0.0002 });
const fresh = () => { posts.length = asked.length = 0; return createTranslations({ words, order: () => order(), askKey: (how) => asked.push(how), post: async (path, body) => { assert.equal(path, "/translate"); posts.push(body); return reply(); }, ask: (...question) => answer(...question) }); };
const settle = () => sleep(5);
const parts = (el) => ({ news: el.children[0], change: el.children[1], button: el.children[2] });
const click = async (el) => { parts(el).button.onclick(); await settle(); };
const wait = () => { let go; const gate = new Promise((r) => { go = r; }); reply = async () => { await gate; return model({ text: "Hello", usd: 0.0002 })(); }; return go; };
const prompt = Object.assign(new El("q"), { id: "" });

test("a click shows the translation below the original, in its own language and direction, and another click folds it away", async () => {
  const el = fresh()(7, prompt), { news, button } = parts(el);
  assert.deepEqual([button.type, button.textContent, news.textContent, news.getAttribute("role")], ["button", t("translate"), "", "status"]);
  assert.ok(prompt.id);
  assert.equal(button.getAttribute("aria-describedby"), prompt.id, "which prompt it is about");
  await click(el);
  assert.deepEqual(posts, [{ rev: 7, lang: "en", provider: "p", model: "m" }], "the number of the change, never its text");
  const [text, cost] = news.children;
  assert.deepEqual([text.textContent, text.lang, text.dir], ["Hello", "en", "ltr"]);
  assert.match(cost.textContent, /\$0\.0002/);
  assert.equal(button.textContent, t("translate-hide"));
  await click(el);
  assert.deepEqual([news.textContent, button.textContent], ["", t("translate")]);
  await click(el);
  assert.equal(news.children[0].textContent, "Hello");
  assert.equal(posts.length, 1, "asked for once");
});

test("a translation is only ever text", async () => {
  reply = model({ text: "<img src=x onerror=alert(1)>" });
  const el = fresh()(1, prompt);
  await click(el);
  assert.equal(el.find("img").length, 0);
  assert.equal(parts(el).news.children[0].textContent, "<img src=x onerror=alert(1)>");
});

test("while it is on its way that is said, and nobody asks twice, wherever the same change is shown", async () => {
  const go = wait(), view = fresh(), [a, b] = [view(7, prompt), view(7, prompt)];
  await click(a); await click(a); await click(b);
  assert.deepEqual([parts(a).news.textContent, parts(a).button.getAttribute("aria-disabled")], [t("translating"), "true"]);
  const late = view(7, prompt); // The list was drawn again meanwhile.
  assert.equal(parts(late).news.textContent, t("translating"));
  go();
  await settle();
  for (const el of [a, b, late]) assert.equal(parts(el).news.children[0].textContent, "Hello");
  assert.equal(parts(a).button.getAttribute("aria-disabled"), "false");
  assert.equal(posts.length, 1);
  assert.equal(parts(view(7, prompt)).news.children[0].textContent, "Hello", "what was open stays open");
  assert.equal(parts(view(8, prompt)).news.textContent, "");
});

test("without a key nothing is sent; the panel opens, and this one goes on once there is a key", async () => {
  reply = model({ text: "Hello" });
  order = () => null;
  const el = fresh()(7, prompt);
  await click(el);
  assert.deepEqual([posts.length, asked.length, asked[0].word, parts(el).news.textContent], [0, 1, null, ""]);
  order = () => HOW;
  await asked[0].ready();
  assert.equal(posts.length, 1);
  assert.equal(parts(el).news.children[0].textContent, "Hello");
});

test("every refusal and failure says why and what it cost, can be tried again, and trouble with the key leads to the panel", async () => {
  const ends = [[() => say({ error: "fast" }, 429), "too-fast"], [() => say({ error: "down" }, 410), "stage-gone"], [() => say({ error: "rev" }, 404), "retry"],
    [() => { throw new Error("offline"); }, "retry"], [model({ err: new ModelError("rate") }), "why-model-rate"], [model({ err: new ModelError("unreachable") }), "why-model-unreachable"],
    [model({ err: new ModelError("key") }), "why-model-key", "key-bad"], [model({ err: new ModelError("balance") }), "why-model-balance", "key-empty"]];
  const el = fresh()(7, prompt), { news, change, button } = parts(el);
  for (const [answer, word, key] of ends) {
    reply = answer;
    await click(el);
    assert.deepEqual([news.textContent, news.dataset.kind, change.hidden, button.textContent], [t(word), "wrong", !key, t("translate")], word);
    if (key) { change.onclick(); assert.equal(asked.at(-1).word, key); }
  }
  assert.equal(posts.length, ends.length);
  reply = model({ text: " ", usd: 0.0003 });
  await click(el);
  assert.match(news.textContent, /made no sense.*\$0\.0003/);
  reply = model({ text: "Hello" });
  await asked.at(-1).ready();
  assert.deepEqual([news.children[0].textContent, news.dataset.kind, change.hidden], ["Hello", "", true]);
});

test("a model that takes too long is stopped, that is said, and it can be tried again", async (test) => {
  const clock = new AbortController(), limits = [], el = fresh()(9, prompt), { news, button } = parts(el);
  test.mock.method(AbortSignal, "timeout", (ms) => { limits.push(ms); return clock.signal; });
  answer = (provider, body, { signal }) => new Promise((resolve, reject) => { signal.onabort = () => reject(signal.reason); });
  reply = () => say({ ticket: "t", body: { model: "m" }, rates: RATES });
  await click(el);
  assert.deepEqual([limits, news.textContent], [[TRANSLATE_MS], t("translating")]);
  clock.abort();
  await settle();
  assert.deepEqual([news.textContent, news.dataset.kind, button.textContent], [t("why-timeout"), "wrong", t("translate")]);
  reply = model({ text: "Hello" });
  await click(el);
  assert.equal(news.children[0].textContent, "Hello");
});

test("in another language the same prompt is another translation, in that direction", async () => {
  reply = model({ text: "x" });
  const view = fresh();
  await click(view(7, prompt));
  words.use(wordsFor("ar"));
  document.documentElement.dir = "rtl";
  const el = view(7, prompt);
  assert.equal(parts(el).news.textContent, "");
  await click(el);
  assert.deepEqual([posts.at(-1).lang, parts(el).news.children[0].lang, parts(el).news.children[0].dir], ["ar", "ar", "rtl"]);
  words.use(wordsFor("en"));
  document.documentElement.dir = "ltr";
});

const row = (rev, fields) => ({ rev, t: "put", page: "home", name: "cat", at: rev, job: `j${rev}`, prompt: `p${rev}`, ...fields });

test("the list has the button on every change with a prompt, outside the entry's own button", () => {
  const seen = [], tug = { round: 2, from: 3, against: "p3" };
  const feed = createFeed({ $, words, isMine: () => false, getJson: async () => [], point() {}, here: () => "home", visit() {}, compare() {}, translation: (rev, text) => { seen.push([rev, text.textContent]); return new El("i"); } });
  feed.update([], [row(1), row(2, { prompt: undefined, why: "sunk", t: "remove" }), row(3), row(4, { tug })]);
  assert.deepEqual(seen.toSorted(([a], [b]) => a - b), [[1, "p1"], [3, "p3"], [4, "p4"], [4, "p4"]], "the head of a tug, and each of its rounds");
  for (const { parent } of $("log").find("i")) assert.equal(parent.tagName, "li");
});

test("the replay has it for the change it stands at, and not while it plays", async () => {
  const rows = [row(1), row(2, { prompt: undefined })];
  const replay = createReplay({ $, here: () => "home", words, getJson: async (path) => (path === "/history" ? rows : []), onView() {}, onSplit() {}, translation: (rev, text) => { assert.equal(text.textContent, "p1"); return Object.assign(new El("i"), { rev }); } });
  await replay.enter(1);
  assert.deepEqual([...$("what-more").children].map((el) => el.rev), [1]);
  const [kept] = $("what-more").children;
  $("compare").onclick();
  await settle();
  assert.equal($("what-more").children[0], kept, "the same step keeps what was opened");
  await replay.enter(2);
  assert.equal($("what-more").children.length, 0);
  replay.leave();
});
