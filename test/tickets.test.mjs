// A ticket lets one tab of one person bring one answer, and open one tunnel for it.
import test from "node:test";
import assert from "node:assert/strict";
import { createTickets, DONE_MS } from "../server/tickets.mjs";

const USAGE = { inputTokens: 10, cachedTokens: 4, outputTokens: 5 };

function setup({ most = 20, limitMs = 1000 } = {}) {
  let time = 0;
  const heard = { text: "", overs: [] };
  const tickets = createTickets({ now: () => time });
  const give = (more) => tickets.give({ author: "ann", tab: "t1", job: "j1", step: "write", size: "think", provider: "gemini", limitMs, most, onText: (text) => { heard.text += text; }, onOver: (over) => heard.overs.push(over), ...more });
  return { tickets, heard, give, ticket: give(), pass: (ms) => { time += ms; } };
}

test("a ticket is 128 random bits, made anew each time, from a source that a test can replace", () => {
  const { ticket, give } = setup();
  assert.equal(Buffer.from(ticket, "base64url").length, 16);
  assert.notEqual(give(), ticket);
  const tickets = createTickets({ random: (n) => Buffer.alloc(n, 7) });
  assert.equal(tickets.give({ author: "ann", tab: "t", job: "j", step: "key", provider: "gemini", limitMs: 1 }), Buffer.alloc(16, 7).toString("base64url"));
});

test("text is taken once, in order, and a gap is told from where to go on", () => {
  const { tickets, ticket, heard } = setup();
  const say = (at, text, end) => tickets.answer("ann", { ticket, at, text, end });
  assert.deepEqual(say(0, "abc"), { is: "ok", at: 3 });
  assert.deepEqual(say(0, "abc"), { is: "ok", at: 3 }, "sent twice");
  assert.deepEqual(say(1, "bcde"), { is: "ok", at: 5 }, "half of it was there");
  assert.deepEqual(say(7, "hi"), { is: "gap", at: 5 });
  assert.deepEqual(say(7, "", { ok: true }), { is: "gap", at: 5 }, "nor does it end with a hole in it");
  assert.deepEqual(say(0, "abc", { ok: true }), { is: "gap", at: 5 }, "an end before what is there already is not this answer's end");
  assert.deepEqual([heard.text, heard.overs], ["abcde", []]);
});

test("an answer ends once: whatever comes after that is heard with patience and does nothing", () => {
  const { tickets, ticket, heard, pass } = setup();
  const last = { ticket, at: 0, text: "abc", end: { ok: true, usage: USAGE } };
  assert.deepEqual(tickets.answer("ann", last), { is: "ok", at: 3 });
  for (const again of [last, { ...last, at: 3, text: "more" }, { ...last, end: { error: "key" } }, { ...last, at: 90 }]) assert.deepEqual(tickets.answer("ann", again), { is: "ok", at: 3 });
  tickets.revoke(ticket);
  assert.equal(tickets.answer("ann", last).is, "ok", "its question is gone, but it was answered");
  assert.equal(tickets.answer("bob", last).is, "gone");
  assert.equal(tickets.open(ticket, "gemini"), null);
  assert.deepEqual([heard.text, heard.overs], ["abc", [{ why: "answered", usage: USAGE, error: null }]]);
  pass(DONE_MS);
  tickets.tick();
  assert.equal(tickets.answer("ann", last).is, "gone", "and it is not kept for ever");
});

test("nobody else can answer, and nobody can guess", () => {
  const { tickets, ticket, heard } = setup();
  assert.equal(tickets.answer("bob", { ticket, at: 0, text: "x" }).is, "gone");
  for (const wrong of ["", undefined, null, {}, "x".repeat(22), "__proto__"]) assert.equal(tickets.answer("ann", { ticket: wrong, at: 0, text: "x" }).is, "gone");
  assert.equal(heard.text, "");
  assert.equal(tickets.answer("ann", { ticket, at: 0, text: "x" }).is, "ok", "a try by somebody else does no harm");
});

test("what is not an answer changes nothing", () => {
  const { tickets, ticket, heard } = setup();
  const bad = [
    { at: -1 }, { at: 0.5 }, { at: "0" }, { at: undefined }, { text: 5 }, { text: undefined }, { end: true }, { end: {} }, { end: { ok: false } }, { end: { ok: true, error: "key" } }, { end: { error: "constructor" } }, { end: [] },
    ...[NaN, Infinity, -1, 1.5, "5", null, undefined, 1e300].map((n) => ({ end: { ok: true, usage: { ...USAGE, outputTokens: n } } })),
    { end: { ok: true, usage: { ...USAGE, cachedTokens: 11 } } }, { end: { ok: true, usage: "none" } }, { end: { ok: true, usage: {} } },
  ];
  for (const more of bad) assert.deepEqual(tickets.answer("ann", { ticket, at: 0, text: "x", ...more }), { is: "bad", at: 0 }, JSON.stringify(more));
  assert.deepEqual(heard, { text: "", overs: [] });
});

