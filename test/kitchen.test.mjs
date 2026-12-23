import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { createWorld, shownPiece } from "../server/world.mjs";
import { createKitchen, FAILURES, MAX_QUEUE } from "../server/kitchen.mjs";
import { REFUSALS } from "../server/pages.mjs";
import { planText } from "./fake-model.mjs";

const until = async (ok) => { for (let i = 0; i < 200 && !ok(); i++) await sleep(5); assert.ok(ok(), "timed out"); };
const settled = (k) => until(() => k.jobs.every((j) => ["live", "failed", "duel"].includes(j.stage)));
const HEAD = "{}\n", USAGE = { inputTokens: 10, cachedTokens: 0, outputTokens: 5, usd: 0.001 };
// A cook whose first call answers with `plan`, or with what plan(order) says, and whose second one is `write`.
const cookWith = (plan, write = async function* () { yield `${HEAD}x`; }) => ({
  triage: async (order) => planText(typeof plan === "function" ? plan(order) : { target: plan }),
  write,
});

test("a crowd never uses more than the burners, and a full line says no", async () => {
  let now = 0, peak = 0;
  const gate = Promise.withResolvers();
  const cook = cookWith("cat", async function* () { peak = Math.max(peak, ++now); await gate.promise; yield `${HEAD}x`; now--; });
  const k = createKitchen({ world: createWorld(), burners: 3 });
  const ids = Array.from({ length: MAX_QUEUE + 4 }, (_, i) => k.submit("p", `a${i}`, cook));
  assert.equal(ids.filter((id) => id === null).length, 1);
  gate.resolve();
  await settled(k);
  assert.equal(peak, 3);
});

test("one person's pile does not block a newcomer", async () => {
  const order = [];
  const gate = Promise.withResolvers();
  const cook = cookWith("cat", async function* ({ prompt }) { order.push(prompt); await gate.promise; yield `${HEAD}${prompt}`; });
  const k = createKitchen({ world: createWorld(), burners: 2 });
  ["a1", "a2", "a3", "a4"].forEach((p) => k.submit(p, "ann", cook));
  k.submit("b1", "bob", cook);
  gate.resolve();
  await until(() => order.length === 5);
  assert.equal(order.indexOf("b1") < order.indexOf("a4"), true);
});

test("a change made meanwhile by someone else neither holds a prompt back nor cooks it again, and stays where the prompt left things alone", async () => {
  const world = createWorld();
  const gate = Promise.withResolvers();
  let runs = 0;
  const k = createKitchen({ world }), land = (jobId, html) => world.land({ action: "put", page: "home", target: "title", box: [0, 0, 1, 1], author: "z", prompt: "", jobId, html });
  land("0", "one\ntwo\nthree");
  k.submit("p", "ann", cookWith("title", async function* () { runs++; await gate.promise; yield `${HEAD}mine\ntwo\nthree`; }));
  land("1", "theirs\ntwo\ntheirs");
  gate.resolve();
  await until(() => k.jobs[0].stage === "live");
  assert.deepEqual([runs, world.pieces["home/title"].html, world.events.length], [1, "mine\ntwo\ntheirs", 3]);
});

test("a failure in either call is broadcast as a known code, never as the error's own words", async () => {
  const fail = (message, kind) => () => { throw Object.assign(new Error(message), { kind }); };
  const both = { "model-key": fail("sk-123 is wrong", "key"), "model-rate": fail("x", "rate"), "model-unreachable": fail("x", "unreachable"), broken: fail("x", "constructor"), declined: () => "sorry, I cannot do that\n" };
  const plans = { ...both, "bad-answer": () => planText({ target: "../x" }) };
  const writes = { ...both, "bad-answer": () => HEAD, code: () => `${HEAD}<script>let a; let a;</script>` };
  assert.deepEqual(FAILURES.filter((code) => !["timeout", "away", "model-balance", "same"].includes(code) && !REFUSALS.includes(code)).sort(), Object.keys(writes).sort());
  const k = createKitchen({ world: createWorld() });
  for (const code of Object.keys(plans)) k.submit(code, "ann", { triage: async () => plans[code](), write: () => assert.fail("not after a failed plan") });
  for (const code of Object.keys(writes)) k.submit(code, "bob", cookWith("cat", async function* () { yield writes[code](); }));
  await settled(k);
  for (const j of k.jobs) assert.equal(j.why, j.prompt, j.author);
  assert.equal(k.jobs.length, 13);
});

