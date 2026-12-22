// Changes that were made to one piece at the same time: what lands, what is covered, who is told, and what the keeper finds.
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { MEND_BUDGET, sizeOf, writeMessages } from "../server/context.mjs";
import { createDesk } from "../server/desk.mjs";
import { createHistory } from "../server/history.mjs";
import { createKitchen } from "../server/kitchen.mjs";
import { mixOf } from "../server/mix.mjs";
import { MAX_HTML } from "../server/patch.mjs";
import { createWorld } from "../server/world.mjs";
import { planText } from "./fake-model.mjs";

const until = async (ok) => { for (let i = 0; i < 400 && !ok(); i++) await sleep(5); assert.ok(ok(), "timed out"); };
const edit = (...pairs) => `{}\n${pairs.map(([from, to]) => `<<<<<<< SEARCH\n${from}\n=======\n${to}\n>>>>>>> REPLACE`).join("\n")}`;
const lines = (n) => Array.from({ length: n }, (_, i) => `<i>line ${i}</i>`).join("\n");

// ann made "it"; everyone after that is cooked, and answers when told to.
function setup({ html = lines(10), code = "", plan = {}, ...options } = {}) {
  let ms = 0;
  const history = createHistory(), world = createWorld({ now: () => ++ms, onEvent: history.add });
  const land = (jobId, author, text, more) => world.land({ action: "put", page: "home", target: "it", box: [0, 0, 50, 50], html: text, code: "", notes: {}, author, prompt: `prompt ${jobId}`, jobId, ...more });
  land("first", "ann", html, { code });
  const k = createKitchen({ world, burners: 20, dryRun: async () => ({ ok: true }), ...options }), orders = [];
  // `answers` are given one by one, each once its gate is open.
  function ask(author, ...answers) {
    const gates = answers.map(() => Promise.withResolvers());
    let n = 0;
    const id = k.submit(`${author} asks`, author, {
      triage: async () => planText({ target: "it", kind: "look", ...plan }),
      async *write(order) { orders.push(order); const i = n++; yield "{}"[0]; await gates[i].promise; yield answers[i].slice(1); },
    });
    const job = () => k.jobs.find((j) => j.id === id);
    return { id, job, begun: (i = 0) => until(() => n > i), go: (i = 0) => gates[i].resolve(), done: () => until(() => ["live", "failed", "gone"].includes(job().stage)) };
  }
  return { world, history, k, ask, land, orders, it: () => world.pieces["home/it"], last: () => world.events.at(-1) };
}

test("ten changes at once to ten places of one version are all there in the end", async () => {
  const s = setup(), all = Array.from({ length: 10 }, (_, i) => s.ask(`p${i}`, edit([`<i>line ${i}</i>`, `<b>changed ${i}</b>`])));
  await Promise.all(all.map((one) => one.begun()));
  all.forEach((one) => one.go());
  await Promise.all(all.map((one) => one.done()));
  assert.equal(s.it().html, Array.from({ length: 10 }, (_, i) => `<b>changed ${i}</b>`).join("\n"));
  assert.equal(s.orders.length, 10, "nobody is cooked again");
  const { base, mixed } = s.last();
  assert.deepEqual([base, mixed.with.length, mixed.over], [1, 9, []]);
  assert.deepEqual(all.flatMap((_, i) => s.history.takenFrom(`p${i}`, 1)), [], "none of the ten has lost anything");
});

test("where two changes meet the later one wins, there alone, and the other one is told in how many places", async () => {
  const s = setup(), bob = s.ask("bob", edit(["line 1<", "bob 1<"], ["line 5<", "bob 5<"], ["line 8<", "bob 8<"])), cid = s.ask("cid", edit(["line 1<", "cid 1<"], ["line 3<", "cid 3<"], ["line 8<", "cid 8<"]));
  await Promise.all([bob.begun(), cid.begun()]);
  bob.go(); await bob.done();
  assert.deepEqual([s.last().base, "mixed" in s.last()], [1, false], "the version it began with was live");
  cid.go(); await cid.done();
  assert.equal(s.it().html, lines(10).replace("line 1", "cid 1").replace("line 3", "cid 3").replace("line 5", "bob 5").replace("line 8", "cid 8"));
  assert.deepEqual(s.last().mixed, { with: [bob.id], over: [bob.id, bob.id] });
  assert.deepEqual(s.history.takenFrom("bob", 2), [{ rev: 2, t: "put", page: "home", name: "it", prompt: "cid asks", places: 2 }]);
  assert.deepEqual(s.history.takenFrom("cid", 0), []);
  assert.equal(s.world.restore("bob", 2), "ok", "one click brings the whole version back");
  assert.ok(s.it().html.includes("bob 1") && !s.it().html.includes("cid"));
});

