// What the kitchen does while the browser that answers for a prompt is gone, and when it is back. The questions, the tickets, the tabs
// and the kitchen are the real ones; only the clock and the browsers are made up.
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { AWAY_MS, createAbsence } from "../server/absence.mjs";
import { createHistory } from "../server/history.mjs";
import { AWAY_AT_MOST_MS, createKitchen, LIMITS_MS, MOST_ASKS, STOVE } from "../server/kitchen.mjs";
import { createLive } from "../server/live.mjs";
import { createReactions } from "../server/reactions.mjs";
import { createRemoteCooks } from "../server/remote-cook.mjs";
import { createShared } from "../server/shared.mjs";
import { createTabs } from "../server/tabs.mjs";
import { createTickets } from "../server/tickets.mjs";
import { createWorld } from "../server/world.mjs";
import { eventsOf } from "../tools/eval-scenes.mjs";
import { planText } from "./fake-model.mjs";

const CHOICE = { provider: "deepseek", model: "deepseek-flash" }, BAD = "{}\n<script>let a; let a;</script>";
const ANSWERS = { plan: planText({ target: "cat" }), write: "{}\n<b>one</b>", mend: "{}\n<b>two</b>" };
const settle = () => sleep(3);
const piece = (name, more) => ({ name, box: [0, 0, 50, 50], html: `html-${name}`, author: "zoe", prompt: `prompt-${name}`, ...more });

function setup({ start = [], ...more } = {}) {
  let time = Date.UTC(2026, 11, 22);
  const now = () => time, history = eventsOf(start), world = createWorld({ history });
  const tabs = createTabs({ now }), tickets = createTickets({ now }), remote = createRemoteCooks({ tickets, now });
  const kitchen = createKitchen({ world, now, absent: createAbsence({ remote, tabs, now }), ...more });
  const tick = () => { tickets.tick(); remote.tick(); kitchen.tick(); };
  const job = (id) => kitchen.jobs.find((j) => j.id === id);

  // A tab of somebody's browser, with its stream open.
  function browser(author, tab) {
    let leave = tabs.open(author, tab), line = null, got = null;
    return {
      take: (id, n = remote.askOf(id)?.n) => remote.take(author, { id, n, tab }),
      back: (id) => kitchen.back(author, id),
      // Comes for the question that waits and opens its tunnel.
      begin(id) {
        got = this.take(id);
        assert.equal(got.is, "ok");
        line = tickets.open(got.ticket, got.provider);
        return { ...got, line };
      },
      say: (text, at = 0, end) => tickets.answer(author, { ticket: got.ticket, at, text, end }).is,
      hangUp: () => line.close(),
      close() { line?.close(); leave(); },
      open() { leave = tabs.open(author, tab); },
      async answer(id, text = ANSWERS[remote.askOf(id).step]) {
        this.begin(id);
        assert.equal(this.say(text, 0, { ok: true }), "ok");
        this.hangUp();
        await settle();
      },
    };
  }
  return {
    world, history, kitchen, remote, tickets, tabs, tick, browser, job, now,
    submit: (author, prompt = "p", address = null, page = "home") => kitchen.submit(prompt, author, remote.cookFor({ author, ...CHOICE }), page, null, address),
    stage: (id) => job(id)?.stage,
    async pass(ms) { time += ms; tick(); await settle(); },
  };
}
// Brings a prompt to where `step` is asked.
async function upTo(s, tab, id, step) {
  if (step === "plan") return;
  await tab.answer(id);
  if (step === "mend") await tab.answer(id, BAD);
  assert.equal(s.remote.askOf(id).step, step);
}

test("a prompt nobody comes for leaves the stove after 15 seconds, and the next one gets its place at once", async () => {
  const s = setup({ burners: 1 }), a = s.submit("ann"), b = s.submit("bob");
  await s.pass(AWAY_MS - 1);
  assert.deepEqual([s.stage(a), s.stage(b)], ["aiming", "queued"]);
  await s.pass(1);
  assert.deepEqual([s.stage(a), s.stage(b)], ["away", "aiming"]);
  assert.deepEqual([s.remote.askOf(a), s.remote.askOf(b)], [null, { n: 1, step: "plan" }]);
  assert.equal(AWAY_MS, 15_000);
});