test("a cook that breaks frees its burner", async () => {
  const cook = cookWith("cat", async function* ({ prompt }) { if (prompt === "bad") throw new Error("boom"); yield `${HEAD}x`; });
  const world = createWorld();
  const k = createKitchen({ world, burners: 1 });
  k.submit("bad", "ann", cook); k.submit("good", "bob", cook);
  await until(() => world.pieces["home/cat"]);
  assert.equal(k.jobs.find((j) => j.prompt === "bad").why, "broken");
  assert.equal(JSON.stringify(k.jobs).includes("boom"), false);
});

test("a job's cook, which holds its player's key, is kept until the job is final and not a moment longer", async () => {
  setFlagsFromString("--expose_gc");
  const gc = runInNewContext("gc");
  let now = 0;
  const world = createWorld({ now: () => now });
  const k = createKitchen({ world, now: () => now });
  const kept = new Map();
  const submit = (prompt, author, plan, answer) => {
    const cook = cookWith(plan, async function* () { yield answer(); });
    kept.set(prompt, new WeakRef(cook));
    k.submit(prompt, author, cook);
  };
  submit("fine", "ann", "cat", () => `${HEAD}1`);
  submit("bad", "ann", "cat", () => { throw new Error("boom"); });
  await settled(k);
  submit("wipe", "bob", () => ({ action: "wipe" }));
  await until(() => k.jobs.some((j) => j.stage === "duel"));
  const alive = async () => { await sleep(5); gc(); return [...kept].filter(([, ref]) => ref.deref()).map(([name]) => name); };
  assert.deepEqual(await alive(), ["wipe"]);
  assert.equal(k.jobs.some((j) => Object.values(j).some((v) => typeof v === "function")), false);
  now += 60_000;
  k.tick();
  assert.deepEqual(await alive(), []);
});

test("a prompt lands on the page the player is on, or on the one the plan names, whose pieces the second call is shown", async () => {
  const world = createWorld(), seen = [];
  const cook = cookWith(({ prompt, page }) => { seen.push([prompt, page]); return { target: prompt, ...(prompt === "here" ? {} : { page: "shop" }) }; },
    async function* ({ plan, pieces }) { yield `${HEAD}${plan.page}: ${Object.keys(pieces).join() || "none"}`; });
  const k = createKitchen({ world });
  for (const [prompt, id] of [["here", "level-2/here"], ["first", "shop/first"], ["second", "shop/second"]]) {
    k.submit(prompt, "ann", cook, "level-2");
    await until(() => world.pieces[id]);
  }
  assert.deepEqual(seen, [["here", "level-2"], ["first", "level-2"], ["second", "level-2"]]);
  assert.equal(world.pieces["shop/second"].html, "shop: level-2/here,shop/first");
  assert.equal(k.jobs.at(-1).page, "shop");
});

const SERVED = (code) => `${HEAD}<b>quiz</b><script type="server">${code}</script>`;
const EDIT = (search, replace) => `${HEAD}<<<<<<< SEARCH\n${search}\n=======\n${replace}\n>>>>>>> REPLACE\n`;

