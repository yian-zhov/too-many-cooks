// A change that took thought is tried before it goes live: how often it is written, what the model is told, what the author sees.
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { MEND_BUDGET, sizeOf, triageMessages, writeMessages } from "../server/context.mjs";
import { createKitchen, LIMITS_MS } from "../server/kitchen.mjs";
import { createLive } from "../server/live.mjs";
import { createHistory } from "../server/history.mjs";
import { createShared } from "../server/shared.mjs";
import { createReactions } from "../server/reactions.mjs";
import { createTrials, readTrial } from "../server/trials.mjs";
import { createWorld } from "../server/world.mjs";
import { eventsOf, MARIO, ME, OTHERS } from "../tools/eval-scenes.mjs";
import { planText } from "./fake-model.mjs";

const until = async (ok) => { for (let i = 0; i < 400 && !ok(); i++) await sleep(5); assert.ok(ok(), "timed out"); };
const CHECK = `<script type="check">return { ok: true, saw: "SECRETCHECK" };</script>`;
const PIECE = [{ name: "game", box: [0, 0, 50, 50], html: "<b>old</b>", author: "ann", prompt: "a game" }];
const YES = { check: { ok: true, saw: "3 of 3 walk" }, worse: [] }, NO = { check: { ok: false, saw: "0 of 3 walk" }, worse: [] }, BAD = { check: { error: "it threw x" }, worse: [] };

async function cook(t, answers, trials, { plan = {}, start = PIECE, now } = {}) {
  t.mock.method(console, "warn", () => {});
  const world = createWorld({ history: eventsOf(start) }), orders = [], drafts = [];
  const k = createKitchen({ world, now, tryOut: async (draft) => { drafts.push(draft); return trials[drafts.length - 1]; } });
  k.submit("fix it", "ann", {
    triage: async () => planText({ target: "game", kind: "bug", ...plan }),
    async *write(order) { orders.push(order); const a = answers[orders.length - 1]; if (a instanceof Error) throw a; yield a; },
  });
  await until(() => ["live", "failed"].includes(k.jobs[0].stage));
  return { world, orders, drafts, job: k.jobs[0], piece: world.pieces["home/game"] };
}

test("a change that holds goes live at once, and its check goes nowhere", async (t) => {
  const { orders, drafts, job, piece, world } = await cook(t, [`{}\n<b>new</b>${CHECK}`], [YES]);
  assert.deepEqual([orders.length, job.tried, piece.html], [1, { result: "passed", saw: "3 of 3 walk" }, "<b>new</b>"]);
  assert.deepEqual([drafts[0].html, drafts[0].was, /SECRETCHECK/.test(drafts[0].check)], ["<b>new</b>", "<b>old</b>", true]);
  assert.equal(/SECRETCHECK|3 of 3/.test(JSON.stringify(world.events)), false);
});

test("a change is tried under the theme of its page", async (t) => {
  const THEME = { name: "@theme", box: [0, 0, 100, 100], html: "<style>b{color:red}</style>", author: "bob", prompt: "red" };
  assert.equal((await cook(t, [`{}\n<b>new</b>${CHECK}`], [YES], { start: [...PIECE, THEME] })).drafts[0].theme, THEME.html);
  assert.equal("theme" in (await cook(t, [`{}\n<b>new</b>${CHECK}`], [YES])).drafts[0], false);
});

test("what did not hold goes back once with what was seen, and then it lands whatever comes out", async (t) => {
  const again = await cook(t, [`{}\n<b>a</b>${CHECK}`, `{}\n<b>b</b>${CHECK}`], [NO, YES]);
  const { fix, plan } = again.orders[1];
  assert.match(fix.error, /0 of 3 walk[^]*SECRETCHECK/);
  assert.equal(plan.think, true);
  assert.deepEqual([again.job.tried.result, again.piece.html], ["passed", "<b>b</b>"]);

  const never = await cook(t, [`{}\n<b>a</b>`, `{"notes":{"keep":"k"}}\n<b>b</b>`], [NO, { check: null, worse: ["the list enemies is empty now"] }]);
  assert.deepEqual([never.orders.length, never.job.stage, never.job.tried, never.piece.html], [2, "live", { result: "failed", saw: "the list enemies is empty now" }, "<b>b</b>"]);
  assert.deepEqual([never.piece.notes.keep, /enemies is empty/.test(never.piece.notes.open)], ["k", true]);
});