for (const step of ["plan", "write", "mend"]) {
  test(`gone in the middle of "${step}" and back: only that step is asked again, with a new ticket, and it lands`, async (t) => {
    t.mock.method(console, "warn", () => {});
    const s = setup(), id = s.submit("ann"), tab = s.browser("ann", "t1");
    await upTo(s, tab, id, step);
    const old = tab.begin(id), { n } = s.remote.askOf(id);
    assert.equal(tab.say(ANSWERS[step].slice(0, 6)), "ok");
    tab.close();
    await s.pass(AWAY_MS - 1);
    assert.notEqual(s.stage(id), "away");
    await s.pass(1);
    assert.deepEqual([s.stage(id), s.job(id).html, s.job(id).tail, s.job(id).chars], ["away", "", "", 0]);
    assert.equal(old.line.signal.aborted, true, "a tunnel that is still there closes");
    assert.equal(tab.say("late", 6), "gone");
    await s.pass(60_000);

    tab.open();
    assert.equal(tab.back(id), true);
    await settle();
    assert.deepEqual(s.remote.askOf(id), { n: n + 1, step });
    assert.equal(tab.take(id, n).is, "gone", "the old question is over");
    assert.notEqual(tab.take(id).ticket, old.ticket);
    for (const left of ["plan", "write", "mend"].slice(["plan", "write", "mend"].indexOf(step), step === "mend" ? 3 : 2)) {
      assert.equal(s.remote.askOf(id).step, left);
      await tab.answer(id);
    }
    assert.deepEqual([s.stage(id), s.world.pieces["home/cat"].html], ["live", step === "mend" ? "<b>two</b>" : "<b>one</b>"]);
  });
}

test("nobody is away while either the tunnel or the page is there, and the 15 seconds begin when the second one goes", async () => {
  const s = setup(), id = s.submit("ann"), tab = s.browser("ann", "t1");
  tab.begin(id);
  const leave = s.tabs.open("ann", "t1");
  tab.close(); // The tunnel and one of the two streams.
  await s.pass(20_000);
  assert.equal(s.stage(id), "aiming", "the page is there");
  leave();
  await s.pass(AWAY_MS - 1);
  assert.equal(s.stage(id), "aiming");
  await s.pass(1);
  assert.equal(s.stage(id), "away");

  const other = setup(), id2 = other.submit("ann"), tickets = other.tickets;
  const { ticket } = other.remote.take("ann", { id: id2, n: 1, tab: "t1" }), leave2 = other.tabs.open("ann", "t1"), line = tickets.open(ticket, "deepseek");
  leave2(); other.tabs.open("ann", "t2");
  await other.pass(20_000);
  assert.equal(other.stage(id2), "aiming", "the tunnel is there");
  assert.equal(line.signal.aborted, false);
});

test("a stream that comes back within the 15 seconds changes nothing", async () => {
  const s = setup(), id = s.submit("ann"), tab = s.browser("ann", "t1");
  tab.begin(id);
  tab.close();
  await s.pass(AWAY_MS - 1);
  tab.open();
  await s.pass(10_000);
  assert.deepEqual([s.stage(id), s.remote.askOf(id).n], ["aiming", 1]);
});

test("a page that is loaded again is a new tab: it takes over once the old one is known to be gone", async () => {
  const s = setup(), id = s.submit("ann"), old = s.browser("ann", "t1");
  await upTo(s, old, id, "write");
  old.begin(id);
  old.close();
  const fresh = s.browser("ann", "t2");
  assert.equal(fresh.take(id).is, "taken");
  assert.equal(fresh.back(id), false, "it is still on the stove");
  await s.pass(AWAY_MS);
  assert.equal(fresh.back(id), true);
  await settle();
  await fresh.answer(id);
  assert.equal(s.stage(id), "live");
});

test("of several tabs one works, and another one goes on when it is closed", async () => {
  const s = setup(), id = s.submit("ann"), [a, b, c] = ["t1", "t2", "t3"].map((name) => s.browser("ann", name));
  a.begin(id);
  assert.deepEqual([b.take(id).is, c.take(id).is], ["taken", "taken"]);
  a.close();
  await s.pass(AWAY_MS);
  assert.deepEqual([b.back(id), c.back(id)], [true, false], "the first one brings it back");
  await settle();
  assert.deepEqual([c.take(id).is, b.take(id).is, c.take(id).is], ["ok", "taken", "ok"], "and whoever is first then has it");
});