test("each place counts for whoever wrote it, not for whoever came last", async () => {
  const s = setup(), bob = s.ask("bob", edit(["line 1<", "bob 1<"])), cid = s.ask("cid", edit(["line 5<", "cid 5<"])), dan = s.ask("dan", edit(["line 1<", "dan 1<"]));
  await Promise.all([bob.begun(), cid.begun(), dan.begun()]);
  for (const one of [bob, cid, dan]) { one.go(); await one.done(); }
  assert.deepEqual(s.last().mixed, { with: [bob.id, cid.id], over: [bob.id] });
  assert.deepEqual([s.history.takenFrom("bob", 3).length, s.history.takenFrom("cid", 3).length], [1, 0]);
});

test("whoever covers a change of their own is told as well", async () => {
  const s = setup(), [one, two] = ["one", "two"].map((what) => s.ask("bob", edit(["line 1<", `${what}<`])));
  await Promise.all([one.begun(), two.begun()]);
  one.go(); await one.done();
  two.go(); await two.done();
  assert.deepEqual(s.history.takenFrom("bob", 2).map((x) => [x.rev, x.places]), [[2, 1]]);
  s.world.restore("bob", 2);
  assert.deepEqual(s.history.takenFrom("bob", 2), [], "it is back");
});

const twice = (name, more = "") => `<script>\nlet a = 1;\n${name}\n</script>${more}`;
test("changes that do not run together go back to the model with the newest code, and its edits apply to that", async () => {
  const s = setup({ html: twice("// here\nlet z = 1;\n// there") });
  const bob = s.ask("bob", edit(["// here", "let b = 'bob';"])), cid = s.ask("cid", edit(["// there", "let b = 'cid';"]), edit(["let b = 'bob';", "let b = 'bob and cid';"]));
  await Promise.all([bob.begun(), cid.begun()]);
  bob.go(); await bob.done();
  cid.go(); await cid.begun(1);
  const { fix, plan } = s.orders.at(-1);
  assert.deepEqual([fix.kind, plan.think, /'b'/.test(fix.error), fix.live.html.includes("'bob'")], ["merged", true, true, true]);
  const text = writeMessages(s.orders.at(-1)).at(-1).content;
  assert.ok(text.includes("let b = 'bob';") && /'b' has already been declared/.test(text));
  cid.go(1); await cid.done();
  assert.ok(s.it().html.includes("let b = 'bob and cid';\nlet z = 1;\n// there"));
  assert.deepEqual([s.last().base, "mixed" in s.last()], [2, false], "it began with the version it was shown last");
  assert.equal(s.orders.length, 3);
});

test("when the answers are used up the later change takes the whole piece, and the other one takes it back with one click", async () => {
  const s = setup({ html: twice("// here\nlet z = 1;\n// there") });
  const bob = s.ask("bob", edit(["// here", "let b = 'bob';"])), cid = s.ask("cid", edit(["// there", "let b = 'cid';"]), "{}\n<script>let a; let a;</script>");
  await Promise.all([bob.begun(), cid.begun()]);
  bob.go(); await bob.done();
  cid.go(); cid.go(1); await cid.done();
  assert.equal(s.it().html, twice("// here\nlet z = 1;\nlet b = 'cid';"));
  assert.deepEqual([cid.job().stage, s.orders.length, s.last().base, "mixed" in s.last()], ["live", 3, 1, false]);
  assert.deepEqual(s.history.takenFrom("bob", 2), [{ rev: 2, t: "put", page: "home", name: "it", prompt: "cid asks" }], "all of it is gone, not some places");
  assert.equal(s.world.restore("bob", 2), "ok");
});

