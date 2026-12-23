// How many pages one person may fill, how fast, and what goes when the whole site is full.
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { TABLES } from "../server/language.mjs";
import { createKitchen } from "../server/kitchen.mjs";
import { countOf, MOST_AROUND, MOST_OPENED, MOST_OPENED_AROUND, MOST_OWN, OPENED_MS, REFUSALS } from "../server/pages.mjs";
import { createWorld, MAX_SERVED, MAX_TOTAL } from "../server/world.mjs";
import { planText } from "./fake-model.mjs";

let n = 0;
const put = (author, page, target = "thing", more) => ({ action: "put", page, target, box: [0, 0, 9, 9], html: "x", author, prompt: "p", jobId: `j${++n}`, ...more });
function setup({ here = new Set(), history } = {}) {
  const clock = { t: 1000 }, world = createWorld({ now: () => clock.t, history, isHere: (page) => here.has(page) });
  const why = (author, page, address = null, underWay = []) => world.refusal({ author, address }, page, underWay);
  return { clock, here, world, why, land: (...of) => world.land(put(...of)) };
}
const pagesOf = (world) => [...new Set(Object.values(world.pieces).map((p) => p.page))];

test("a fourth page of one's own is refused; one that somebody else has changed belongs to everyone", () => {
  const { land, why, world } = setup();
  for (let i = 0; i < 9; i++) land("ann", "home", `h${i}`);
  for (let i = 0; i < MOST_OWN; i++) { assert.equal(why("ann", `p${i}`), null); land("ann", `p${i}`); }
  assert.equal(why("ann", "one-more"), "own-pages");
  assert.equal(why("ann", "p0"), null, "a page that is there can always be changed");
  assert.equal(why("ann", "home"), null);
  assert.equal(why("bob", "one-more"), null);
  land("bob", "p0", "hat");
  assert.equal(why("ann", "one-more"), null);
  world.land({ action: "remove", page: "p0", target: "hat", author: "ann", prompt: "", jobId: "r" });
  assert.equal(why("ann", "one-more"), null, "it stays everyone's");
});

test("taking something away is a change too, and a page that is empty is forgotten", () => {
  const { land, why, world } = setup();
  for (let i = 0; i < MOST_OWN; i++) { land("ann", `p${i}`); land("ann", `p${i}`, "hat"); }
  const remove = (author, target) => world.land({ action: "remove", page: "p0", target, author, prompt: "", jobId: `r${++n}` });
  remove("bob", "hat");
  assert.equal(why("ann", "one-more"), null);
  remove("ann", "thing");
  land("ann", "p0");
  assert.equal(why("ann", "one-more"), "own-pages", "it began anew, and only she has changed it since");
  world.land({ action: "remove", page: "p0", target: "thing", author: "ann", prompt: "", jobId: "r" });
  assert.equal(why("ann", "one-more"), null, "an empty page takes up no room");
});

test("people at one address are never taken for one person when they open pages of their own", () => {
  const { land, why, world } = setup();
  for (let i = 0; i < MOST_OWN; i++) land(`browser-${i}`, `p${i}`, "thing", { address: "A1" });
  assert.equal(why("browser-9", "one-more", "A1"), null);
  assert.equal(why("browser-0", "one-more", "A1"), null, "one page is hers");
  land("browser-9", "p0", "hat", { address: "A1" });
  for (let i = 0; i < MOST_OWN; i++) land("ann", `q${i}`, "thing", { address: "A1" });
  assert.equal(why("ann", "one-more", "A1"), "own-pages");
  assert.equal(why("ann", "one-more", "A2"), "own-pages", "she stays who she is wherever she goes");
  land("bob", "q0", "hat", { address: "A1" });
  assert.equal(why("ann", "one-more", "A1"), null, "somebody beside her is somebody else");
  assert.equal(/"A[12]"|address/.test(JSON.stringify([world.events, world.duels, world.pieces])), false, "an address never gets into the log or to anybody");
});