test("a tab that lost its tunnel and comes again gets a new question at once, and the prompt keeps its burner", async (t) => {
  t.mock.method(console, "warn", () => {});
  const s = setup({ burners: 1 }), id = s.submit("ann"), next = s.submit("bob"), tab = s.browser("ann", "t1");
  await upTo(s, tab, id, "write");
  for (let i = 1; i < MOST_ASKS; i++) {
    const { n } = s.remote.askOf(id), { ticket } = tab.begin(id);
    tab.say("{}\n<b>ha");
    assert.equal(tab.take(id).ticket, ticket, "while the tunnel is there it is the same one");
    tab.hangUp();
    assert.equal(tab.take(id).is, "gone");
    await settle();
    assert.deepEqual([s.remote.askOf(id), s.stage(next)], [{ n: n + 1, step: "write" }, "queued"]);
    assert.equal(s.job(id).html, "");
  }
  tab.begin(id);
  tab.hangUp();
  tab.take(id);
  await settle();
  assert.deepEqual([s.stage(id), s.job(id).why], ["failed", "broken"], `a step is asked ${MOST_ASKS} times at most`);
});

test("one step is asked five times at most, and the next step has five of its own", async (t) => {
  t.mock.method(console, "warn", () => {});
  const s = setup(), id = s.submit("ann"), tab = s.browser("ann", "t1");
  const leaveAndReturn = async () => { await s.pass(AWAY_MS); assert.equal(s.stage(id), "away"); assert.equal(tab.back(id), true); await settle(); };
  for (let i = 1; i < MOST_ASKS; i++) await leaveAndReturn();
  await tab.answer(id);
  for (let i = 1; i < MOST_ASKS; i++) await leaveAndReturn();
  assert.deepEqual(s.remote.askOf(id), { n: 2 * MOST_ASKS, step: "write" });
  await s.pass(AWAY_MS);
  assert.deepEqual([s.stage(id), s.job(id).why, MOST_ASKS], ["failed", "away", 5]);
});

test("ten minutes away, all absences together and without the time in line, and it has failed", async (t) => {
  t.mock.method(console, "warn", () => {});
  const s = setup({ burners: 1 }), id = s.submit("ann"), tab = s.browser("ann", "t1");
  await s.pass(AWAY_MS);
  await s.pass(AWAY_AT_MOST_MS - 1000);
  assert.equal(s.stage(id), "away");
  const other = s.submit("bob"), bob = s.browser("bob", "t1"), { ticket } = bob.begin(other);
  assert.equal(tab.back(id), true);
  assert.equal(s.stage(id), "queued");
  await s.pass(44_000);
  assert.equal(s.stage(id), "queued", "in line nobody is away");
  s.tickets.answer("bob", { ticket, at: 0, text: "", end: { error: "other" } });
  await settle();
  assert.equal(s.stage(id), "aiming");
  await s.pass(AWAY_MS);
  assert.equal(s.stage(id), "away");
  await s.pass(999);
  assert.equal(s.stage(id), "away");
  await s.pass(1);
  assert.deepEqual([s.stage(id), s.job(id).why, AWAY_AT_MOST_MS], ["failed", "away", 600_000]);
  assert.equal(tab.back(id), false);
  await s.pass(5000);
  assert.deepEqual([s.job(id), s.kitchen.find(id)?.prompt], [undefined, "p"]);
});

test("if only the second answer is left undone, the first one that can be used goes live", async (t) => {
  t.mock.method(console, "warn", () => {});
  const no = { check: { ok: false, saw: "nothing" }, worse: [] };
  const s = setup({ tryOut: async () => no }), id = s.submit("ann"), tab = s.browser("ann", "t1");
  await tab.answer(id, planText({ target: "cat", hard: true }));
  await tab.answer(id);
  assert.equal(s.remote.askOf(id).step, "mend");
  await s.pass(AWAY_MS);
  await s.pass(AWAY_AT_MOST_MS);
  assert.deepEqual([s.stage(id), s.world.pieces["home/cat"].html], ["live", "<b>one</b>"]);
});

