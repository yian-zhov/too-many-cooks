// The page's side of ask-worker.js, with a stand-in for the worker and for our server.
import test from "node:test";
import assert from "node:assert/strict";
import { createAsk } from "../public/ask.js";
import { LineError } from "../public/provider-ask.js";
import { ModelError } from "../public/provider-stream.js";

const KEY = "sk-" + "made-up-0123456789", BODY = { model: "m" };

function open({ key = KEY, reply = () => Response.json({ ticket: "t9" }) } = {}) {
  const workers = [], posts = [];
  const { ask, check } = createAsk({
    keyOf: () => key,
    async post(path, body) { posts.push([path, body]); return reply(); },
    open() {
      const worker = { heard: [], ended: 0, postMessage: (m) => worker.heard.push(m), terminate() { worker.ended++; }, say: (data) => worker.onmessage?.({ data }), fail: () => worker.onerror?.(new Event("error")) };
      workers.push(worker);
      return worker;
    },
  });
  return { ask, check, workers, posts };
}
const caught = (promise) => promise.then(() => assert.fail("it did not fail"), (err) => err);

test("the key goes to the worker with the question, and the answer comes back in parts", async () => {
  const { ask, workers, posts } = open(), parts = [], other = [];
  const first = ask("deepseek", BODY, { ticket: "t1", onText: (part) => parts.push(part) }), second = ask("gemini", BODY, { ticket: "t2", onText: (part) => other.push(part) });
  const [worker] = workers, [one, two] = worker.heard;
  assert.equal(workers.length, 1, "one worker for all");
  assert.deepEqual(one.ask, { provider: "deepseek", body: BODY, apiKey: KEY, ticket: "t1" });
  assert.notEqual(one.id, two.id);
  worker.say({ id: one.id, text: "a" }); worker.say({ id: two.id, text: "x" }); worker.say({ id: one.id, text: "b" });
  worker.say({ id: one.id, done: { usage: null, finish: "stop" } }); worker.say({ id: two.id, done: { usage: null, finish: "length" } });
  assert.deepEqual([await first, await second], [{ usage: null, finish: "stop" }, { usage: null, finish: "length" }]);
  assert.deepEqual([parts, other], [["a", "b"], ["x"]]);
  assert.deepEqual(posts, [], "our server hears nothing of it");
});

test("a refusal and a broken tunnel are different errors", async () => {
  const { ask, workers } = open();
  const refused = caught(ask("deepseek", BODY, { ticket: "t1" })), broken = caught(ask("deepseek", BODY, { ticket: "t2" }));
  const [worker] = workers, [one, two] = worker.heard;
  worker.say({ id: one.id, failed: { kind: "balance", status: 402 } }); worker.say({ id: two.id, failed: { kind: "lost", opened: true } });
  const [a, b] = [await refused, await broken];
  assert.ok(a instanceof ModelError && a.kind === "balance" && a.status === 402);
  assert.ok(b instanceof LineError && b.kind === "lost" && b.opened === true);
});

test("without a key nothing is asked", async () => {
  const { ask, workers } = open({ key: null });
  assert.equal((await caught(ask("deepseek", BODY, { ticket: "t1" }))).kind, "key");
  assert.equal(workers.length, 0);
});

test("whoever stops is told at once, the worker stops too, and what it still says is ignored", async () => {
  const { ask, workers } = open(), stop = new AbortController(), parts = [], reason = new Error("off");
  const stopped = caught(ask("deepseek", BODY, { ticket: "t1", signal: stop.signal, onText: (part) => parts.push(part) }));
  const [worker] = workers, [{ id }] = worker.heard;
  worker.say({ id, text: "a" });
  stop.abort(reason);
  assert.equal(await stopped, reason);
  assert.deepEqual(worker.heard.at(-1), { id, stop: true });
  worker.say({ id, text: "b" }); worker.say({ id, failed: { kind: "other" } });
  assert.deepEqual(parts, ["a"]);
  assert.equal(await caught(ask("deepseek", BODY, { ticket: "t2", signal: stop.signal })), reason);
  assert.equal(worker.heard.length, 2, "one that is off already is not asked");

  const late = new AbortController(), whole = ask("deepseek", BODY, { ticket: "t3", signal: late.signal });
  worker.say({ id: worker.heard.at(-1).id, done: { usage: null, finish: "stop" } });
  await whole;
  late.abort();
  assert.equal(worker.heard.length, 3, "one that is over is not stopped");
});

test("a worker that breaks fails all it was asked, and the next question gets a new one", async () => {
  const { ask, workers } = open();
  const both = [caught(ask("deepseek", BODY, { ticket: "t1" })), caught(ask("deepseek", BODY, { ticket: "t2" }))];
  workers[0].fail();
  assert.deepEqual((await Promise.all(both)).map((err) => [err instanceof ModelError, err.kind]), [[true, "other"], [true, "other"]]);
  assert.equal(workers[0].ended, 1);
  const next = ask("deepseek", BODY, { ticket: "t3" });
  assert.equal(workers.length, 2);
  workers[1].say({ id: workers[1].heard[0].id, done: { usage: null, finish: "stop" } });
  await next;
});

test("a second error of a worker that is gone changes nothing", async () => {
  const { ask, workers } = open(), first = caught(ask("deepseek", BODY, { ticket: "t1" }));
  workers[0].fail();
  await first;
  assert.doesNotThrow(() => workers[0].fail());
  const next = ask("deepseek", BODY, { ticket: "t2" });
  workers[0].fail();
  assert.equal(workers[1].ended, 0, "the new worker is not the one that broke");
  workers[1].say({ id: workers[1].heard[0].id, done: { usage: null, finish: "stop" } });
  assert.deepEqual(await next, { usage: null, finish: "stop" });
});

test("a key is checked by the worker, and our server hears only which provider it is for", async () => {
  const { check, workers, posts } = open({ key: null }), verdict = check("gemini", KEY);
  await new Promise(setImmediate);
  assert.deepEqual(posts, [["/key-ticket", { provider: "gemini" }]]);
  const [{ id, check: asked }] = workers[0].heard;
  assert.deepEqual(asked, { provider: "gemini", apiKey: KEY, ticket: "t9" });
  workers[0].say({ id, done: { valid: false, kind: "balance" } });
  assert.deepEqual(await verdict, { valid: false, kind: "balance" });
});

test("a check that gets no ticket, or no worker, says so", async () => {
  const refused = (status) => open({ reply: () => new Response("{}", { status }) }).check("gemini", KEY);
  assert.deepEqual(await refused(429), { valid: false, kind: "rate" });
  assert.deepEqual(await refused(503), { valid: false, kind: "other" });
  assert.deepEqual(await open({ reply() { throw new TypeError("no network"); } }).check("gemini", KEY), { valid: false, kind: "other" });
  const { check, workers } = open(), verdict = check("gemini", KEY);
  await new Promise(setImmediate);
  workers[0].fail();
  assert.deepEqual(await verdict, { valid: false, kind: "other" });
});