test("an answer that cannot be used goes back to the same cook once, with the error and what it wrote, and then it thinks", async () => {
  const cases = [
    { name: "server code", answers: [SERVED("bad"), SERVED("good")], live: "good", error: /server code failed: no luck/ },
    { name: "browser script", answers: [`${HEAD}<script>let a; let a;</script>`, SERVED("good")], live: "good", error: /does not compile.*'a'/ },
    { name: "an edit of nothing", answers: [EDIT("a", "b"), SERVED("good")], live: "good", error: /no code yet/ },
    { name: "complete code and an edit", answers: [`${HEAD}<b>quiz</b>\n${EDIT("a", "b").slice(HEAD.length)}`, SERVED("good")], live: "good", error: /no code yet.*without marker lines/ },
    { name: "still wrong", answers: [SERVED("bad"), SERVED("bad"), SERVED("good")], why: "code", error: /no luck/ },
    { name: "fine at once", answers: [SERVED("good")], live: "good" },
  ];
  for (const { name, answers, live, why, error } of cases) {
    const world = createWorld(), orders = [], tried = [], seen = [];
    const cook = cookWith("quiz", async function* (order) { orders.push(order); await sleep(1); yield answers[orders.length - 1]; await sleep(1); });
    const k = createKitchen({ world, dryRun: async (id, code) => { tried.push(id); seen.push(k.jobs[0]); return code === "bad" ? { ok: false, reason: "error", error: "no luck" } : { ok: true }; } });
    k.submit("a quiz", "ann", cook);
    await settled(k);
    assert.equal(world.pieces["home/quiz"]?.code, live, name);
    assert.equal(k.jobs[0].why, why, name);
    assert.equal(orders.length, Math.min(2, answers.length), `${name}: one rewrite, no more`);
    assert.ok(tried.every((id) => id === "home/quiz"));
    assert.equal([...k.jobs, ...seen].some((j) => j.html.includes("server")), false);
    if (!error) continue;
    assert.deepEqual(orders.map((o) => [Boolean(o.fix), o.plan.think]), [[false, false], [true, true]], name);
    assert.match(orders[1].fix.error, error);
    assert.equal(orders[1].fix.answer, answers[0]);
    assert.equal(k.jobs[0].redo, true, "players see that it is cooked again");
  }
});

test("a sandbox that is down is not the model's fault", async () => {
  let runs = 0;
  const k = createKitchen({ world: createWorld(), dryRun: async () => ({ ok: false, reason: "down", error: "x" }) });
  k.submit("p", "ann", cookWith("quiz", async function* () { runs++; yield SERVED("x"); }));
  await settled(k);
  assert.deepEqual([k.jobs[0].why, runs], ["broken", 1]);
});

// Runs prompts one after the other as ann and returns what the second call was asked each time.
function setup({ faultsOf } = {}) {
  const world = createWorld(), k = createKitchen({ world, faultsOf }), orders = [], plans = [], stages = [];
  const cookFor = (fields, text = `${HEAD}<b>v${orders.length + 1}</b>`) => ({
    async triage(order) { plans.push(order); order.onUsage(USAGE); return planText({ target: "cat", kind: "look", ...fields }); },
    async* write(order) { orders.push(order); stages.push(k.jobs.at(-1).stage); order.onUsage(USAGE); yield text; },
  });
  async function ask(prompt, fields, text) {
    const id = k.submit(prompt, "ann", cookFor(fields, text));
    await settled(k);
    return id;
  }
  return { world, k, orders, plans, stages, cookFor, ask };
}

test("one wish after the other about the same piece does not think; a complaint does, however the last answer was made", async () => {
  const { ask, orders, stages } = setup();
  for (const prompt of ["redder", "bigger", "bigger still"]) await ask(prompt);
  await ask("still not red", { complaint: true });
  await ask("still not red!", { complaint: true });
  await ask("bluer");
  assert.deepEqual(orders.map((o) => o.plan.think), [false, false, false, true, true, false]);
  assert.deepEqual(stages, ["writing", "writing", "writing", "thinking", "thinking", "writing"]);
});