test("whoever is back is first in line, before those who wait longer, and does not push anybody off", async () => {
  const s = setup({ burners: 1 }), [a, b] = [s.submit("ann"), s.submit("bob")], tab = s.browser("ann", "t1");
  const [c, d] = [s.submit("cid"), s.submit("dan")];
  await s.pass(AWAY_MS);
  assert.deepEqual([a, b, c, d].map(s.stage), ["away", "aiming", "queued", "queued"]);
  tab.back(a);
  assert.deepEqual([a, b, c, d].map(s.stage), ["queued", "aiming", "queued", "queued"]);
  await s.pass(AWAY_MS);
  assert.deepEqual([a, b, c, d].map(s.stage), ["aiming", "away", "queued", "queued"]);
  await tab.answer(a);
  await tab.answer(a);
  assert.deepEqual([a, b, c, d].map(s.stage), ["live", "away", "aiming", "queued"], "later prompts take their turn as before");
});

test("whoever is back goes before somebody who sent a prompt earlier and still waits", async () => {
  const s = setup({ burners: 2 }), ann = s.browser("ann", "t1"), a1 = s.submit("ann"), [b, a2, c, d, e] = ["bob", "ann", "cid", "dan", "eve"].map((who) => s.submit(who));
  await ann.answer(a1);
  ann.begin(a1);
  await s.pass(AWAY_MS);
  assert.deepEqual([b, a2, c].map(s.stage), ["away", "queued", "aiming"], "ann has one there already, so cid is next");
  await s.pass(AWAY_MS);
  s.kitchen.back("cid", c);
  assert.deepEqual([a2, c, d, e].map(s.stage), ["queued", "queued", "aiming", "queued"]);
  await s.pass(AWAY_MS);
  assert.deepEqual([a2, c, d, e].map(s.stage), ["queued", "aiming", "away", "queued"]);
});

test("a tab that came for a question has its 15 seconds from then, also if no stream of it is known yet", async () => {
  const s = setup(), id = s.submit("ann");
  await s.pass(10_000);
  assert.equal(s.remote.take("ann", { id, n: 1, tab: "new" }).is, "ok");
  await s.pass(AWAY_MS - 1);
  assert.equal(s.stage(id), "aiming");
  await s.pass(1);
  assert.equal(s.stage(id), "away");
});

test("only the author brings a prompt back, and only one that is away", async () => {
  const s = setup(), id = s.submit("ann");
  assert.equal(s.kitchen.back("ann", id), false);
  await s.pass(AWAY_MS);
  for (const [author, job] of [["bob", id], ["ann", "nothing"], ["ann", undefined], ["ann", { id }]]) assert.equal(s.kitchen.back(author, job), false);
  assert.equal(s.kitchen.back("ann", id), true);
  assert.equal(s.kitchen.back("ann", id), false);
});

test("the kitchen's own timer means nothing while somebody is away", async (t) => {
  const real = AbortSignal.timeout, limits = [];
  t.mock.method(AbortSignal, "timeout", (ms) => { limits.push(ms); return real.call(AbortSignal, limits.length === 1 ? 40 : 60_000); });
  const s = setup(), id = s.submit("ann"), tab = s.browser("ann", "t1");
  await s.pass(AWAY_MS);
  await sleep(80);
  assert.equal(s.stage(id), "away", "the timer of the first question has gone off");
  tab.back(id);
  await settle();
  await tab.answer(id);
  await tab.answer(id);
  assert.deepEqual([s.stage(id), limits], ["live", [LIMITS_MS.plan, LIMITS_MS.plan, LIMITS_MS.write]]);
});

test("a prompt that fails after an absence says why, and not that it took too long", async (t) => {
  t.mock.method(console, "warn", () => {});
  const real = AbortSignal.timeout;
  let first = true;
  t.mock.method(AbortSignal, "timeout", () => { const ms = first ? 20 : 60_000; first = false; return real.call(AbortSignal, ms); });
  const s = setup(), id = s.submit("ann");
  await s.pass(AWAY_MS);
  await sleep(50);
  await s.pass(AWAY_AT_MOST_MS);
  assert.deepEqual([s.stage(id), s.job(id).why], ["failed", "away"]);
});