test("broken code and failed trials share one count, and a usable first answer is not lost to a bad second one", async (t) => {
  const code = await cook(t, ["{}\n<script>let a; let a;</script>", `{}\n<b>b</b>`], [NO]);
  assert.deepEqual([code.orders.length, code.job.tried.result, code.piece.html], [2, "failed", "<b>b</b>"]);
  for (const second of ["{}\n<script>let a; let a;</script>", Object.assign(new Error("x"), { kind: "rate" })]) {
    const kept = await cook(t, ["{}\n<b>a</b>", second], [NO]);
    assert.deepEqual([kept.job.stage, kept.job.tried.result, kept.piece.html], ["live", "failed", "<b>a</b>"]);
  }
});

test("a bad check does not touch a good change: a new check alone keeps the code byte for byte", async (t) => {
  const fixed = await cook(t, [`{}\n<b>a</b>${CHECK}`, `{}\n${CHECK}`], [BAD, YES]);
  assert.match(fixed.orders[1].fix.error, /it threw x/);
  assert.deepEqual([fixed.job.tried.result, fixed.piece.html, fixed.drafts[1].html], ["passed", "<b>a</b>", "<b>a</b>"]);
  const still = await cook(t, [`{}\n<b>a</b>${CHECK}`, `{}\n${CHECK}`], [BAD, BAD]);
  assert.deepEqual([still.job.tried, still.piece.html, still.piece.notes.open], [{ result: "unclear", saw: "" }, "<b>a</b>", ""]);
});

test("simple changes and a gone author are not held up", async (t) => {
  const look = await cook(t, ["{}\n<b>red</b>"], [], { plan: { kind: "look" } });
  assert.deepEqual([look.drafts.length, look.job.tried], [0, null]);
  const alone = await cook(t, [`{}\n<b>a</b>${CHECK}`], [null]);
  assert.deepEqual([alone.orders.length, alone.job.stage, alone.job.tried.result], [1, "live", "none"]);
});

test("all answers together have one time limit", async (t) => {
  let ms = 0;
  const limits = [], real = AbortSignal.timeout;
  t.mock.method(AbortSignal, "timeout", (n) => { limits.push(n); ms += 200_000; return real.call(AbortSignal, 60_000); });
  await cook(t, ["{}\n<b>a</b>", "{}\n<b>b</b>"], [NO, YES], { now: () => ms });
  assert.deepEqual(limits, [LIMITS_MS.plan, LIMITS_MS.think, LIMITS_MS.all - 200_000]);
});

test("a check behind edits is taken off, and one put into the code by an edit as well", async (t) => {
  const edit = (to) => `{}\n<<<<<<< SEARCH\n<b>old</b>\n=======\n${to}\n>>>>>>> REPLACE`;
  for (const answer of [`${edit("<b>new</b>")}\n${CHECK}`, edit(`<b>new</b>${CHECK}`)]) {
    const { piece, drafts } = await cook(t, [answer], [YES]);
    assert.deepEqual([piece.html, /SECRETCHECK/.test(drafts[0].check)], ["<b>new</b>", true]);
  }
});

