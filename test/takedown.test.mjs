// What the site takes down is had from nowhere any more. The numbers are those of the list of exits; the kitchen's and the server's are in files of their own.
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHistory } from "../server/history.mjs";
import { wordsFor } from "../server/language.mjs";
import { createLive } from "../server/live.mjs";
import { pastOf } from "../server/past.mjs";
import { createReactions } from "../server/reactions.mjs";
import { createRunner } from "../server/runner.mjs";
import { tagsFor } from "../server/share.mjs";
import { createShared } from "../server/shared.mjs";
import { openPack } from "../server/sticker-disk.mjs";
import { createPack } from "../server/stickers.mjs";
import { downIn } from "../server/takedown.mjs";
import { createWorld, DUEL_MS } from "../server/world.mjs";

const put = (author, jobId, target = "cat", page = "home") => ({ action: "put", page, target, box: [0, 0, 9, 9], html: `html-${jobId}`, code: `code-${jobId}`, author, prompt: `prompt-${jobId}`, jobId });
const has = (value, job) => JSON.stringify(value).includes(`-${job}`);

function setup() {
  const clock = { t: 1 }, history = createHistory(), data = createShared({ now: () => clock.t });
  const world = createWorld({ now: () => clock.t, onEvent: (e) => { history.add(e); data.apply(e); } });
  return { clock, history, data, world };
}

test("exit 1 and 2: it leaves the open page and the list at once, and a newcomer gets neither", () => {
  const { world, history, data } = setup();
  const kitchen = { jobs: [], tick() {} }, reactions = createReactions({ knows: () => true });
  const live = createLive({ world, kitchen, data, history, reactions, visit: () => () => {} });
  const join = () => { const res = Object.assign(new EventEmitter(), { got: [], write(text) { this.got.push(String(text)); return true; } }); live.join(res, "v", "home"); return res; };
  const state = (res) => res.got.filter((t) => t.startsWith("data:")).map((t) => JSON.parse(t.slice(5)));
  world.land(put("ann", "bad")); world.land(put("ann", "good", "hat"));
  const here = join();
  live.tick();
  assert.ok(has(state(here), "bad"));
  here.got = [];
  world.takedown("bad", "home");
  live.tick();
  const [news] = state(here);
  assert.deepEqual([news.pieces, news.news], [[{ rev: 2 }], [{ rev: 3, t: "takedown", page: "home", job: "bad", at: 1 }]]);
  const later = join();
  live.tick();
  assert.equal(has(later.got, "bad"), false);
  assert.ok(has(later.got, "good"));
});

test("exit 4: a vote whose prompt is down is called off, and only the others who asked for it are told", () => {
  const { world, clock } = setup();
  world.land(put("ann", "good"));
  const wipe = (author, jobId) => ({ action: "wipe", page: "home", target: "*", author, prompt: `prompt-${jobId}`, jobId });
  world.land(wipe("bob", "bad")); world.land(wipe("cid", "other"));
  assert.deepEqual(world.takedown("bad", "home").off, ["other"]);
  assert.deepEqual(world.duels, []);
  world.land(wipe("bob", "first")); world.land(wipe("cid", "second"));
  assert.deepEqual(world.takedown("second", "home").off, []);
  clock.t += DUEL_MS;
  assert.deepEqual(world.tick(), [{ jobId: "first", result: "live" }], "a vote goes on without someone who only joined it");
});

test("exit 5: a note about a lost piece neither quotes a prompt that is down nor offers a version that is", () => {
  const { world, history } = setup();
  world.land(put("ann", "a")); world.land(put("bob", "b"));
  assert.equal(history.takenFrom("ann", 1)[0].prompt, "prompt-b");
  world.land(put("bob", "c")); // Of two changes, the one that took ann's piece is what counts.
  world.takedown("b", "home");
  assert.deepEqual(history.takenFrom("ann", 1), [{ rev: 1, t: "put", page: "home", name: "cat" }]);
  world.takedown("a", "home");
  assert.deepEqual(history.takenFrom("ann", 1), []);
  assert.deepEqual(history.takenFrom("bob", 3), [], "the site is nobody who takes things");
});