test("the eight minutes for all answers together are those on the stove", async (t) => {
  const real = AbortSignal.timeout, limits = [];
  t.mock.method(AbortSignal, "timeout", (ms) => { limits.push(ms); return real.call(AbortSignal, 60_000); });
  const s = setup(), id = s.submit("ann"), tab = s.browser("ann", "t1");
  await tab.answer(id, planText({ target: "cat", hard: true }));
  for (let i = 0; i < 2; i++) {
    tab.begin(id);
    await s.pass(200_000);
    tab.close();
    await s.pass(AWAY_MS);
    await s.pass(120_000);
    tab.open();
    tab.back(id);
    await settle();
  }
  assert.deepEqual(limits, [LIMITS_MS.plan, LIMITS_MS.think, LIMITS_MS.all - 215_000, LIMITS_MS.all - 430_000]);
});

test("taken down on the stove: the ticket is worth nothing and the tunnel closes at once", async () => {
  for (const how of ["the prompt itself", "what it changes"]) {
    const s = setup({ start: [piece("cat")] }), id = s.submit("ann"), tab = s.browser("ann", "t1");
    await upTo(s, tab, id, "write");
    const { line } = tab.begin(id), bad = s.world.pieces["home/cat"].jobId;
    s.kitchen.takedown(how === "the prompt itself" ? id : bad, { page: "home", author: "zoe" });
    assert.deepEqual([line.signal.aborted, tab.say("{}\n<b>x</b>", 0, { ok: true }), s.remote.askOf(id), tab.take(id, 2).is], [true, "gone", null, "gone"], how);
    await settle();
    assert.equal(s.stage(id), how === "the prompt itself" ? undefined : "gone");
  }
});

test("taken down while its author is away or in line again: it cannot be brought back", async () => {
  for (const back of [false, true]) for (const what of ["prompt", "target", "need"]) {
    const s = setup({ burners: 1, start: [piece("cat"), piece("dog")] }), id = s.submit("ann"), tab = s.browser("ann", "t1");
    await tab.answer(id, planText({ target: "cat", kind: "feature", need: ["dog"] }));
    const next = s.submit("bob", "p", null, "shop");
    await s.pass(AWAY_MS);
    if (back) assert.equal(tab.back(id), true);
    assert.equal(s.stage(id), back ? "queued" : "away");
    const job = { prompt: id, target: s.world.pieces["home/cat"].jobId, need: s.world.pieces["home/dog"].jobId }[what];
    assert.equal(s.kitchen.takedown(job, { page: "home", author: "zoe" }), true);
    assert.equal(s.stage(id), what === "prompt" ? undefined : "gone");
    assert.equal(tab.back(id), false);
    await s.pass(AWAY_MS);
    assert.deepEqual([s.stage(next), s.remote.askOf(id)], ["away", null], `${what} ${back}`);
  }
});

test("a prompt that is away stops, too, if what was live in its piece meanwhile is taken down", async () => {
  for (const back of [false, true]) {
    const s = setup({ burners: 1, start: [piece("cat")] }), id = s.submit("ann"), tab = s.browser("ann", "t1");
    await tab.answer(id, planText({ target: "cat", kind: "look" }));
    s.submit("bob", "p", null, "shop");
    await s.pass(AWAY_MS);
    s.world.land({ action: "put", page: "home", target: "cat", box: [0, 0, 50, 50], html: "bad", author: "bob", prompt: "b", jobId: "bad" });
    if (back) tab.back(id);
    assert.equal(s.stage(id), back ? "queued" : "away");
    s.kitchen.takedown("bad", { page: "home", author: "bob" });
    assert.equal(s.stage(id), "gone");
  }
});

test("a question that is asked again, and one that is fetched late, hold nothing that was taken down meanwhile", async () => {
  const s = setup({ start: [piece("bad"), piece("good")] }), bad = s.world.pieces["home/bad"].jobId;
  const plan = s.submit("ann", "one", null, "shop"), write = s.submit("bob", "two"), ann = s.browser("ann", "t1"), bob = s.browser("bob", "t1");
  await bob.answer(write, planText({ target: "good", kind: "look" }));
  assert.match(JSON.stringify([ann.take(plan).body, bob.take(write).body]), /prompt-bad/);
  await s.pass(AWAY_MS);
  assert.deepEqual([s.stage(plan), s.stage(write)], ["aiming", "writing"], "their pages are there");
  s.kitchen.takedown(bad, { page: "home", author: "zoe" });
  const late = JSON.stringify([ann.take(plan).body, bob.take(write).body]);
  assert.match(late, /html-good/);
  assert.doesNotMatch(late, /(html|prompt)-bad|home\/bad/);
  ann.close(); bob.close();
  await s.pass(AWAY_MS);
  assert.deepEqual([s.stage(plan), s.stage(write)], ["away", "away"]);
  ann.back(plan); bob.back(write);
  await settle();
  assert.doesNotMatch(JSON.stringify([ann.take(plan).body, bob.take(write).body]), /(html|prompt)-bad|home\/bad/);
});