test("losing a whole version of one's own is told too, and so is a piece that two made at once", async () => {
  const s = setup();
  s.world.land({ action: "remove", page: "home", target: "it", author: "ann", prompt: "", jobId: "r" });
  const [one, two] = ["one", "two"].map((what) => s.ask("bob", `{}\n<b>${what}</b>`));
  await Promise.all([one.begun(), two.begun()]);
  one.go(); await one.done();
  two.go(); await two.done();
  assert.deepEqual([s.it().html, s.last().base], ["<b>two</b>", null]);
  assert.deepEqual(s.history.takenFrom("bob", 3).map((x) => [x.rev, x.places]), [[3, undefined]]);
});

test("a trial plays the mixture against what is live, and plays again if that has changed meanwhile", async () => {
  const drafts = [], gates = [Promise.withResolvers(), Promise.withResolvers()];
  const s = setup({ plan: { kind: "feature", hard: true }, tryOut: (draft) => { drafts.push(draft); return gates[drafts.length - 1].promise; } });
  const cid = s.ask("cid", edit(["line 1<", "cid 1<"]));
  await cid.begun();
  s.land("b", "bob", lines(10).replace("line 5", "bob 5"));
  cid.go();
  await until(() => drafts.length === 1);
  assert.deepEqual([drafts[0].was, drafts[0].html], [lines(10).replace("line 5", "bob 5"), lines(10).replace("line 1", "cid 1").replace("line 5", "bob 5")]);
  const first = cid.job().draft;
  s.land("d", "dan", lines(10).replace("line 5", "bob 5").replace("line 7", "dan 7"));
  gates[0].resolve({ check: { ok: true, saw: "fine" }, worse: [] });
  await until(() => drafts.length === 2);
  assert.ok(drafts[1].was.includes("dan 7") && drafts[1].html.includes("dan 7") && drafts[1].html.includes("cid 1"));
  assert.notEqual(cid.job().draft, first, "or its author's browser would not play it");
  gates[1].resolve({ check: { ok: true, saw: "fine still" }, worse: [] });
  await cid.done();
  assert.deepEqual([s.it().html, cid.job().tried], [drafts[1].html, { result: "passed", saw: "fine still" }]);
});

test("a piece that never rests is played twice at most, and then nobody claims that the mixture was tried", async () => {
  let n = 0;
  const s = setup({ plan: { kind: "feature", hard: true }, tryOut: async () => { n++; s.land(`b${n}`, "bob", lines(10).replace("line 5", `bob ${n}`)); return { check: { ok: true, saw: "fine" }, worse: [] }; } });
  const cid = s.ask("cid", edit(["line 1<", "cid 1<"]));
  cid.go(); await cid.done();
  assert.deepEqual([n, cid.job().tried.result, s.it().html], [2, "none", lines(10).replace("line 1", "cid 1").replace("line 5", "bob 2")]);
});

test("a prompt stops when the version it is mixed with is taken down, and when the one that was live meanwhile is", async () => {
  const trial = Promise.withResolvers(), s = setup({ plan: { kind: "feature", hard: true }, tryOut: () => trial.promise });
  const cid = s.ask("cid", edit(["line 1<", "cid 1<"])), dan = s.ask("dan", edit(["line 2<", "dan 2<"]));
  await Promise.all([cid.begun(), dan.begun()]);
  s.land("b", "bob", lines(10).replace("line 5", "BAD"));
  cid.go();
  await until(() => cid.job().stage === "trying");
  s.k.takedown("b", { page: "home", author: "bob" });
  assert.deepEqual([cid.job().stage, cid.job().html, dan.job().stage], ["gone", "", "gone"]);
  trial.resolve(null); dan.go();
  await sleep(30);
  assert.equal(s.it(), undefined);
});

test("what came into a mixture through another one stops it too", async () => {
  const trial = Promise.withResolvers(), s = setup({ plan: { kind: "feature", hard: true }, tryOut: ({ html }) => (html.includes("dan") ? trial.promise : null) });
  const cid = s.ask("cid", edit(["line 1<", "cid 1<"])), dan = s.ask("dan", edit(["line 2<", "dan 2<"]));
  await Promise.all([cid.begun(), dan.begun()]);
  s.land("b", "bob", lines(10).replace("line 5", "BAD"), { base: 1 });
  cid.go(); await cid.done();
  dan.go(); await until(() => dan.job().stage === "trying");
  s.k.takedown("b", { page: "home", author: "bob" });
  assert.equal(dan.job().stage, "gone");
  assert.equal(s.it().jobId, cid.id, "what is live already is the keeper's to judge");
});