test("exit 6: a tug of war does not quote it, neither in rows that are there nor in later ones", () => {
  const { world, history } = setup();
  for (const [who, job] of [["ann", "1"], ["bob", "2"], ["ann", "3"], ["bob", "4"]]) world.land(put(who, job));
  assert.equal(history.rows[3].tug.against, "prompt-3");
  world.takedown("3", "home");
  assert.deepEqual(history.rows[3].tug, { round: 3, from: history.rows[3].tug.from });
  world.land(put("ann", "5")); world.land(put("bob", "6"));
  assert.equal(has(history.rows, "3"), false);
  const { world: next, history: rows } = setup();
  for (const [who, job] of [["ann", "1"], ["bob", "2"], ["ann", "3"]]) next.land(put(who, job));
  next.takedown("2", "home"); // Older than what is there now, so the tug goes on.
  next.land(put("bob", "4"));
  assert.equal(rows.rows.at(-1).tug.against, "prompt-3");
  assert.equal(has(rows.rows, "2"), false);
});

test("exit 7: the list keeps the place of every change that came of it, without its words or its name", () => {
  const { world, history } = setup();
  world.land(put("ann", "bad")); world.land(put("ann", "bad", "cat", "shop")); world.land({ ...put("bob", "wiped"), action: "wipe", page: "empty", target: "*" });
  const [before] = structuredClone(history.rows);
  world.takedown("bad", "home"); world.takedown("wiped", "empty");
  assert.deepEqual(history.rows.slice(0, 3), [1, 2, 3].map((rev, i) => ({ rev, t: i === 2 ? "wipe" : "put", page: ["home", "shop", "empty"][i], at: 1, down: true })));
  world.allow("bad");
  assert.deepEqual(history.rows[0], before);
});

test("exit 7: what the site did with it by itself is blank too", () => {
  const { world, history } = setup();
  world.land(put("ann", "bad")); world.land(put("bob", "hangs")); world.quarantine("hangs");
  assert.deepEqual([history.rows[2].why, history.rows[2].name], ["quarantine", "cat"]);
  world.takedown("bad", "home");
  assert.deepEqual(history.rows[2], { rev: 3, t: "put", page: "home", at: 1, down: true });
});

test("exit 8: no moment of the past shows it, not even to someone who has it already", () => {
  const { world, history } = setup();
  world.land(put("ann", "bad")); world.land(put("ann", "good", "hat"));
  world.takedown("bad", "home");
  assert.deepEqual(history.page(1, "home"), []);
  assert.deepEqual(history.page(2, "home").map((p) => p.name), ["hat"]);
  assert.deepEqual(history.page(2, "home", 1).map((p) => p.name), ["hat"]);
  assert.deepEqual(history.page(3, "home", 2), [{ rev: 2 }]);
});

test("exit 9: a link to it, or to the takedown, says only the name of the site", () => {
  const { world, history } = setup(), words = wordsFor("en"), tags = (rev) => tagsFor({ page: "home", rev }, history.rows, words, "http://x/");
  const plain = tagsFor(null, history.rows, words, "http://x/");
  world.land(put("ann", "bad"));
  assert.ok(tags(1).includes("prompt-bad"));
  world.takedown("bad", "home"); world.allow("bad"); world.takedown("bad", "home");
  for (const rev of [1, 2, 3]) assert.equal(tags(rev), plain, `change ${rev}`);
});

test("exit 10: its author sees among their work that it is down, and no prompt", () => {
  const { world, history } = setup();
  world.land(put("ann", "good")); world.land(put("ann", "bad"));
  world.takedown("bad", "home");
  assert.deepEqual(history.works("ann"), [{ page: "home", name: "cat", live: null, versions: [{ rev: 2, at: 1, down: true }, { rev: 1, prompt: "prompt-good", at: 1 }] }]);
});

test("exit 11: its author can bring it back nowhere, but may bring back the version before", () => {
  const { world } = setup();
  world.land(put("ann", "good")); world.land(put("ann", "bad"));
  world.takedown("bad", "home");
  assert.equal(world.pieces["home/cat"], undefined, "the version before does not come back by itself");
  assert.deepEqual([world.restore("ann", 2), world.restore("ann", 2, "shop"), world.restore("ann", 1)], ["down", "down", "ok"]);
});

test("exit 12: quarantine goes past it to an older version", () => {
  const { world } = setup();
  world.land(put("ann", "good")); world.land(put("ann", "bad")); world.land(put("bob", "hangs"));
  world.takedown("bad", "home");
  assert.equal(world.pieces["home/cat"].jobId, "hangs", "a later version is another thing");
  world.quarantine("hangs");
  assert.equal(world.pieces["home/cat"].jobId, "good");
});

