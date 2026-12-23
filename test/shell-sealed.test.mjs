// The main page when the menu says `sealed`: this browser asks the model itself, and no request to our server holds the key.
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
const browser = await openBrowser({ words, menu: { sealed: true, demo: false, providers: menuFor(PROVIDERS) }, async answer(url, { body }) {
  const path = url.split("?")[0], said = body && JSON.parse(body);
  if (path === "/prompt") return say({ id: `j${++nextId}` }, 202);
  if (path === "/key-ticket") return say({ ticket: "k1" });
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

test("a key is checked by the worker, and the prompt that waited goes out without it", async () => {
  await type("a cat");
  assert.equal($("panel").open, true);
  assert.equal(to("/prompt").length, 0);
  $("apikey").value = KEY;
  $("apikey").oninput({ inputType: "insertFromPaste" });
  await settle();
  assert.deepEqual(to("/key-ticket"), [{ provider: "deepseek" }]);
  assert.deepEqual([workers.length, workers[0].url, workers[0].options], [1, "/ask-worker.js", { type: "module" }]);
  const [{ id, check }] = workers[0].heard;
  assert.deepEqual(check, { provider: "deepseek", apiKey: KEY, ticket: "k1" });
  assert.equal(storage.getItem("key.deepseek"), null, "it is kept only once it works");
  workers[0].onmessage({ data: { id, done: { valid: true } } });
  await settle();
  assert.equal(storage.getItem("key.deepseek"), KEY);
  assert.deepEqual(to("/prompt"), [{ prompt: "a cat", page: "home", provider: "deepseek", model: "deepseek-flash" }]);
});

test("a question for it is taken by this tab and answered by the worker, and the page says so meanwhile", async () => {
  assert.equal($("answering").hidden, true);
  await mine([job("j1", { ask: { n: 1, step: "write" } })]);
  assert.deepEqual(to("/take"), [{ id: "j1", n: 1, tab: new URL(sources[0].url, "http://x").searchParams.get("tab") }]);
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

test("no request to our server ever held the key", () => {
  assert.deepEqual([...new Set(requests.map((r) => r.url.split("?")[0]))].sort(), ["/answer", "/key-ticket", "/prompt", "/take"]);
  assert.equal(JSON.stringify(requests).includes("MARKED"), false);
});
