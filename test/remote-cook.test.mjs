// A cook without a key: it asks, and a tab of the author's browser brings the answer.
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { createKitchen } from "../server/kitchen.mjs";
import { PROVIDERS } from "../server/menu.mjs";
import { costOf, ratesFor } from "../server/prices.mjs";
import { createQuestions } from "../server/questions.mjs";
import { ANSWER_CHARS, createRemoteCooks } from "../server/remote-cook.mjs";
import { createTickets } from "../server/tickets.mjs";
import { createWorld } from "../server/world.mjs";
import { planText } from "./fake-model.mjs";

const PLAN = { action: "put", page: "home", target: "cat", box: [0, 0, 9, 9], request: "p", kind: "new", need: [], think: false };
const TRIAGE = { jobId: "j1", prompt: "p", page: "home", pieces: {}, past: [] };
const WRITE = { jobId: "j1", prompt: "p", plan: PLAN, pieces: {}, past: { piece: [], visitor: [] }, faults: [] };
const USAGE = { inputTokens: 100, cachedTokens: 40, outputTokens: 50 };
const CHOICE = { provider: "deepseek", model: "deepseek-flash" }, MODEL = PROVIDERS.deepseek.models[0];
const questions = createQuestions(CHOICE);

function setup() {
  let time = Date.UTC(2026, 11, 22);
  const now = () => time, tickets = createTickets({ now }), remote = createRemoteCooks({ tickets, now });
  const tick = () => { tickets.tick(); remote.tick(); };
  return { tickets, remote, now, tick, pass: (ms) => { time += ms; tick(); }, cook: remote.cookFor({ author: "ann", ...CHOICE }) };
}
const signalOf = () => { const stop = new AbortController(); return { stop, signal: stop.signal }; };
// Reads a stream to its end. Resolves to { text, err, used }; `text` can be watched meanwhile.
function drain(cook, order) {
  const used = [], out = { text: "", parts: 0, used };
  const done = (async () => {
    try {
      for await (const part of cook.write({ signal: new AbortController().signal, onUsage: (u) => used.push(u), ...order })) { out.text += part; out.parts++; }
    } catch (err) {
      out.err = err;
    }
    return out;
  })();
  return Object.assign(done, { out });
}

test("a question waits for a tab, which gets a ticket and the very body the cook with a key would send", async () => {
  const { remote, tickets, cook, now } = setup();
  const answer = cook.triage({ ...TRIAGE, signal: signalOf().signal });
  assert.deepEqual(remote.askOf("j1"), { n: 1, step: "plan" });
  const got = remote.take("ann", { id: "j1", n: 1, tab: "t1" });
  assert.deepEqual([got.is, got.provider, JSON.stringify(got.body)], ["ok", "deepseek", JSON.stringify(questions.triage(TRIAGE))]);
  tickets.answer("ann", { ticket: got.ticket, at: 0, text: `{"a"` });
  tickets.answer("ann", { ticket: got.ticket, at: 4, text: ":1}", end: { ok: true } });
  assert.equal(await answer, `{"a":1}`);
  assert.equal(remote.askOf("j1"), null);

  const work = drain(cook, WRITE);
  assert.deepEqual(remote.askOf("j1"), { n: 2, step: "write" });
  const second = remote.take("ann", { id: "j1", n: 2, tab: "t1" });
  assert.notEqual(second.ticket, got.ticket);
  assert.equal(JSON.stringify(second.body), JSON.stringify(questions.write(WRITE)));
  tickets.answer("ann", { ticket: second.ticket, at: 0, text: "one " });
  await sleep(1);
  assert.equal(work.out.text, "one ", "others see it grow");
  tickets.answer("ann", { ticket: second.ticket, at: 4, text: "two", end: { ok: true, usage: USAGE } });
  const { text, used } = await work;
  assert.equal(text, "one two");
  assert.deepEqual(used, [{ ...USAGE, usd: costOf(USAGE, ratesFor(MODEL, new Date(now()))) }], "the server works out the price");
});