test("exit 13: its data and its messages go at once, and come back with no other version", () => {
  const { world, data } = setup();
  world.land(put("ann", "good")); world.land(put("ann", "bad"));
  data.write("ann", ["home/cat", "set", "k", `"data-bad"`]);
  data.write("ann", ["home/cat", "send", "", `"say-bad"`]);
  world.takedown("bad", "home");
  assert.deepEqual([data.read("home/cat"), data.takeMessages().size, has(data.since(-1, "home"), "bad")], [[], 0, false]);
  world.restore("ann", 1); // The two had the same data.
  assert.deepEqual(data.read("home/cat"), []);
  world.land({ action: "remove", page: "home", target: "cat", author: "bob", prompt: "away", jobId: "r" });
  world.allow("bad");
  assert.deepEqual(data.read("home/cat"), [], "someone has been at this place since, so it stays away");
  world.restore("ann", 2);
  assert.deepEqual(data.read("home/cat"), [["k", `"data-bad"`]], "and an undone takedown gives the data back");
});

test("exit 13: data that was saved before a takedown catches up with it", () => {
  const { world, data } = setup();
  world.land(put("ann", "good")); world.land(put("ann", "bad"));
  data.write("ann", ["home/cat", "set", "k", `"data-bad"`]);
  const saved = data.save();
  world.takedown("bad", "home"); world.restore("ann", 1);
  const next = createShared({ saved, down: downIn(world.events.slice(0, 2)) });
  for (const e of world.events.slice(2)) next.apply(e);
  assert.deepEqual([next.read("home/cat"), next.save()], [[], data.save()]);
  world.land({ action: "remove", page: "home", target: "cat", author: "bob", prompt: "away", jobId: "r" });
  const later = createShared({ saved: data.save(), down: downIn(world.events) }); // Saved when it was down already.
  world.restore("ann", 1);
  later.apply(world.events.at(-1));
  assert.deepEqual(later.read("home/cat"), []);
});

test("exit 14: its server code stops, with the calls that wait for it", { timeout: 20_000 }, async (t) => {
  const lines = [], { world, data } = setup();
  const runner = createRunner({ data, quarantine() {}, log: (...args) => lines.push(args.join(" ")) });
  t.after(runner.close);
  world.land({ ...put("ann", "bad"), code: `handle("hello", () => "says-bad");` });
  runner.start(world.pieces["home/cat"]);
  const waiting = runner.call("home/cat", "hello", [], "ann");
  world.takedown("bad", "home");
  runner.apply(world.events.at(-1));
  assert.equal(has(await waiting, "bad"), false);
  assert.equal((await runner.call("home/cat", "hello", [], "ann")).ok, false);
  assert.equal(has(lines, "bad"), false);
});

test("exit 16: the model hears nothing of it among earlier requests", () => {
  const { world, clock } = setup();
  for (const job of ["good", "bad", "last"]) { world.land(put("ann", job)); clock.t++; }
  world.takedown("bad", "home");
  const failures = [{ jobId: "f", author: "ann", prompt: "prompt-f", page: "home", target: "cat", why: "code", at: 1 }];
  const past = pastOf({ events: world.events, failures, down: new Set([...world.down, "f"]), author: "ann", id: "home/cat" });
  assert.deepEqual([past.piece, past.visitor].map((list) => list.map((p) => p.prompt)), [["prompt-good", "prompt-last"], ["prompt-good", "prompt-last"]]);
  world.takedown("last", "home"); world.land(put("bob", "new"));
  assert.deepEqual(pastOf({ events: world.events, failures: [], down: world.down, author: "bob", id: "home/cat" }).piece.map((p) => p.prompt), ["prompt-new"], "what comes to the empty place is a new piece");
});

const art = { loop: 1 };
test("exit 19 and 20: a sticker leaves the pack with its drawing, and comes back with its counts", () => {
  const pack = createPack({ each: 2 }), add = (id, by = "ann") => pack.add({ id, by, name: `name-${id}`, art });
  add("~bad"); pack.used("~bad");
  const { rev } = pack.list();
  assert.equal(pack.takedown("~bad"), true);
  assert.deepEqual([pack.list().stickers, pack.has("~bad"), pack.art("~bad"), pack.down], [[], false, undefined, ["~bad"]]);
  assert.notEqual(pack.list().rev, rev);
  assert.deepEqual(pack.takeUses(), { "~bad": [1, pack.kept("~bad").last] }, "its count is not forgotten");
  add("~1"); add("~2");
  assert.equal(pack.list().stickers.length, 2, "what is down takes nobody's place");
  assert.deepEqual([pack.allow("~bad"), pack.allow("~bad"), pack.takedown("~none")], [true, false, false]);
  assert.deepEqual([pack.list().stickers.find((s) => s.id === "~bad").uses, pack.down], [1, []]);
  add("~3");
  assert.equal(pack.list().stickers.length, 2, "and the limit holds again with the next new one");
});