test("code that threw in a browser is thought about, and only while that script is live", async () => {
  const faulty = new Map(), { ask, orders, world } = setup({ faultsOf: (id) => faulty.get(id) ?? [] });
  const version = (color, script) => `${HEAD}<b style="color:${color}">x</b><script>${script}</script>`;
  faulty.set(await ask("a cat", {}, version("black", "x()")), ["x is not defined"]);
  await ask("redder", {}, version("red", "x()"));
  await ask("make it work", {}, version("red", "let x = 1"));
  await ask("bluer");
  assert.deepEqual(orders.map((o) => [o.faults, o.plan.think]), [[[], false], [["x is not defined"], true], [["x is not defined"], true], [[], false]]);
  assert.equal(world.pieces["home/cat"].html, "<b>v4</b>");
});

test("'it did not help' asks the same thing about the same piece without a plan, thinking, with what was changed before", async () => {
  const { k, world, ask, orders, plans, cookFor } = setup();
  await ask("a cat");
  const id = await ask("make it jump", {}, EDIT("<b>v1</b>", "<b>jumps</b>"));
  world.land({ action: "put", page: "home", target: "dog", box: [0, 0, 9, 9], html: "x", author: "bob", prompt: "", jobId: "b" });
  assert.deepEqual([k.retry("bob", id, cookFor()), k.retry("ann", "nope", cookFor()), k.retry("ann", undefined, cookFor())], ["gone", "gone", "gone"]);
  const second = k.retry("ann", id, cookFor());
  await settled(k);
  assert.equal(plans.length, 2, "no plan for this one");
  const { prompt, plan, before, pieces } = orders.at(-1);
  assert.deepEqual([prompt, plan.target, plan.kind, plan.think, pieces["home/cat"].html], ["make it jump", "cat", "bug", true, "<b>jumps</b>"]);
  assert.match(before, /<b>jumps<\/b>/);
  assert.equal(world.pieces["home/cat"].jobId, second);
  world.land({ action: "remove", page: "home", target: "cat", author: "bob", prompt: "", jobId: "c" });
  assert.equal(k.retry("ann", second, cookFor()), "gone", "there is nothing left to improve");
});

test("every call is on its player's bill, a failed prompt's too", async () => {
  const { k, ask } = setup();
  await ask("a cat");
  await ask("worse", {}, `${HEAD}<script>let a; let a;</script>`);
  const bills = k.jobs.map((j) => [j.stage, j.bill.calls.map((c) => c.step).join(), Number(j.bill.usd.toFixed(4))]);
  assert.deepEqual(bills, [["live", "plan,write", 0.002], ["failed", "plan,write,mend", 0.003]]);
  assert.deepEqual(k.jobs.map((j) => j.again), [true, false], "only what went live can be asked for again");
});

test("the plan and the writer are told what failed before", async () => {
  const { ask, orders, plans } = setup();
  await ask("a cat");
  await ask("jump", {}, `${HEAD}<script>let a; let a;</script>`);
  await ask("jump, I said", { complaint: true });
  assert.deepEqual(plans.at(-1).past.map((p) => [p.prompt, p.result]), [["a cat", "live"], ["jump", "failed: code"]]);
  assert.deepEqual(orders.at(-1).past.piece.map((p) => p.prompt), ["a cat", "jump"]);
});

test("the notes of an answer stay with its version: an old version that is brought back has its own again", async () => {
  const { world, ask } = setup();
  const noted = (is) => `{"notes":{"is":"${is}","keep":"keep ${is}"}}\n<b>${is}</b>`;
  await ask("a cat", {}, noted("one"));
  await ask("a dog", {}, noted("two"));
  const notes = () => world.pieces["home/cat"].notes;
  assert.deepEqual(notes(), { is: "two", keep: "keep two", open: "" });
  assert.equal(world.restore("ann", 1), "ok");
  assert.deepEqual(notes(), { is: "one", keep: "keep one", open: "" });
  assert.equal(world.restore("ann", 2), "ok");
  world.quarantine(world.pieces["home/cat"].jobId);
  assert.equal(notes().is, "one", "taking down code that hangs does the same");
  assert.equal("notes" in shownPiece(world.pieces["home/cat"]), false, "browsers never get them");
});