test("the first tab gets the question, may ask for it again, and nobody else gets it", () => {
  const { remote, cook } = setup();
  void cook.triage({ ...TRIAGE, signal: signalOf().signal });
  const take = (author, more) => remote.take(author, { id: "j1", n: 1, tab: "t1", ...more });
  assert.deepEqual([take("bob"), take("ann", { n: 0 }), take("ann", { n: 2 }), take("ann", { n: "1" }), take("ann", { id: "j2" }), take("ann", { id: "__proto__" })].map((r) => r.is), Array(6).fill("gone"));
  for (const tab of [undefined, "", 5, "x".repeat(41)]) assert.equal(take("ann", { tab }).is, "bad");
  const first = take("ann");
  assert.equal(take("ann", { tab: "t2" }).is, "taken");
  assert.deepEqual(take("ann"), first, "its reply was lost on the way");
});

test("two tabs that come at the same moment get one ticket between them, and two answers at once make one", async () => {
  const { remote, tickets, cook } = setup();
  const work = drain(cook, WRITE);
  const got = await Promise.all(["t1", "t2", "t3"].map(async (tab) => remote.take("ann", { id: "j1", n: 1, tab })));
  assert.deepEqual(got.map((r) => r.is), ["ok", "taken", "taken"]);
  const { ticket } = got[0], last = { ticket, at: 0, text: "whole", end: { ok: true, usage: USAGE } };
  assert.deepEqual((await Promise.all([1, 2, 3].map(async () => tickets.answer("ann", last)))).map((r) => r.is), ["ok", "ok", "ok"]);
  const { text, used } = await work;
  assert.deepEqual([text, used.length], ["whole", 1]);
});

test("many prompts are asked side by side, each by its own number", async () => {
  const { remote, tickets } = setup();
  const ids = Array.from({ length: 30 }, (_, i) => `j${i}`);
  const works = ids.map((jobId, i) => drain(remote.cookFor({ author: `a${i}`, ...CHOICE }), { ...WRITE, jobId }));
  assert.deepEqual(remote.asks().map((a) => a.jobId), ids);
  ids.toReversed().forEach((id) => { const i = Number(id.slice(1)); tickets.answer(`a${i}`, { ticket: remote.take(`a${i}`, { id, n: 1, tab: "t" }).ticket, at: 0, text: id, end: { ok: true } }); });
  assert.deepEqual((await Promise.all(works)).map((r) => r.text), ids);
  assert.deepEqual(remote.asks(), []);
});

test("a question that is called off is gone at once, taken or not, and its tunnel closes", async () => {
  const { remote, tickets, cook } = setup();
  for (const taken of [false, true]) {
    const { stop, signal } = signalOf(), work = drain(cook, { ...WRITE, signal }), { n } = remote.askOf("j1");
    const got = taken ? remote.take("ann", { id: "j1", n, tab: "t1" }) : null, line = taken && tickets.open(got.ticket, "deepseek");
    if (taken) tickets.answer("ann", { ticket: got.ticket, at: 0, text: "half" });
    stop.abort(new Error("taken down"));
    assert.equal(remote.take("ann", { id: "j1", n, tab: "t1" }).is, "gone");
    if (taken) assert.deepEqual([tickets.answer("ann", { ticket: got.ticket, at: 4, text: "x" }).is, line.signal.aborted], ["gone", true]);
    assert.equal((await work).err.message, "taken down");
  }
  await assert.rejects(cook.triage({ ...TRIAGE, signal: AbortSignal.abort(new Error("off")) }), /off/);
  assert.deepEqual(remote.asks(), []);
});

test("a reader that has seen enough voids the ticket, and the same step asked again has another", async () => {
  const { remote, tickets, cook } = setup();
  const parts = cook.write({ ...WRITE, signal: signalOf().signal }), first = parts.next();
  const old = remote.take("ann", { id: "j1", n: 1, tab: "t1" });
  tickets.answer("ann", { ticket: old.ticket, at: 0, text: "x" });
  await first;
  await parts.return();
  assert.equal(tickets.answer("ann", { ticket: old.ticket, at: 1, text: "y" }).is, "gone");
  const work = drain(cook, WRITE);
  assert.equal(remote.take("ann", { id: "j1", n: 1, tab: "t1" }).is, "gone", "the number moves on");
  const fresh = remote.take("ann", { id: "j1", n: 2, tab: "t1" });
  tickets.answer("ann", { ticket: old.ticket, at: 0, text: "old", end: { ok: true } });
  tickets.answer("ann", { ticket: fresh.ticket, at: 0, text: "new", end: { ok: true } });
  assert.equal((await work).text, "new");
});