test("a restart forgets the addresses and keeps the browsers", () => {
  const first = setup();
  for (let i = 0; i < MOST_OWN; i++) first.land("ann", `p${i}`, "thing", { address: "A1" });
  for (let i = MOST_OWN; i < MOST_OPENED_AROUND; i++) first.land(`b${i}`, `p${i}`, "thing", { address: "A1" });
  assert.equal(first.why("new", "one-more", "A1"), "network-busy");
  const { why } = setup({ history: JSON.parse(JSON.stringify(first.world.events)) });
  assert.equal(why("ann", "one-more", "A1"), "own-pages");
  assert.equal(why("new", "one-more", "A1"), null);
});

test("where no address is known only the browser counts, and nobody is taken for somebody else", () => {
  const { land, why } = setup();
  for (let i = 0; i < MOST_OPENED_AROUND + 5; i++) land(`a${i}`, `p${i}`);
  assert.equal(why("new", "one-more"), null);
});

test("pages can only be opened so fast, by browser and by address, and changing pages is not counted", () => {
  const { land, why, clock } = setup();
  for (let i = 0; i < MOST_OPENED; i++) { land("ann", `p${i}`, "thing", { address: "A1" }); land("bob", `p${i}`, "hat", { address: "A1" }); }
  for (let i = 0; i < 50; i++) land("ann", "p0", "thing", { address: "A1" });
  assert.equal(why("ann", "more", "A1"), "pages-fast");
  assert.equal(why("ann", "more", "A2"), "pages-fast");
  assert.equal(why("bob", "more", "A1"), null, "he has opened none");
  assert.equal(why("ann", "p3", "A1"), null);
  for (let i = MOST_OPENED; i < MOST_OPENED_AROUND; i++) { assert.equal(why(`new-${i}`, `p${i}`, "A1"), null); land(`new-${i}`, `p${i}`, "thing", { address: "A1" }); }
  assert.equal(why("yet-another", "more", "A1"), "network-busy", "a new browser does not help");
  assert.equal(why("yet-another", "p3", "A1"), null, "a page that is there can always be changed");
  assert.equal(why("yet-another", "more", "A2"), null);
  clock.t += OPENED_MS;
  assert.deepEqual([why("ann", "more", "A1"), why("yet-another", "more", "A1")], [null, null]);
});

test("a school class behind one address may each open a page at the same time", () => {
  const { land, why } = setup();
  for (let i = 0; i < 40; i++) { assert.equal(why(`pupil-${i}`, `p${i}`, "A1"), null, `pupil ${i}`); land(`pupil-${i}`, `p${i}`, "thing", { address: "A1" }); }
});

test("bringing a page back counts where it is asked for, not where the version was made", () => {
  const { land, world, why } = setup();
  land("ann", "home", "cat", { address: "A1" });
  for (let i = 1; i < MOST_OPENED_AROUND; i++) land(`b${i}`, `p${i}`, "thing", { address: "A2" });
  assert.equal(world.restore("ann", 1, "shop", undefined, "A2"), "ok");
  assert.equal(why("new", "more", "A2"), "network-busy");
  assert.equal(why("new", "more", "A1"), null);
});

test("what is still being cooked counts like a page that is there", () => {
  const { why } = setup();
  const coming = (author, address, ...pages) => pages.map((page) => ({ author, address, page }));
  assert.equal(why("ann", "d", null, coming("ann", null, "a", "b", "c")), "own-pages");
  assert.equal(why("ann", "c", null, coming("ann", null, "a", "b", "c", "c")), null, "a second prompt for a page that is on its way");
  assert.equal(why("ann", "d", null, coming("ann", null, "a", "b", "home", "home")), null);
  assert.equal(why("ann", "d", null, coming("bob", null, "a", "b", "c")), null);
  assert.equal(why("ann", "d", "A1", coming("bob", "A1", "a", "b", "c")), null, "somebody else at her address");
  const crowd = Array.from({ length: MOST_OPENED_AROUND }, (_, i) => ({ author: `b${i}`, address: "A1", page: `p${i}` }));
  assert.equal(why("ann", "d", "A1", crowd), "network-busy");
  assert.equal(why("ann", "p0", "A1", crowd), null, "one of them is on its way already");
  assert.equal(why("ann", "d", "A2", crowd), null);
});