test("a plan that is made again is about the page as it is then", async () => {
  const s = setup({ start: [piece("cat")] }), id = s.submit("ann"), tab = s.browser("ann", "t1");
  await s.pass(AWAY_MS);
  s.world.land({ action: "put", page: "home", target: "dog", box: [0, 0, 9, 9], html: "fresh", author: "bob", prompt: "a dog", jobId: "new" });
  tab.back(id);
  await settle();
  await tab.answer(id, planText({ target: "cat", kind: "feature", need: ["dog"] }));
  assert.match(JSON.stringify(tab.take(id).body), /fresh/);
});

test("others change the piece while its author is away: both changes are there in the end", async () => {
  const s = setup({ start: [piece("cat", { html: "one\ntwo\nthree" })] }), id = s.submit("ann"), tab = s.browser("ann", "t1");
  await tab.answer(id, planText({ target: "cat", kind: "look" }));
  await s.pass(AWAY_MS);
  s.world.land({ action: "put", page: "home", target: "cat", box: [0, 0, 50, 50], html: "one\ntwo\ntheirs", author: "bob", prompt: "b", jobId: "b" });
  tab.back(id);
  await settle();
  await tab.answer(id, "{}\nmine\ntwo\nthree");
  assert.equal(s.world.pieces["home/cat"].html, "mine\ntwo\ntheirs");
});

test("on the stove at once: 3 of one browser, 12 of one address, 24 in all, and who may not start holds nobody up", () => {
  const s = setup(), cooking = (test) => s.kitchen.jobs.filter((j) => j.stage === "aiming" && test(j)).length;
  for (let i = 0; i < 5; i++) s.submit("ann", "p", "A1");
  assert.equal(cooking((j) => j.author === "ann"), 3);
  for (let i = 0; i < 20; i++) s.submit(`a${i}`, "p", "A1");
  assert.equal(cooking(() => true), 12);
  for (let i = 0; i < 20; i++) s.submit(`b${i}`, "p", "A2");
  assert.equal(cooking(() => true), 24);
  assert.equal(cooking((j) => j.author.startsWith("b")), 12);
  assert.deepEqual(STOVE, { author: 3, address: 12, site: 24 });
  const unknown = setup();
  for (let i = 0; i < 30; i++) unknown.submit(`c${i}`);
  assert.equal(unknown.kitchen.jobs.filter((j) => j.stage === "aiming").length, 24, "an address nobody knows is no address");
});

test("somebody away takes no place on the stove, but still counts as a prompt that is not done", async () => {
  const s = setup();
  for (let i = 0; i < 10; i++) s.submit("ann");
  await s.pass(AWAY_MS);
  assert.deepEqual([s.kitchen.jobs.filter((j) => j.stage === "away").length, s.kitchen.jobs.filter((j) => j.stage === "aiming").length], [3, 3]);
  assert.equal(s.submit("ann"), "own-prompts");
});

function viewer(live, id, page = "home") {
  let got = [];
  live.join({ write: (d) => { got.push(String(d)); return true; }, on() {}, once() {} }, id, page);
  return { text: () => got.join(""), mine: () => JSON.parse(got.findLast((x) => x.startsWith("event: mine")).split("data: ")[1]) };
}
const liveFor = (s, more) => createLive({ build: "1", world: s.world, kitchen: s.kitchen, data: createShared({}), history: createHistory(s.history), visit: () => () => {}, reactions: createReactions({ knows: () => true }), ...more });