test("only the author gets the draft and may answer, and without an answer it goes on", async () => {
  const trials = createTrials({ isHere: (who) => who === "ann", limitMs: 40 });
  const draft = { html: "h", check: "c", was: null, box: [0, 0, 1, 1] };
  assert.equal(await trials.ask({ jobId: "1", author: "bob", ...draft }), null, "nobody is there");
  const answer = trials.ask({ jobId: "2", author: "ann", ...draft });
  assert.deepEqual([trials.draftFor("eve", "2"), trials.answer("eve", "2", NO), trials.draftFor("ann", "2")], [null, false, draft]);
  assert.equal(trials.answer("ann", "2", YES), true);
  assert.deepEqual([await answer, trials.answer("ann", "2", NO)], [YES, false]);
  assert.equal(await trials.ask({ jobId: "3", author: "ann", ...draft }), null, "nothing came in time");
  assert.deepEqual([readTrial("x"), readTrial({}), readTrial({ worse: [1, "a".repeat(999)], check: { ok: "yes", saw: "x" } }).worse[0].length], [null, null, 400]);
});

test("others see that something is tried, but neither the check nor what was seen", async () => {
  const events = eventsOf(PIECE), world = createWorld({ history: events }), asked = Promise.withResolvers();
  const k = createKitchen({ world, tryOut: () => asked.promise });
  const live = createLive({ world, kitchen: k, data: createShared({}), history: createHistory(events), visit: () => () => {}, reactions: createReactions({ knows: () => true }) });
  const viewer = () => { const got = []; return { got, write: (d) => { got.push(String(d)); return true; }, on() {}, once() {} }; };
  const me = viewer(), other = viewer();
  live.join(me, "ann", "home"); live.join(other, "eve", "home");
  k.submit("fix", "ann", { triage: async () => planText({ target: "game", kind: "bug" }), async *write() { yield `{}\n<b>a</b>${CHECK.slice(0, 30)}`; live.tick(); yield CHECK.slice(30); live.tick(); live.tick(); live.tick(); live.tick(); } });
  await until(() => k.jobs[0].stage === "trying");
  live.tick();
  assert.deepEqual([live.isHere("ann"), live.isHere("bob")], [true, false]);
  asked.resolve(YES);
  await until(() => k.jobs[0].stage === "live");
  for (let i = 0; i < 5; i++) live.tick();
  assert.match(other.got.join(), /"trying"/);
  assert.equal(/SECRETCHECK|type=\\"check|3 of 3|"tried"|"draft"/.test(other.got.join()), false);
  assert.match(me.got.join(), /3 of 3 walk/);
  assert.equal(/SECRETCHECK/.test(me.got.join()), false);
});

test("a backdrop behind a piece that covers everything is not done, and the plan is told what each piece draws", async (t) => {
  const wall = { name: "wall", box: [0, 0, 100, 100], html: "<style>:host{background:#123}</style>", author: "z", prompt: "w" };
  const { job } = await cook(t, ["{}\n<style>:host{background:purple}</style>"], [], { start: [wall], plan: { target: "background", kind: "look" } });
  assert.deepEqual([job.tried.result, /wall covers/.test(job.tried.saw)], ["failed", true]);
  const { pieces } = createWorld({ history: eventsOf([...OTHERS, ...MARIO, wall]) });
  const [, { content }] = triageMessages({ prompt: "x", page: "home", pieces, past: [] });
  assert.match(content, /mario \[0,0,100,100\], draws a whole scene of its own with its own backdrop or sky/);
  assert.match(content, /wall \[0,0,100,100\], covers the whole screen/);
  assert.equal(/title \[[^\]]*\], covers/.test(content), false);
});

test("the longest thing that can go back stays under the budget", () => {
  const { pieces } = createWorld({ history: eventsOf(PIECE) });
  const plan = { page: "home", target: "game", box: [0, 0, 1, 1], kind: "bug", think: true, need: [], request: "r" };
  const order = { prompt: "p", plan, pieces, past: { piece: [], visitor: [] }, faults: [] }, first = sizeOf(writeMessages(order));
  for (const kind of ["code", "failed", "check", "merged"]) assert.ok(sizeOf(writeMessages({ ...order, fix: { kind, error: "错".repeat(9000), answer: "字".repeat(40_000), live: pieces["home/game"] } })) - first <= MEND_BUDGET - 32_000, kind);
  assert.match(writeMessages(order)[1].content, /End your answer with a check/);
  assert.equal(ME, "visitor");
});