test("the keeper finds the later versions that may still hold a thing, however it got there", async () => {
  const s = setup(), cid = s.ask("cid", edit(["line 1<", "cid 1<"]));
  await cid.begun();
  s.land("b", "bob", lines(10).replace("line 5", "BAD"), { base: 1 });
  cid.go(); await cid.done();
  const eve = s.ask("eve", edit(["line 9<", "eve 9<"]));
  eve.go(); await eve.done();
  s.land("whole", "zoe", "all new");
  const desk = createDesk({ world: s.world, kitchen: s.k, pack: {}, data: { dataOf: () => [] }, reports: { of: (kind, id) => ({ kind, id, reports: [], ignored: false }) } });
  assert.deepEqual(desk.item("job", "b").versions.map((v) => [v.id, v.holds]), [["whole", false], [eve.id, true], [cid.id, true], ["first", false]]);
});

const base = { box: [0, 0, 10, 10], html: "<b>x</b>\n<i>y</i>", code: "", notes: {} };
const side = (more) => ({ ...base, ...more });
test("server code is mixed too, tried as it will run, and never ends up in the browser's part", async () => {
  const tried = [], s = setup({ html: "<b>x</b>", code: "let a = 1;\nlet b = 2;\nlet c = 3;", dryRun: async (id, code) => { tried.push(code); return { ok: true }; } });
  const cid = s.ask("cid", edit(["let a = 1;", "let a = 10;"]));
  await cid.begun();
  s.land("b", "bob", "<b>x</b>", { code: "let a = 1;\nlet b = 2;\nlet c = 30;" });
  cid.go(); await cid.done();
  assert.deepEqual([s.it().html, s.it().code, tried.at(-1)], ["<b>x</b>", "let a = 10;\nlet b = 2;\nlet c = 30;", "let a = 10;\nlet b = 2;\nlet c = 30;"]);
  const secret = side({ html: "<b>x</b>", code: "\nlet a = 1;\nlet b = 2;\n" });
  const mix = mixOf({ base: secret, live: side({ html: "<b>x</b>", code: "\nlet a = 1;\nlet hidden = 42;\nlet b = 2;\n" }), patch: side({ html: "<b>x</b>\n<script>\nlet a = 1;\nlet b = 2;\n</script>" }) });
  assert.match(mix.error, /server code/);
});

test("a mixture may not be empty or longer than a piece may be, and box and notes are mixed field by field", () => {
  const long = "x".repeat(MAX_HTML / 2 + 100);
  assert.match(mixOf({ base, live: side({ html: `${long}\n${base.html}` }), patch: side({ html: `${base.html}\n${long}` }) }).error, /too long/);
  assert.match(mixOf({ base, live: side({ html: "<i>y</i>" }), patch: side({ html: "<b>x</b>" }) }).error, /nothing left/);
  const { patch } = mixOf({ base, live: side({ box: [5, 0, 10, 10], notes: { keep: "red" } }), patch: side({ box: [0, 0, 30, 10], notes: { keep: "big" }, page: "home", target: "it" }) });
  assert.deepEqual([patch.box, patch.notes.keep, patch.target], [[5, 0, 30, 10], "big\nred", "it"]);
});

test("the newest code goes back whole within the budget", () => {
  const old = side({ page: "home", name: "it", html: "x".repeat(MAX_HTML), prompt: "p", rev: 1 });
  const plan = { page: "home", target: "it", box: [0, 0, 1, 1], kind: "look", think: true, need: [], request: "字".repeat(600) };
  const messages = writeMessages({ prompt: "字".repeat(280), plan, pieces: { "home/it": old }, past: { piece: [], visitor: [] }, faults: [], fix: { kind: "merged", error: "错".repeat(9000), answer: "字".repeat(40_000), live: side({ html: "y".repeat(MAX_HTML) }) } });
  assert.ok(messages.at(-1).content.includes("y".repeat(MAX_HTML)));
  assert.ok(sizeOf(messages) <= MEND_BUDGET, `${sizeOf(messages)}`);
});