test("the author's tabs are told of every question that waits, which nobody else is, and which start of the server this is", async () => {
  const s = setup(), live = liveFor(s, { askOf: s.remote.askOf, boot: "boot-1" });
  const ids = Array.from({ length: 6 }, () => s.submit("ann")), [one, two] = [viewer(live, "ann"), viewer(live, "ann", "shop")], other = viewer(live, "eve");
  live.tick();
  for (const tab of [one, two]) {
    assert.equal(tab.mine().boot, "boot-1");
    assert.deepEqual(tab.mine().jobs.filter((j) => j.ask).map(({ id, ask }) => [id, ask]), ids.slice(0, 3).map((id) => [id, { n: 1, step: "plan" }]), "also those that are not among the newest");
  }
  s.browser("ann", "t1").begin(ids[0]);
  await s.pass(AWAY_MS);
  live.tick();
  assert.deepEqual(one.mine().jobs.map((j) => [j.id, j.stage, j.ask]).slice(0, 3), [[ids[0], "aiming", { n: 1, step: "plan" }], [ids[1], "away", null], [ids[2], "away", null]]);
  assert.doesNotMatch(other.text(), /"ask"/);
  assert.match(other.text(), /"away"/);
});

test("without questions the author is told what she always was", () => {
  const s = setup(), live = liveFor(s), tab = viewer(live, "ann");
  s.submit("ann");
  live.tick();
  assert.deepEqual([Object.keys(tab.mine()), Object.hasOwn(tab.mine().jobs[0], "ask")], [["jobs"], false]);
});

test("in the list everyone sees, those who are away come last, and who is back waits before the others", async () => {
  const s = setup({ burners: 1 }), live = liveFor(s, { askOf: s.remote.askOf, boot: "b" }), eve = viewer(live, "eve");
  const [a, b, c] = ["ann", "bob", "cid"].map((who) => s.submit(who)), ann = viewer(live, "ann"), cid = viewer(live, "cid");
  await s.pass(AWAY_MS);
  live.tick();
  const order = () => JSON.parse(eve.text().match(/"order":(\[.*?\])/g).at(-1).slice(8));
  assert.deepEqual(order(), [b, c, a]);
  s.kitchen.back("ann", a);
  live.tick();
  assert.deepEqual([order(), ann.mine().jobs[0].ahead, cid.mine().jobs[0].ahead], [[b, a, c], 0, 1]);
});

test("whatever browsers do, the stove is never too full, no burner is lost and every prompt ends", async (t) => {
  t.mock.method(console, "warn", () => {});
  let seed = 7;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const s = setup({ burners: 5 }), people = Array.from({ length: 8 }, (_, i) => ({ name: `p${i}`, tab: s.browser(`p${i}`, "t1"), on: true }));
  const ids = people.flatMap(({ name }, i) => Array.from({ length: 4 }, () => ({ name, id: s.submit(name, `by ${name}`, `A${i % 2}`) })));
  const ended = ({ id }) => !s.job(id) || ["live", "failed"].includes(s.stage(id)), cooking = () => s.kitchen.jobs.filter((j) => ["aiming", "thinking", "writing", "trying"].includes(j.stage));
  let rounds = 0;
  for (; !ids.every(ended); rounds++) {
    assert.ok(rounds < 3000, "it never ends");
    const { name, tab } = people[random(8)], mine = ids.filter((one) => one.name === name && !ended(one)), { id } = mine[random(mine.length)] ?? {};
    if (id && s.stage(id) === "away") tab.back(id);
    else if (id && s.remote.askOf(id) && s.remote.asks().find((ask) => ask.jobId === id).tab === null) {
      const { step } = s.remote.askOf(id);
      tab.begin(id);
      if (random(3)) tab.say(ANSWERS[step], 0, { ok: true });
      tab.hangUp();
      if (!random(3)) { tab.close(); tab.open(); }
    } else if (id && !random(3)) tab.take(id);
    await s.pass(random(4000));
    const now = cooking();
    assert.ok(now.length <= 5);
    for (const list of Object.values(Object.groupBy(now, (j) => j.author))) assert.ok(list.length <= STOVE.author);
    assert.deepEqual(s.remote.asks().map((a) => a.jobId).filter((job) => !now.some((j) => j.id === job)), [], "only what is on the stove is asked");
  }
  assert.deepEqual([s.remote.asks(), cooking()], [[], []]);
  assert.ok(ids.length === 32 && rounds > 50);
});
