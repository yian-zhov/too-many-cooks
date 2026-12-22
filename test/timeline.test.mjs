import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { changedNames, pickMarks, planSteps, STEPS } from "../public/timeline.js";
import { createPager } from "../public/pager.js";


const rows = (n, special = {}) => Array.from({ length: n }, (_, i) => ({ rev: i + 1, t: "put", name: "cat", prompt: "p", at: 0, ...special[i + 1] }));

test("a long history is played in about 30 seconds and still stops at the key moments", () => {
  const { steps, stepMs } = planSteps(rows(10000, { 4321: { t: "wipe" }, 4325: { big: true } }), 0);
  assert.equal(steps.length, STEPS);
  assert.ok(Math.abs(steps.length * stepMs - 30000) < 500);
  assert.ok(steps.includes(4321));
  assert.equal(steps.at(-1), 10000);
  assert.ok(steps.every((s, i) => i === 0 || s > steps[i - 1]));
});

test("a short history shows every change without dragging, and resuming plays the rest", () => {
  const all = planSteps(rows(3), 0);
  assert.deepEqual(all.steps, [1, 2, 3]);
  assert.ok(all.stepMs <= 1500);
  const rest = planSteps(rows(10000), 5000);
  assert.ok(rest.steps[0] > 5000);
  assert.ok(Math.abs(rest.steps.length * rest.stepMs - 15000) < 500);
  assert.deepEqual(planSteps([], 0).steps, []);
});

test("marks keep the weightier moment and never crowd each other", () => {
  const list = rows(1000, { 500: { t: "wipe" }, 501: { big: true }, 900: { duel: { won: "b", votes: { a: 0, b: 1 } } }, 20: { t: "remove", why: "quarantine" }, 30: { t: "remove", why: "sunk" } });
  assert.deepEqual(pickMarks(list, 0.05).map((m) => [m.rev, m.kind]), [[20, "down"], [500, "wipe"], [900, "duel"]]);
  const busy = pickMarks(rows(1000).map((r) => ({ ...r, big: true })), 0.05);
  assert.ok(busy.length <= 21 && busy.length > 5);
});

test("only what differs between two moments is split", () => {
  const a = [{ name: "x", rev: 1 }, { name: "y", rev: 2 }, { name: "z", rev: 3 }], b = [{ name: "x", rev: 1 }, { name: "y", rev: 4 }, { name: "w", rev: 5 }];
  assert.deepEqual(changedNames(a, b).sort(), ["w", "y", "z"]);
});

test("a slow old answer never covers a newer position", async () => {
  const gates = {};
  const turn = createPager((rev) => (gates[rev] = Promise.withResolvers()).promise);
  const [first, second] = [turn([5], "home"), turn([9], "home")];
  gates[9].resolve([{ rev: 9, name: "a", html: "9" }]);
  assert.equal((await second)[0][0].html, "9");
  gates[5].resolve([{ rev: 5, name: "a", html: "5" }]);
  assert.equal(await first, null);
});

test("a superseded request is aborted, and a real failure is reported", async () => {
  const signals = [];
  const turn = createPager((rev, page, from, signal) => { signals.push(signal); return rev === 1 ? new Promise((_, no) => signal.addEventListener("abort", () => no(signal.reason))) : Promise.reject(new Error("offline")); });
  const first = turn([1], "home");
  const second = turn([2], "home");
  assert.equal(await first, null);
  assert.equal(signals[0].aborted, true);
  await assert.rejects(second, /offline/);
});

test("the pager asks for differences from the page it holds and fills them in", async () => {
  const asked = [];
  const answers = { 1: [{ rev: 1, name: "a", html: "A" }], 2: [{ rev: 1 }, { rev: 2, name: "b", html: "B" }] };
  const turn = createPager(async (rev, page, from) => { asked.push([rev, page, from]); await sleep(1); return answers[rev]; });
  await turn([1], "home");
  const [page] = await turn([2], "home");
  await turn([2], "shop");
  assert.deepEqual(asked, [[1, "home", null], [2, "home", 1], [2, "shop", null]], "what one page holds says nothing about another");
  assert.deepEqual(page.map((p) => p.html), ["A", "B"]);
});
