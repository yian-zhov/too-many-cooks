// What a takedown does to prompts that are being cooked, and what the model is sent afterwards.
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { triageMessages, writeMessages } from "../server/context.mjs";
import { createKitchen } from "../server/kitchen.mjs";
import { createTrials } from "../server/trials.mjs";
import { createWorld } from "../server/world.mjs";
import { eventsOf } from "../tools/eval-scenes.mjs";
import { planText } from "./fake-model.mjs";

const until = async (ok) => { for (let i = 0; i < 400 && !ok(); i++) await sleep(5); assert.ok(ok(), "timed out"); };
const piece = (name, more) => ({ name, box: [0, 0, 50, 50], html: `html-${name}`, author: "ann", prompt: `prompt-${name}`, ...more });
const stages = (k) => Object.fromEntries(k.jobs.map((j) => [j.prompt, j.stage]));

// Every call of the model waits at `gate` once it has been sent its order, and ignores being told to stop: the kitchen itself has to hold the line.
function setup({ plan = {}, tryOut, answers = ["{}\nfrom the model"] } = {}) {
  const world = createWorld({ history: eventsOf([piece("bad"), piece("good")]) }), sent = [], gates = { plan: Promise.resolve(), write: Promise.resolve() };
  const job = (name) => world.pieces[`home/${name}`]?.jobId;
  const cook = {
    async triage(order) { sent.push(JSON.stringify(triageMessages(order))); await gates.plan; return planText({ target: "bad", kind: "feature", ...plan }); },
    async *write(order) { sent.push(JSON.stringify(writeMessages(order))); yield "{}\n"; await gates.write; yield answers.shift().slice(3); },
  };
  const k = createKitchen({ world, tryOut });
  return { world, k, cook, sent, gates, job, bad: job("bad"), down: () => k.takedown(job("bad"), { page: "home", author: "ann" }) };
}

test("exit 3: a running prompt that is down leaves with its text and its preview, and never lands", async (t) => {
  const warned = t.mock.method(console, "warn", () => {}), s = setup({ plan: { target: "thing", kind: "new" } }), gate = Promise.withResolvers();
  s.gates.write = gate.promise;
  const id = s.k.submit("prompt-running", "bob", s.cook);
  await until(() => s.k.jobs[0].stage === "writing");
  assert.equal(s.k.takedown(id, { page: "home", author: "bob" }), true);
  assert.deepEqual(s.k.jobs, []);
  gate.resolve();
  await sleep(30);
  assert.deepEqual([s.world.pieces["home/thing"], s.k.jobs, warned.mock.callCount()], [undefined, [], 0]);
  assert.equal(s.k.takedown(id, { page: "home", author: "bob" }), false, "it is down already");
});

for (const [what, plan] of Object.entries({ changes: { target: "bad" }, reads: { target: "good", need: ["bad"] } })) {
  test(`exit 15: a prompt whose answer is under way and that ${what} it comes to nothing`, async () => {
    const s = setup({ plan }), gate = Promise.withResolvers();
    s.gates.write = gate.promise;
    s.k.submit("p", "bob", s.cook);
    await until(() => s.k.jobs[0].stage === "writing");
    const before = s.world.pieces["home/good"];
    s.down();
    const [{ stage, html, tail }] = s.k.jobs;
    assert.deepEqual([stage, html, tail], ["gone", "", ""], "at once, not when the model is done");
    gate.resolve();
    await sleep(30);
    assert.deepEqual([s.world.pieces["home/bad"], s.world.pieces["home/good"], stages(s.k)], [undefined, before, { p: "gone" }]);
  });
}

test("exit 15: a prompt that is still being planned there stops, because the plan may quote it", async () => {
  const s = setup({ plan: { target: "good" } }), gate = Promise.withResolvers();
  s.gates.plan = gate.promise;
  s.k.submit("here", "bob", s.cook); s.k.submit("elsewhere", "bob", s.cook, "shop"); s.k.submit("its author, elsewhere", "ann", s.cook, "shop");
  await until(() => s.sent.length === 3);
  s.down();
  gate.resolve();
  await until(() => s.k.jobs.every((j) => ["gone", "live"].includes(j.stage)));
  assert.deepEqual(stages(s.k), { here: "gone", elsewhere: "live", "its author, elsewhere": "gone" });
});