test("exit 21: throws of it that were already collected do not fly", () => {
  const reactions = createReactions({ knows: () => true });
  reactions.add("ann", { page: "home", hits: [["~bad", 1, 1], ["~good", 2, 2]] });
  reactions.add("ann", { page: "shop", hits: [["~bad", 1, 1]] });
  reactions.drop("~bad");
  const thrown = reactions.take(1);
  assert.deepEqual([String(thrown("home")).includes("~bad"), String(thrown("home")).includes("~good"), thrown("shop")], [false, true, null]);
});

test("everyone is told which stickers are down, also who missed the moment", () => {
  const { world, history, data } = setup();
  let gone = [];
  const live = createLive({ world, kitchen: { jobs: [], tick() {} }, data, history, reactions: createReactions({ knows: () => true }), visit: () => () => {}, goneStickers: () => gone });
  const res = Object.assign(new EventEmitter(), { got: [], write(text) { this.got.push(String(text)); return true; } });
  live.join(res, "v", "home"); live.tick(); res.got = [];
  gone = ["~bad"];
  live.tick();
  assert.deepEqual(res.got.map((text) => JSON.parse(text.slice(5))), [{ gone: ["~bad"] }]);
});

test("exit 22: a restart finds the same state, from lines that were only added", () => {
  const { world, history, data } = setup();
  world.land(put("ann", "good")); world.land(put("ann", "bad")); world.land(put("bob", "undone", "hat"));
  const before = structuredClone(world.events);
  world.takedown("bad", "home"); world.takedown("undone", "home"); world.allow("undone");
  assert.deepEqual(world.events.slice(0, 3), before);
  const events = JSON.parse(JSON.stringify(world.events)), next = createWorld({ history: events }), again = createHistory(events), fresh = createShared();
  events.forEach(fresh.apply);
  assert.deepEqual([next.pieces, [...next.down], again.rows, fresh.save()], [world.pieces, ["bad"], history.rows, data.save()].map((v) => JSON.parse(JSON.stringify(v))));
  assert.equal(next.restore("ann", 2), "down");
});

test("exit 22: the pack's file keeps what is down, also when it is written anew", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "cooks-")), log = join(dir, "events.jsonl");
  t.after(() => rm(dir, { recursive: true }));
  const first = openPack(log, { each: 2 });
  for (const id of ["~bad", "~back"]) first.pack.add({ id, by: id, name: id, art });
  first.pack.takedown("~bad"); first.pack.takedown("~back"); first.pack.allow("~back");
  for (const id of ["~1", "~2", "~3"]) first.pack.add({ id, by: "ann", name: id, art });
  first.save();
  for (const run of ["the file is written anew", "and is as it was"]) {
    const { pack } = openPack(log);
    assert.deepEqual([pack.down, pack.has("~bad"), pack.has("~back"), pack.has("~1")], [["~bad"], false, true, false], run);
  }
  assert.equal((await readFile(`${log}.stickers.jsonl`, "utf8")).includes(`"~1"`), false);
  const { pack } = openPack(log);
  pack.allow("~bad");
  assert.ok(openPack(log).pack.has("~bad"));
});

test("an undone takedown puts back what is still missing, and only there", () => {
  const { world } = setup();
  world.land(put("ann", "bad")); world.land(put("ann", "bad", "hat")); world.land(put("ann", "bad", "cat", "shop"));
  assert.equal(world.allow("bad"), false);
  world.takedown("bad", "home");
  assert.equal(world.takedown("bad", "home"), null, "once is enough");
  assert.deepEqual(world.events.at(-1).places.toSorted(), ["home/cat", "home/hat", "shop/cat"]);
  world.land(put("bob", "new"));
  world.land(put("bob", "x", "y", "shop")); world.land({ action: "wipe", page: "shop", target: "*", author: "bob", prompt: "w", jobId: "w" });
  for (const page of ["shop"]) world.vote(page, "bob", "b");
  assert.equal(world.allow("bad"), true);
  assert.deepEqual([world.pieces["home/cat"].jobId, world.pieces["home/hat"].jobId, world.events.at(-1).why], ["new", "bad", "allowed"]);
  assert.deepEqual([...world.down], []);
});
