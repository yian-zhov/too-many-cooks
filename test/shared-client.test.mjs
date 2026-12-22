import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { createHub, snapshot } from "../public/shared-hub.js";
import { createLink } from "../public/shared-link.js";

const setup = () => {
  const said = [];
  return { said, hub: createHub({ say: (m) => said.push(m), refuseMs: 5 }) };
};
const settled = (p, ms = 40) => Promise.race([p, sleep(ms, "never")]);

test("on() is called at once, also without a value, then on every change, for its own piece only", () => {
  const { hub } = setup();
  hub.take({ rooms: [], set: [["score", "ann", 1], ["other", "ann", 9]] });
  const { shared } = hub.open("score", false);
  const heard = [], all = [], none = [];
  shared.on("ann", (v) => heard.push(v));
  shared.on("*", (v, k) => all.push([k, v]));
  shared.on("spot", (...args) => none.push(args));
  hub.take({ set: [["score", "ann", 2], ["score", "bob", 5], ["other", "ann", 10]] });
  hub.take({ keys: { score: ["bob"] } });
  assert.deepEqual(heard, [1, 2, undefined]);
  assert.deepEqual(all, [["ann", 1], ["ann", 2], ["bob", 5], ["ann", undefined]]);
  assert.deepEqual(none, [[undefined, "spot"]]);
  assert.deepEqual(shared.all(), { bob: 5 });
  assert.equal(shared.get("ann"), undefined);
});

test("a replaced version hears nothing, writes nothing, and its pending calls never resume", async () => {
  const { hub, said } = setup();
  const old = hub.open("game", false);
  let heard = 0;
  old.shared.on("k", () => heard++);
  old.shared.onMessage(() => heard++);
  heard = 0; // Both calls so far were the first ones, without a value.
  const pending = old.shared.set("k", 1);
  old.stop();
  const fresh = hub.open("game", false);
  const news = [];
  fresh.shared.on("k", (v) => news.push(v));
  hub.answer([[said[0].shared.id, true]]);
  hub.take({ set: [["game", "k", 1]], say: [["game", "hi"]] });
  assert.equal(await settled(pending), "never");
  assert.equal(await settled(old.shared.add("k", 1)), "never");
  assert.equal(heard, 0);
  assert.equal(said.length, 1);
  assert.deepEqual(news, [undefined, 1]);
});

test("a version stopped by its own listener hears nothing more of the same frame", () => {
  const { hub } = setup();
  const one = hub.open("game", false);
  const heard = [];
  one.shared.on("*", (v, k) => { if (k === "*") return; heard.push(v); one.stop(); });
  hub.take({ set: [["game", "a", 1], ["game", "b", 2]], say: [["game", "hi"]] });
  assert.deepEqual(heard, [1]);
});

test("in replay shared is empty and read-only, and refusing never spins the page", async () => {
  const { hub, said } = setup();
  hub.take({ set: [["game", "k", 1]] });
  const { shared } = hub.open("game", true);
  const heard = [];
  shared.on("*", (...args) => heard.push(args));
  shared.onMessage((m) => heard.push(m));
  hub.take({ set: [["game", "k", 2]], say: [["game", "hi"]] });
  let refused = 0;
  const greedy = (async () => { while (refused < 3) if (!(await shared.set("k", 3))) refused++; })();
  await sleep(1); // A refusal delivered as a microtask would keep this timer from ever firing.
  assert.ok(refused < 3);
  await greedy;
  assert.equal(await shared.send("x"), false);
  assert.equal(shared.get("k"), undefined);
  assert.deepEqual(shared.all(), {});
  assert.deepEqual(heard, [[undefined, "*"]], "the first call only");
  assert.equal(said.length, 0);
});

test("a script learns whether its write was taken, and cannot spoil the copy others read", async () => {
  const { hub, said } = setup();
  const { shared } = hub.open("game", false);
  const [good, bad] = [shared.set("k", { a: 1 }), shared.add("n")];
  assert.deepEqual(said.map((m) => m.shared), [
    { id: 1, piece: "game", op: "set", key: "k", json: `{"a":1}` }, { id: 2, piece: "game", op: "add", key: "n", json: "1" }]);
  hub.answer([[1, true], [2, "too fast"]]);
  assert.deepEqual([await good, await bad], [true, false]);
  hub.take({ set: [["game", "list", [1]]] });
  shared.get("list").push(2);
  assert.deepEqual(shared.get("list"), [1]);
});

test("one broken listener does not silence the rest", () => {
  const { hub } = setup();
  const { shared } = hub.open("game", false);
  const heard = [];
  shared.onMessage(() => { throw new Error("boom"); });
  shared.onMessage((m) => heard.push(m));
  hub.take({ say: [["game", "hi"]] });
  assert.deepEqual(heard, ["hi"]);
});