const names = (word, count) => Array.from({ length: count }, (_, i) => `${word}${i}`);

test("a full site takes from the page that nobody is on, one person made and nobody touched for longest", () => {
  const { land, world, here, clock } = setup();
  const step = (...of) => { clock.t++; land(...of); };
  step("ann", "home");
  step("ann", "shared"); step("bob", "shared", "hat");
  step("ann", "visited");
  step("ann", "stale"); step("ann", "stale", "background");
  step("ann", "fresh");
  here.add("visited");
  for (let i = 0; Object.keys(world.pieces).length < MAX_TOTAL; i++) step("cat", `z${i}`);
  const gone = () => { const e = world.events.at(-1); return [e.t, e.page, e.name, e.why]; };
  step("dan", "n0"); assert.deepEqual(gone(), ["remove", "stale", "thing", "sunk"]);
  step("dan", "n1"); assert.deepEqual(gone(), ["remove", "stale", "background", "sunk"]);
  step("dan", "n2"); assert.deepEqual(gone(), ["remove", "fresh", "thing", "sunk"]);
  while (pagesOf(world).some((p) => /^z/.test(p))) step("eve", "home", "thing"), step("eve", `y${n}`);
  assert.ok(["home", "shared", "visited"].every((p) => pagesOf(world).includes(p)), "those are left to the end");
  assert.equal(Object.keys(world.pieces).length, MAX_TOTAL);
});

