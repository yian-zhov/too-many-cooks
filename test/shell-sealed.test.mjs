// The main page and its worker: this browser asks the model itself, and no prompt, question or answer holds the key.
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { menuFor, PROVIDERS } from "../server/menu.mjs";
import { wordsFor } from "../server/language.mjs";
import { openBrowser } from "./fake-dom.mjs";

const KEY = "sk-MARKED-key", words = wordsFor("en"), t = (key) => words.words[key];
const say = (body, status = 200) => new Response(JSON.stringify(body), { status });
const workers = [];
globalThis.Worker = class {
  constructor(url, options) { Object.assign(this, { url, options, heard: [] }); workers.push(this); }
  postMessage(message) { this.heard.push(message); }
  terminate() {}
};
let nextId = 0;
const browser = await openBrowser({ words, menu: { demo: false, providers: menuFor(PROVIDERS) }, async answer(url, { body }) {
  const path = url.split("?")[0], said = body && JSON.parse(body);
  if (path === "/prompt") return say({ id: `j${++nextId}` }, 202);
  if (path === "/key-ticket") return say({ ticket: "tk" });
  if (path === "/sticker") return say({ id: "~a", ticket: "ts", body: { model: "deepseek-flash" } });
  if (path === "/sticker/done") return say({ ok: true });
  if (path === "/take") return say({ ticket: `t${said.n}`, provider: "deepseek", body: { model: "deepseek-flash" } });
  if (path === "/answer") return say({ at: said.at + said.text.length });
  return say({});
} });
const { $, storage, requests, sources } = browser;
await import("../public/shell.js");

const settle = () => sleep(5);
const to = (path) => requests.filter((r) => r.url.split("?")[0] === path).map((r) => JSON.parse(r.body));
const type = async (text) => { $("prompt").value = text; await $("ask").requestSubmit(); await settle(); };
const mine = async (jobs, boot = "b1") => { sources[0].dispatchEvent(new MessageEvent("mine", { data: JSON.stringify({ jobs, boot }) })); await settle(); };
const job = (id, more) => ({ id, prompt: `do ${id}`, stage: "writing", page: "home", tail: "", chars: 0, box: null, ask: null, ...more });

test("a prompt that waited for a key goes out without it", async () => {
  await type("a cat");
  assert.equal($("panel").open, true);
  assert.equal(to("/prompt").length, 0);
  $("apikey").value = KEY;
  $("apikey").oninput({ inputType: "insertFromPaste" });
  await settle();
  const { id, check } = workers[0].heard.at(-1);
  assert.deepEqual([to("/key-ticket"), check], [[{ provider: "deepseek" }], { provider: "deepseek", apiKey: KEY, ticket: "tk" }], "the worker asks the provider, and our server only gives a ticket");
  assert.equal(storage.getItem("key.deepseek"), null, "only a key that works is kept");
  workers[0].onmessage({ data: { id, done: { valid: true } } });
  await settle();
  assert.equal(storage.getItem("key.deepseek"), KEY);
  assert.deepEqual(to("/prompt"), [{ prompt: "a cat", page: "home", provider: "deepseek", model: "deepseek-flash" }]);
});

test("a question for it is taken by this tab and answered by the worker, and the page says so meanwhile", async () => {
  assert.equal($("answering").hidden, true);
  await mine([job("j1", { ask: { n: 1, step: "write" } })]);
  assert.deepEqual(to("/take"), [{ id: "j1", n: 1, tab: new URL(sources[0].url, "http://x").searchParams.get("tab") }]);
  assert.deepEqual([workers.length, workers[0].url, workers[0].options], [1, "/ask-worker.js", { type: "module" }]);
  const { id, ask } = workers[0].heard.at(-1);
  assert.deepEqual(ask, { provider: "deepseek", body: { model: "deepseek-flash" }, apiKey: KEY, ticket: "t1" });
  assert.equal($("answering").hidden, false);
  workers[0].onmessage({ data: { id, text: "hello" } });
  workers[0].onmessage({ data: { id, done: { usage: null, finish: "stop" } } });
  await settle();
  assert.deepEqual(to("/answer"), [{ ticket: "t1", at: 0, text: "hello", end: { ok: true, usage: null } }]);
  assert.equal($("answering").hidden, true);
});

test("asking again with thought is this browser's work too", async () => {
  await mine([job("j1", { stage: "live", again: true, usd: 0.001 })]);
  await $("again").querySelector("button").onclick();
  assert.deepEqual(to("/prompt").at(-1), { again: "j1", provider: "deepseek", model: "deepseek-flash" });
  await mine([job("j2", { stage: "thinking", secs: 1, ask: { n: 1, step: "write" } })]);
  assert.equal(to("/take").at(-1).id, "j2");
});

test("what a server before this one was making comes back into the field", async () => {
  await mine([], "b2");
  assert.equal($("prompt").value, "do j1", "the prompt that was asked again");
  assert.ok($("burnt").textContent.includes(t("restarted")));
});

test("a sticker is drawn by this browser, too", async () => {
  $("sticker-ask").value = "a cat";
  const over = $("sticker-form").onsubmit(new Event("submit"));
  await settle();
  const { id, ask } = workers[0].heard.at(-1);
  assert.deepEqual([ask.apiKey, ask.ticket], [KEY, "ts"]);
  workers[0].onmessage({ data: { id, text: "sk-ANY-svg-0123456789abcdefghij" } });
  workers[0].onmessage({ data: { id, done: { usage: null, finish: "stop" } } });
  await over;
  assert.deepEqual(to("/sticker/done"), [{ ticket: "ts", text: "sk-ANY-svg-0123456789abcdefghij", usage: null }]);
});

test("no request to our server ever held the key", () => {
  assert.deepEqual([...new Set(requests.map((r) => r.url.split("?")[0]))].sort(), ["/answer", "/key-ticket", "/prompt", "/sticker", "/sticker/done", "/take"]);
  assert.deepEqual(requests.filter((r) => JSON.stringify(r).includes("MARKED")).length, 0);
});