test("exit 15: a plan from another page that still picks it is not followed", async () => {
  const s = setup({ plan: { page: "home", target: "good", need: ["home/bad"] } }), gate = Promise.withResolvers();
  s.gates.plan = gate.promise;
  s.k.submit("p", "bob", s.cook, "shop");
  await until(() => s.sent.length === 1);
  s.down();
  gate.resolve();
  await until(() => s.k.jobs[0].stage === "gone");
  assert.equal(s.sent.length, 1, "the model is not asked to write");
});

test("exit 15: no later request holds a word of it, not even the second try of a prompt that began before", async () => {
  const s = setup({ plan: { target: "good" }, answers: ["{}\n<script>let x = ;</script>", "{}\nfine", "{}\nbetter"] }), gate = Promise.withResolvers();
  s.gates.write = gate.promise;
  s.k.submit("p", "bob", s.cook);
  await until(() => s.sent.length === 2);
  assert.ok(s.sent[1].includes("prompt-bad"), "it was in the list");
  s.down();
  gate.resolve();
  await until(() => s.k.jobs[0].stage === "live");
  s.k.submit("q", "ann", s.cook);
  await until(() => s.k.jobs[1].stage !== "aiming");
  assert.equal(s.sent.length, 5, "a plan, two tries, and the next prompt's plan and try");
  for (const text of s.sent.slice(2)) assert.equal(/(html|prompt)-bad|home\/bad/.test(text), false);
});

test("exit 16: the model does not hear of a failed prompt that is down, and hears of it again after an undo", async (t) => {
  t.mock.method(console, "warn", () => {});
  const s = setup({ plan: { target: "new", kind: "new" }, answers: [] });
  const id = s.k.submit("prompt-failed", "bob", s.cook), next = async () => { s.k.submit("q", "bob", s.cook); const n = s.sent.length; await until(() => s.sent.length >= n && s.k.jobs.at(-1).stage === "failed"); return s.sent.at(-2); };
  await until(() => s.k.jobs[0].stage === "failed");
  assert.ok((await next()).includes("prompt-failed"));
  assert.deepEqual(s.k.find(id), { prompt: "prompt-failed", page: "home", author: "bob" });
  s.k.takedown(id, { page: "home", author: "bob" });
  assert.equal((await next()).includes("prompt-failed"), false);
  s.world.allow(id);
  assert.ok((await next()).includes("prompt-failed"));
});

test("exit 17: thinking again about an answer that is down is refused, and stops where it has begun", async () => {
  const s = setup({ plan: { target: "good" }, answers: ["{}\none", "{}\ntwo"] });
  const id = s.k.submit("prompt-again", "bob", s.cook);
  await until(() => s.k.jobs[0].stage === "live");
  const gate = Promise.withResolvers();
  s.gates.write = gate.promise;
  s.k.retry("bob", id, s.cook);
  await until(() => s.sent.length === 3);
  s.k.takedown(id, { page: "home", author: "bob" });
  assert.deepEqual(s.k.jobs.map((j) => j.stage), ["gone"]);
  s.world.land({ action: "put", page: "home", target: "good", box: [0, 0, 9, 9], html: "other", author: "cid", prompt: "other", jobId: "other" });
  assert.equal(s.k.retry("bob", id, s.cook), "gone", "also when there is something at its place");
  gate.resolve();
  await sleep(30);
  assert.equal(s.world.pieces["home/good"].jobId, "other");
});

test("exit 18: a trial that plays against it is over, and its draft is not handed out", async () => {
  const trials = createTrials({ isHere: () => true });
  const s = setup({ plan: { target: "bad", hard: true }, tryOut: trials.ask, answers: ["{}\nnew text"] });
  const id = s.k.submit("p", "bob", s.cook);
  await until(() => s.k.jobs[0].stage === "trying");
  assert.equal(trials.draftFor("bob", id).was, "html-bad");
  s.down();
  assert.equal(trials.draftFor("bob", id), null);
  assert.equal(trials.answer("bob", id, { check: null, worse: [] }), false);
  await sleep(30);
  assert.deepEqual([s.k.jobs[0].stage, s.world.pieces["home/bad"]], ["gone", undefined]);
});

test("a stopped prompt leaves its burner to the next one", async () => {
  const s = setup(), k = createKitchen({ world: s.world, burners: 1 }), gate = Promise.withResolvers();
  s.gates.write = gate.promise;
  k.submit("first", "bob", s.cook); k.submit("second", "cid", { ...s.cook, triage: async () => planText({ target: "good" }), async *write() { yield "{}\nok"; } });
  await until(() => k.jobs[0].stage === "writing");
  k.takedown(s.bad, { page: "home", author: "ann" });
  await until(() => k.jobs[1].stage === "live");
  gate.resolve();
});