test("a rebuilt stage gets everything from one snapshot", () => {
  const { hub } = setup();
  hub.take(snapshot(new Map([["game", new Map([["k", 1]])], ["empty", new Map()]])));
  assert.deepEqual(hub.open("game", false).shared.all(), { k: 1 });
});

const op = (id, change = {}) => ({ id, piece: "game", op: "set", key: "k", json: String(id), ...change });

test("the link keeps one request in flight, in order, and folds repeated sets into the last", async () => {
  const posts = [], answers = [];
  const gate = Promise.withResolvers();
  const link = createLink({ gapMs: 1, answer: (a) => answers.push(...a), post: async (ops) => { posts.push(ops); if (posts.length === 1) await gate.promise; return ops.map(() => true); } });
  link.take(op(1));
  for (const o of [op(2), op(3), op(4, { op: "add" }), op(5), op(6), op(7, { key: "z" })]) link.take(o);
  await sleep(10);
  assert.equal(posts.length, 1);
  gate.resolve();
  await sleep(20);
  assert.deepEqual(posts[1], [["game", "set", "k", "3"], ["game", "add", "k", "4"], ["game", "set", "k", "6"], ["game", "set", "z", "7"]]);
  assert.deepEqual(answers.map(([id, ok]) => [id, ok]).sort(), [1, 2, 3, 4, 5, 6, 7].map((id) => [id, true]));
});

test("the link ignores nonsense from the stage and refuses a flood", async () => {
  const posts = [], answers = [];
  const link = createLink({ gapMs: 1, answer: (a) => answers.push(...a), post: (ops) => { posts.push(ops); return new Promise(() => {}); } });
  for (const bad of [null, 1, "x", {}, op("1"), op(1, { piece: 5 }), op(1, { json: { a: 1 } }), op(1, { op: 3 }), op(1, { json: "x".repeat(1e6) }), op(1, { key: "k".repeat(1000) })]) link.take(bad);
  assert.equal(posts.length, 0);
  for (let i = 0; i < 5000; i++) link.take(op(i, { key: `k${i}` }));
  assert.equal(posts.length, 1);
  assert.ok(answers.filter(([, why]) => why === "too fast").length > 4900);
});

test("answers for a stage that is gone never reach its successor", async () => {
  const answers = [];
  const gate = Promise.withResolvers();
  const link = createLink({ gapMs: 1, answer: (a) => answers.push(...a), post: async (ops) => { await gate.promise; return ops.map(() => true); } });
  link.take(op(1)); link.take(op(2));
  link.reset();
  gate.resolve();
  await sleep(10);
  assert.deepEqual(answers, []);
  link.take(op(3));
  await sleep(10);
  assert.deepEqual(answers, [[3, true]]);
});

test("call() reaches the server code past the queue of writes, and says undefined when it could not run", async () => {
  const { hub, said } = setup();
  const { shared } = hub.open("game", false);
  const [good, bad] = [shared.call("guess", 7, "x"), shared.call("nope")];
  assert.deepEqual(said[0].shared, { id: 1, piece: "game", op: "call", key: "guess", json: `[7,"x"]` });
  const calls = [], gate = Promise.withResolvers();
  const link = createLink({ gapMs: 1, answer: hub.answer, post: () => new Promise(() => {}), call: async (request) => { calls.push(request); await gate.promise; return request.name === "guess" ? { ok: true, value: { hit: true } } : { error: "no such handler" }; } });
  link.take(op(99)); // A write that never comes back holds up nothing.
  for (const { shared: request } of said) link.take(request);
  assert.deepEqual(calls, [{ piece: "game", name: "guess", args: `[7,"x"]` }, { piece: "game", name: "nope", args: "[]" }]);
  gate.resolve();
  assert.deepEqual([await good, await bad], [{ hit: true }, undefined]);
});

test("calls are refused in replay, beyond ten at a time, and for a stage that is gone", async () => {
  const { hub, said } = setup();
  assert.equal(await hub.open("game", true).shared.call("x"), undefined);
  assert.equal(said.length, 0);
  const answers = [], gate = Promise.withResolvers();
  const link = createLink({ gapMs: 1, answer: (a) => answers.push(...a), post: async () => [], call: async () => { await gate.promise; return { ok: true, value: 1 }; } });
  for (let i = 1; i <= 11; i++) link.take(op(i, { op: "call", key: "x", json: "[]" }));
  assert.deepEqual(answers, [[11, { error: "too fast" }]]);
  link.reset();
  gate.resolve();
  await sleep(5);
  assert.equal(answers.length, 1);
});