test("each step has its own time, whether a tab came for it or not", async () => {
  const mend = { ...WRITE, plan: { ...PLAN, think: true }, fix: { kind: "code", answer: "a", error: "b" } };
  for (const [ms, order, step] of [[45_000, null, "plan"], [180_000, WRITE, "write"], [300_000, { ...WRITE, plan: { ...PLAN, think: true } }, "write"], [300_000, mend, "mend"]]) {
    for (const taken of [false, true]) {
      const { remote, tickets, cook, pass } = setup();
      const work = order ? drain(cook, order) : cook.triage({ ...TRIAGE, signal: signalOf().signal }).then(() => ({}), (err) => ({ err }));
      assert.equal(remote.askOf("j1").step, step);
      pass(1000);
      const got = taken && remote.take("ann", { id: "j1", n: 1, tab: "t" });
      pass(ms - 1001);
      assert.ok(remote.askOf("j1"), `${step}: a moment before`);
      pass(1);
      assert.equal(remote.askOf("j1"), null, "time does not start again when a tab comes");
      if (taken) assert.equal(tickets.answer("ann", { ticket: got.ticket, at: 0, text: "x" }).is, "gone");
      assert.equal((await work).err.refusal, "timeout");
    }
  }
});

test("a tab that comes too late gets nothing, even if the clock has not been looked at", async () => {
  let time = 0;
  const now = () => time, remote = createRemoteCooks({ tickets: createTickets({ now }), now });
  const work = drain(remote.cookFor({ author: "ann", ...CHOICE }), WRITE);
  time = 180_000;
  assert.equal(remote.take("ann", { id: "j1", n: 1, tab: "t" }).is, "gone");
  assert.equal((await work).err.refusal, "timeout");
});

test("too long an answer fails as a bad one", async () => {
  const { remote, tickets, cook } = setup();
  const plan = cook.triage({ ...TRIAGE, signal: signalOf().signal }).catch((err) => err);
  assert.equal(tickets.answer("ann", { ticket: remote.take("ann", { id: "j1", n: 1, tab: "t" }).ticket, at: 0, text: "x".repeat(ANSWER_CHARS.plan + 1) }).is, "gone");
  assert.equal((await plan).message, "too much code");
  const work = drain(cook, WRITE), { ticket } = remote.take("ann", { id: "j1", n: 2, tab: "t" });
  assert.equal(tickets.answer("ann", { ticket, at: 0, text: "x".repeat(ANSWER_CHARS.write) }).is, "ok");
  assert.equal(tickets.answer("ann", { ticket, at: ANSWER_CHARS.write, text: "x" }).is, "gone");
  assert.equal((await work).err.message, "too much code");
});

test("what went wrong at the provider is the error the cook with a key would throw, and what it cost is still counted", async () => {
  for (const [error, kind, detail] of [["key", "key"], ["balance", "balance"], ["rate", "rate"], ["declined", "declined"], ["other", "other"], ["length", "other", "stream ended with length"]]) {
    const { remote, tickets, cook } = setup(), work = drain(cook, WRITE);
    tickets.answer("ann", { ticket: remote.take("ann", { id: "j1", n: 1, tab: "t" }).ticket, at: 0, text: "half", end: { error, usage: USAGE } });
    const { err, used } = await work;
    assert.deepEqual([err.name, err.kind, err.detail, used.length], ["ModelError", kind, detail, 1], error);
  }
});

test("a body is put together when a tab comes for it, from what may be shown then", () => {
  const { remote, cook } = setup(), secret = { page: "home", name: "bad", box: [0, 0, 9, 9], html: "x", rev: 1, prompt: "something that was taken down", jobId: "b" };
  void cook.triage({ ...TRIAGE, pieces: { "home/bad": secret }, renew: () => ({ pieces: {} }), signal: signalOf().signal });
  assert.doesNotMatch(JSON.stringify(remote.take("ann", { id: "j1", n: 1, tab: "t" }).body), /taken down/);
});