test("with somebody on every page no page takes from another: new ones are refused, and one that grows gives up its own oldest", () => {
  const { land, world, here, why } = setup();
  land("ann", "home"); land("ann", "home", "hat");
  land("ann", "a"); land("ann", "a", "hat");
  for (let i = 0; Object.keys(world.pieces).length < MAX_TOTAL; i++) land(`c${i}`, `z${i}`);
  for (const page of pagesOf(world)) here.add(page);
  assert.equal(why("new", "more"), "site-full");
  assert.equal(why("new", "a"), null);
  const others = () => Object.keys(world.pieces).filter((id) => !/^(a|home)\//.test(id)).length, before = others();
  land("bob", "a", "new");
  assert.deepEqual([world.pieces["a/thing"], Boolean(world.pieces["a/hat"]), Boolean(world.pieces["a/new"])], [undefined, true, true]);
  land("bob", "home", "new");
  assert.deepEqual([world.pieces["home/thing"], Boolean(world.pieces["home/hat"]), others()], [undefined, true, before]);
  land("bob", "a", "hat");
  assert.ok(world.pieces["a/new"], "a new version of what is there takes no room");
  // One that was let in before the site was full lands all the same, and the next change makes room for it as soon as somebody leaves.
  here.add("late"); land("late", "late");
  assert.equal(Object.keys(world.pieces).length, MAX_TOTAL + 1);
  land("bob", "a", "hat");
  assert.equal(Object.keys(world.pieces).length, MAX_TOTAL + 1);
  here.delete("z0"); here.delete("z1");
  assert.equal(why("new", "more"), null);
  land("bob", "a", "third");
  assert.equal(Object.keys(world.pieces).length, MAX_TOTAL);
  assert.equal(world.pieces["z0/thing"] ?? world.pieces["z1/thing"], undefined);
});

test("server code follows the same rule: home and pages with people keep theirs", () => {
  const { land, world, here } = setup();
  const code = { code: "1" };
  land("ann", "home", "game", code);
  for (let i = 1; i < MAX_SERVED; i++) land(`c${i}`, `z${i}`, "game", code);
  here.add("z1");
  assert.equal(world.hasRoomForCode("new"), true);
  land("dan", "new", "game", code);
  assert.deepEqual([Boolean(world.pieces["home/game"]), Boolean(world.pieces["z1/game"]), world.pieces["z2/game"]], [true, true, undefined]);
  for (const page of pagesOf(world)) here.add(page);
  here.add("plain"); land("dan", "plain");
  assert.equal(world.hasRoomForCode("plain"), false);
  assert.equal(world.hasRoomForCode("z1"), true, "that page can give up its own");
  land("dan", "z1", "other", code);
  assert.deepEqual([world.pieces["z1/game"], Object.values(world.pieces).filter((p) => p.code).length], [undefined, MAX_SERVED]);
  // Bringing one back asks for the same room.
  world.land({ action: "remove", page: "home", target: "game", author: "ann", prompt: "", jobId: "r" });
  land("dan", "plain", "game", code);
  assert.equal(world.restore("ann", 1), "server-full");
});

test("bringing a version back to a page that is not there opens it, by the same rules", () => {
  const { land, world } = setup();
  land("ann", "home", "cat", { address: "A1" });
  const asked = [];
  const restore = (to, no) => world.restore("ann", 1, to, (person, page) => { asked.push([person, page]); return no; }, "A2");
  assert.equal(restore("shop", "own-pages"), "own-pages");
  assert.deepEqual(asked, [[{ author: "ann", address: "A2" }, "shop"]]);
  assert.equal(world.pieces["shop/cat"], undefined);
  assert.equal(restore("shop", null), "ok");
});

test("what the site puts back by itself opens no page in anyone's name", () => {
  const { land, world, why } = setup();
  for (let i = 0; i < MOST_OPENED; i++) land("ann", `p${i}`, "thing", { jobId: `t${i}` });
  for (let i = 0; i < MOST_OPENED; i++) world.takedown(`t${i}`, `p${i}`);
  world.allow("t0");
  assert.equal(why("ann", "p0"), null);
  assert.equal(why("ann", "more"), "pages-fast", "six she has opened, and not seven");
});

const until = async (ok) => { for (let i = 0; i < 400 && !ok(); i++) await sleep(5); assert.ok(ok(), "timed out"); };

function kitchen(burners = 9) {
  const world = createWorld(), k = createKitchen({ world, burners }), steps = [];
  const cook = (fields) => ({
    async triage({ onUsage }) { steps.push("plan"); onUsage({ usd: 0.001 }); return planText({ target: "cat", ...fields }); },
    async* write() { steps.push("write"); yield `{}\n${fields?.html ?? `x${++n}`}`; },
  });
  const done = (id) => until(() => { const j = k.jobs.find((one) => one.id === id); return ["live", "failed", "gone"].includes(j.stage); });
  const ask = async (author, page, fields) => { const id = k.submit("p", author, cook(fields), page); await done(id); return k.jobs.find((j) => j.id === id); };
  return { world, k, steps, ask, cook };
}

test("a plan that names a page too many is refused before the call that writes, and a page that is there is not", async () => {
  const { world, k, steps, ask } = kitchen();
  for (let i = 0; i < MOST_OWN; i++) assert.equal((await ask("ann", "home", { page: `p${i}` })).stage, "live");
  steps.length = 0;
  const job = await ask("ann", "home", { page: "one-more" });
  assert.deepEqual([job.stage, job.why, steps.join()], ["failed", "own-pages", "plan"]);
  assert.equal(pagesOf(world).includes("one-more"), false);
  assert.equal((await ask("ann", "home", { page: "p1" })).stage, "live");
  assert.equal((await ask("ann", "home", { page: "nowhere", action: "remove" })).stage, "gone", "that opens nothing");
  assert.equal(k.refusal({ author: "ann", address: null }, "one-more"), "own-pages");
});

test("prompts sent at once cannot slip past, and one that fails gives its place back", async () => {
  const { world, k, cook } = kitchen();
  for (let i = 0; i < 8; i++) k.submit("p", "ann", cook({ page: `p${i}` }), "home", null, `MARK-${i}`);
  await until(() => k.jobs.every((j) => ["live", "failed"].includes(j.stage)));
  assert.equal(pagesOf(world).length, MOST_OWN);
  assert.equal(JSON.stringify([k.jobs, world.events]).includes("MARK"), false, "nobody is ever shown where a prompt came from");
  const other = kitchen();
  for (let i = 0; i < 9; i++) assert.equal((await other.ask("ann", `p${i}`, { html: "<script>let a; let a;</script>" })).why, "code");
  assert.equal(other.k.refusal({ author: "ann", address: null }, "p9"), null);
});

test("a prompt that may open its page when it is sent, and no longer when its turn comes, fails for that reason, and the line goes on", async (t) => {
  const { world, k, steps, cook } = kitchen(1), gate = Promise.withResolvers(), unhandled = [];
  const note = (err) => unhandled.push(err.message);
  process.on("unhandledRejection", note);
  t.after(() => process.off("unhandledRejection", note));
  for (let i = 1; i < MOST_OWN; i++) world.land(put("ann", `p${i}`));
  k.submit("first", "bob", { triage: async () => { await gate.promise; return planText({ target: "hat" }); }, async* write() { yield "{}\nx"; } });
  assert.equal(k.refusal({ author: "ann", address: null }, "one-more"), null);
  k.submit("late", "ann", cook(), "one-more");
  k.submit("next", "cat", cook());
  world.land(put("ann", "p0"));
  gate.resolve();
  const jobOf = (prompt) => k.jobs.find((j) => j.prompt === prompt);
  await until(() => unhandled.length || jobOf("next").stage === "live");
  assert.deepEqual(unhandled, []);
  assert.deepEqual([jobOf("late").stage, jobOf("late").why], ["failed", "own-pages"]);
  assert.equal(steps.join(), "plan,write", "nothing was paid for the one that was refused");
});

test("an answer with server code that has no room says so, and nobody's piece goes for it", async () => {
  const world = createWorld({ isHere: () => true }), k = createKitchen({ world, dryRun: async () => ({ ok: true }) });
  for (let i = 0; i < MAX_SERVED; i++) world.land(put(`c${i}`, `z${i}`, "game", { code: "1" }));
  k.submit("p", "ann", { triage: async () => planText({ target: "quiz" }), async* write() { yield `{}\n<b>x</b><script type="server">1</script>`; } });
  await until(() => k.jobs[0].stage === "failed");
  assert.equal(k.jobs[0].why, "server-full");
  assert.equal(Object.keys(world.pieces).length, MAX_SERVED);
});

test("a full site takes from one address as from one person, however many browsers it has", () => {
  const { land, world, clock } = setup();
  const step = (...of) => { clock.t++; land(...of); };
  step("ann", "home");
  step("ann", "friends", "thing", { address: "A1" }); step("bob", "friends", "hat", { address: "A2" });
  step("eve-1", "farm", "thing", { address: "A3" }); step("eve-2", "farm", "hat", { address: "A3" }); step("eve-3", "farm", "coat", { address: "A3" });
  for (let i = 0; Object.keys(world.pieces).length < MAX_TOTAL; i++) step("cat", `z${i}`);
  for (let i = 0; i < 3; i++) step("dan", `n${i}`);
  assert.deepEqual([pagesOf(world).includes("farm"), pagesOf(world).includes("friends")], [false, true]);
});

test("counts what one browser, one address and everyone have in a list", () => {
  const list = [["ann", "A1"], ["ann", "A2"], ["bob", "A1"], ["cat", null]].map(([author, address]) => ({ author, address }));
  assert.deepEqual(countOf(list, { author: "ann", address: "A1" }), { author: 2, address: 2, site: 4 });
  assert.deepEqual(countOf(list, { author: "dan", address: null }), { author: 0, address: 0, site: 4 }, "unknown is no address");
  assert.ok(MOST_AROUND > 40, "a school class may each have one under way");
});

test("every refusal has words, and the number in them is the real one", () => {
  for (const [lang, words] of Object.entries(TABLES)) {
    for (const code of REFUSALS) assert.ok(words[`why-${code}`], `${lang} ${code}`);
    assert.ok(words["why-own-pages"].includes(String(MOST_OWN)), lang);
  }
});