test("the count of tokens may be missing, comes with a failure too, and nothing else gets in with it", () => {
  for (const [end, usage, error] of [[{ ok: true }, null, null], [{ ok: true, usage: null }, null, null], [{ error: "length", usage: { ...USAGE, usd: -5, note: "hi" } }, USAGE, "length"], [{ error: "key" }, null, "key"]]) {
    const { tickets, ticket, heard } = setup();
    assert.equal(tickets.answer("ann", { ticket, at: 0, text: "", end }).is, "ok");
    assert.deepEqual(heard.overs, [{ why: "answered", usage, error }]);
  }
});

test("an answer that is too long is over at once, and nothing of the part that was too much is passed on", () => {
  const { tickets, ticket, heard } = setup({ most: 5 });
  assert.equal(tickets.answer("ann", { ticket, at: 0, text: "12345" }).is, "ok", "all there is room for");
  assert.equal(tickets.answer("ann", { ticket, at: 5, text: "6", end: { ok: true } }).is, "gone");
  assert.equal(tickets.answer("ann", { ticket, at: 5, text: "" }).is, "gone");
  assert.deepEqual(heard, { text: "12345", overs: [{ why: "long" }] });
});

test("time runs out by itself, and also for whoever comes before the clock has been looked at", () => {
  for (const look of [(s) => s.tickets.tick(), (s) => s.tickets.answer("ann", { ticket: s.ticket, at: 0, text: "x" }), (s) => s.tickets.open(s.ticket, "gemini")]) {
    const all = setup();
    all.pass(999);
    all.tickets.tick();
    assert.equal(all.tickets.answer("ann", { ticket: all.ticket, at: 0, text: "" }).is, "ok");
    all.pass(1);
    look(all);
    assert.deepEqual(all.heard, { text: "", overs: [{ why: "late" }] });
    all.tickets.tick();
    assert.equal(all.heard.overs.length, 1, "once");
    assert.equal(all.tickets.answer("ann", { ticket: all.ticket, at: 0, text: "x" }).is, "gone");
  }
});

test("a ticket opens one tunnel, to its own provider, which closes with it", () => {
  const { tickets, ticket, give, pass } = setup();
  assert.deepEqual([ticket, "nonsense", null].map(tickets.authorOf), ["ann", null, null]);
  assert.equal(tickets.open(ticket, "deepseek"), null);
  assert.equal(tickets.open("nonsense", "gemini"), null);
  const line = tickets.open(ticket, "gemini");
  assert.deepEqual([line.author, line.tab, line.job, line.step, line.size, line.leftMs, line.signal.aborted], ["ann", "t1", "j1", "write", "think", 1000, false]);
  assert.equal(tickets.open(ticket, "gemini"), null, "used");
  assert.deepEqual(tickets.lineOf(ticket), { openedAt: 0, closedAt: null });
  pass(50);
  line.close();
  assert.deepEqual(tickets.lineOf(ticket), { openedAt: 0, closedAt: 50 });
  assert.equal(tickets.open(ticket, "gemini"), null, "and not again after that");
  assert.equal(tickets.answer("ann", { ticket, at: 0, text: "x" }).is, "ok", "the last part of an answer may come after the tunnel has closed");
  tickets.revoke(ticket);
  assert.equal(line.signal.aborted, true);
  line.close();
  assert.equal(tickets.lineOf(ticket), null);
  const [ended, late] = [give(), give({ limitMs: 10 })], lines = [ended, late].map((one) => tickets.open(one, "gemini"));
  tickets.answer("ann", { ticket: ended, at: 0, text: "", end: { ok: true } });
  pass(10);
  tickets.tick();
  assert.deepEqual(lines.map((one) => one.signal.aborted), [true, true]);
});

test("a revoked ticket is gone at once, and nobody is told what they know", () => {
  const { tickets, ticket, heard } = setup();
  tickets.revoke(ticket);
  tickets.revoke(ticket);
  assert.equal(tickets.answer("ann", { ticket, at: 0, text: "x", end: { ok: true } }).is, "gone");
  assert.deepEqual(heard, { text: "", overs: [] });
});

test("a ticket that is only for a tunnel takes no text", () => {
  const { tickets } = setup();
  const ticket = tickets.give({ author: "ann", tab: "t1", job: "key", step: "key", provider: "gemini", limitMs: 1000 });
  assert.ok(tickets.open(ticket, "gemini"));
  assert.equal(tickets.answer("ann", { ticket, at: 0, text: "x" }).is, "gone");
});