test("the kitchen can see who has come for which question and how the tunnel is, to know when somebody is away", () => {
  const { remote, tickets, cook, now, pass } = setup(), begun = now();
  void cook.triage({ ...TRIAGE, signal: signalOf().signal });
  const seen = { jobId: "j1", author: "ann", n: 1, step: "plan", askedAt: begun, tab: null, takenAt: null, line: null };
  assert.deepEqual(remote.asks(), [seen]);
  pass(10);
  const { ticket } = remote.take("ann", { id: "j1", n: 1, tab: "t1" });
  assert.deepEqual(remote.asks(), [{ ...seen, tab: "t1", takenAt: begun + 10, line: { openedAt: null, closedAt: null } }]);
  const line = tickets.open(ticket, "deepseek");
  pass(10);
  line.close();
  assert.deepEqual(remote.asks()[0].line, { openedAt: begun + 10, closedAt: begun + 20 });
  assert.equal(JSON.stringify(remote.asks()).includes(ticket), false);
});

test("only the menu can be ordered from", () => assert.throws(() => setup().remote.cookFor({ author: "ann", provider: "gemini", model: "deepseek-flash" }), /not on the menu/));

// The kitchen does not say which job a cook works for yet; that comes with step E of the design. Here the test does.
const working = (cook, kitchen) => {
  const named = (order) => ({ ...order, jobId: kitchen().jobs.find((j) => j.stage !== "queued").id });
  return { triage: (order) => cook.triage(named(order)), write: (order) => cook.write(named(order)) };
};

test("the kitchen cooks with it as with any other: plan, answer, mend, and the page changes", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { remote, tickets } = setup(), world = createWorld(), kitchen = createKitchen({ world });
  const until = async (ok) => { for (let i = 0; i < 200 && !ok(); i++) await sleep(2); assert.ok(ok(), "timed out"); };
  const answers = { plan: planText({ target: "cat" }), write: "{}\n<script>let a; let a;</script>", mend: "{}\n<b>cat</b>" }, steps = [];
  const submit = () => kitchen.submit("a cat", "ann", working(remote.cookFor({ author: "ann", ...CHOICE }), () => kitchen));
  const id = submit(), stage = () => kitchen.jobs.find((j) => j.id === id).stage;
  while (stage() !== "live" && stage() !== "failed") {
    await until(() => remote.askOf(id) || ["live", "failed"].includes(stage()));
    if (!remote.askOf(id)) break;
    const { n, step } = remote.askOf(id), { ticket } = remote.take("ann", { id, n, tab: "t" });
    steps.push(step);
    const text = answers[step], half = text.length >> 1;
    tickets.answer("ann", { ticket, at: 0, text: text.slice(0, half) });
    await sleep(1);
    tickets.answer("ann", { ticket, at: half, text: text.slice(half), end: { ok: true, usage: USAGE } });
    await sleep(1);
  }
  assert.deepEqual([stage(), steps, world.pieces["home/cat"].html], ["live", ["plan", "write", "mend"], "<b>cat</b>"]);
  assert.deepEqual(kitchen.jobs[0].bill.calls.map((c) => c.step), ["plan", "write", "mend"]);
});

test("the kitchen names each failure of it as it names those of the others", async (t) => {
  t.mock.method(console, "warn", () => {});
  const ends = { "model-key": { end: { error: "key" } }, declined: { end: { error: "declined" } }, broken: { end: { error: "length" } }, "bad-answer": { text: "x".repeat(ANSWER_CHARS.plan + 1) }, timeout: null };
  for (const [why, answer] of Object.entries(ends)) {
    const { remote, tickets, pass } = setup(), kitchen = createKitchen({ world: createWorld() });
    const id = kitchen.submit("a cat", "ann", working(remote.cookFor({ author: "ann", ...CHOICE }), () => kitchen));
    const { ticket } = remote.take("ann", { id, n: 1, tab: "t" });
    if (answer) tickets.answer("ann", { ticket, at: 0, text: "", ...answer });
    else pass(45_000);
    await sleep(5);
    assert.deepEqual([kitchen.jobs[0].stage, kitchen.jobs[0].why], ["failed", why]);
  }
});
