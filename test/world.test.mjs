import test from "node:test";
import assert from "node:assert/strict";
import { createWorld, DUEL_MS, MAX_PAGE_CHARS, MAX_PIECES, MAX_SERVED, MAX_TOTAL } from "../server/world.mjs";

let n = 0;
const put = (target, author, html) => ({ action: "put", page: "home", target, box: [0, 0, 50, 50], html, author, prompt: html, jobId: `j${++n}` });
const setup = () => {
  const clock = { t: 1000 };
  return { clock, world: createWorld({ now: () => clock.t }) };
};

test("different targets land side by side", () => {
  const { world } = setup();
  assert.equal(world.land(put("title", "ann", "x")).result, "live");
  assert.equal(world.land(put("cat", "bob", "y")).result, "live");
  assert.deepEqual(Object.keys(world.pieces), ["home/title", "home/cat"]);
});

const wipe = (page, author, jobId) => ({ action: "wipe", page, target: "*", author, prompt: "wipe", jobId, box: [0, 0, 100, 100] });

test("anyone changes anything at once, whoever made it and however fresh it is", () => {
  const { world } = setup();
  const versions = [["ann", "red"], ["bob", "blue"], ["ann", "red"], ["cat", "green"]].map(([who, html]) => put("background", who, html));
  assert.deepEqual(versions.map((patch) => world.land(patch).result), ["live", "live", "live", "live"]);
  assert.equal(world.pieces["home/background"].html, "green");
  assert.deepEqual(world.events.map((e) => e.piece.html), ["red", "blue", "red", "green"], "every version is on record");
  assert.equal(world.land({ action: "remove", page: "home", target: "background", author: "bob", prompt: "away", jobId: "r" }).result, "live");
  assert.equal(world.land({ action: "remove", page: "home", target: "background", author: "bob", prompt: "away", jobId: "r2" }).result, "gone");
  assert.deepEqual(world.duels, []);
});

test("wiping a page is always put to the room, and history survives it", () => {
  const { world, clock } = setup();
  assert.equal(world.land(wipe("home", "bob", "w0")).result, "live", "an empty page has nothing to vote about");
  world.land(put("title", "ann", "x"));
  assert.equal(world.land(wipe("home", "bob", "w1")).result, "duel");
  assert.equal(world.land(wipe("home", "cat", "w2")).result, "duel", "a second one joins the vote");
  assert.equal(world.land(put("title", "dan", "y")).result, "live", "a vote stops nobody");
  assert.deepEqual(world.duels, [{ page: "home", until: 1000 + DUEL_MS, prompt: "wipe", tally: { a: 0, b: 0 } }]);
  assert.deepEqual(world.tick(), []);
  clock.t += DUEL_MS;
  assert.deepEqual(world.tick(), [{ jobId: "w1", result: "live" }, { jobId: "w2", result: "live" }], "a tie goes to the newcomer");
  assert.deepEqual(world.pieces, {});
  assert.deepEqual(world.events.map((e) => e.t), ["wipe", "put", "put", "wipe"]);
  assert.equal(createWorld({ history: world.events.slice(0, 2) }).pieces["home/title"].html, "x");
});

test("a room that wants to keep its page keeps it, one vote each", () => {
  const { world, clock } = setup();
  world.land(put("title", "ann", "x"));
  world.land(wipe("home", "bob", "w"));
  assert.equal(world.vote("home", "v1", "a"), true);
  world.vote("home", "v1", "a");
  for (const [page, side] of [["shop", "a"], ["constructor", "a"], ["home", "c"]]) assert.equal(world.vote(page, "v1", side), false);
  clock.t += DUEL_MS;
  assert.deepEqual(world.tick(), [{ jobId: "w", result: "lost" }]);
  assert.equal(world.pieces["home/title"].html, "x");
  assert.deepEqual(world.events.at(-1).duel, { votes: { a: 1, b: 0 }, won: "a" });
  assert.deepEqual(createWorld({ history: world.events }).pieces, world.pieces);
});

test("quarantine puts the previous version back", () => {
  const { world } = setup();
  world.land(put("title", "ann", "good"));
  const bad = put("title", "ann", "hang");
  world.land(bad);
  assert.equal(world.quarantine(bad.jobId), true);
  assert.equal(world.pieces["home/title"].html, "good");
  const only = put("trap", "ann", "hang");
  world.land(only);
  world.quarantine(only.jobId);
  assert.equal(world.pieces["home/trap"], undefined);
});

test("quarantine never puts back a version it already took down", () => {
  const { world } = setup();
  const [a, b, c] = ["A", "B", "C"].map((html) => put("title", "ann", html));
  [a, b, c].forEach(world.land);
  world.quarantine(c.jobId);
  assert.equal(world.pieces["home/title"].html, "B");
  world.quarantine(b.jobId);
  assert.equal(world.pieces["home/title"].html, "A");
  assert.deepEqual(world.events.map((e) => e.bad).filter(Boolean), [c.jobId, b.jobId]);
});

test("quarantine remembers a piece it removed outright", () => {
  const { world } = setup();
  const [first, second] = ["hang", "hang again"].map((html) => put("trap", "ann", html));
  world.land(first);
  world.quarantine(first.jobId);
  world.land(second);
  world.quarantine(second.jobId);
  assert.equal(world.pieces["home/trap"], undefined);
  assert.deepEqual(world.events.map((e) => e.bad).filter(Boolean), [first.jobId, second.jobId]);
});

test("a script that hangs is taken down on every page it is on", () => {
  const { world } = setup();
  world.land(put("cat", "ann", "good"));
  const bad = put("cat", "bob", "hang");
  world.land(bad);
  world.land({ ...bad, page: "shop" });
  assert.equal(world.quarantine(bad.jobId), true);
  assert.deepEqual(Object.values(world.pieces).map((p) => [p.page, p.html]), [["home", "good"]]);
});

test("the oldest piece sinks when the page is full, never the background", () => {
  const { world } = setup();
  world.land(put("background", "ann", "bg"));
  for (let i = 0; i <= MAX_PIECES; i++) world.land(put(`p${i}`, "ann", "x"));
  assert.equal(world.pieces["home/p0"], undefined);
  assert.ok(world.pieces["home/background"]);
  assert.equal(Object.keys(world.pieces).length, MAX_PIECES + 1);
});

const onPage = (page, patch) => ({ ...patch, page });

test("the same name on two pages is two pieces, with their own wipes and rollbacks", () => {
  const { world, clock } = setup();
  world.land(put("cat", "ann", "red"));
  world.land(onPage("shop", put("cat", "bob", "blue")));
  assert.equal(world.land(wipe("shop", "eve", "w")).result, "duel");
  assert.equal(world.vote("home", "v", "a"), false);
  clock.t += DUEL_MS;
  world.tick();
  assert.deepEqual(Object.values(world.pieces).map((p) => p.html), ["red"], "only the shop was wiped");
  const bad = onPage("shop", put("cat", "bob", "hang"));
  world.land(bad);
  world.quarantine(bad.jobId);
  assert.equal(world.pieces["shop/cat"].html, "blue");
  assert.equal(world.pieces["home/cat"].html, "red");
  assert.deepEqual(createWorld({ history: world.events }).pieces, world.pieces);
});

test("each page has its own room, and the site and the code on a page have a limit too", () => {
  const { world } = setup();
  for (let i = 0; i < MAX_PIECES; i++) for (const page of ["home", "shop"]) world.land(onPage(page, put(`p${i}`, "ann", "x")));
  assert.equal(Object.keys(world.pieces).length, 2 * MAX_PIECES);
  for (let i = 0; i < 6; i++) world.land(onPage("big", put(`b${i}`, "ann", "x".repeat(MAX_PAGE_CHARS / 5))));
  assert.deepEqual(Object.values(world.pieces).filter((p) => p.page === "big").map((p) => p.name), ["b1", "b2", "b3", "b4", "b5"]);
  for (let i = 0; i < MAX_TOTAL; i++) world.land(onPage(`q${i}`, put("background", "ann", "x")));
  assert.equal(Object.keys(world.pieces).length, MAX_TOTAL);
});

test("server code is part of a piece: it weighs, comes back after a rollback, and is shown to nobody", () => {
  const { world } = setup();
  const served = (author, html, code) => ({ ...put("quiz", author, html), code });
  const first = served("ann", "same", "SECRET 1"), second = served("ann", "same", "SECRET 2");
  world.land(first); world.land(second);
  assert.equal(world.pieces["home/quiz"].code, "SECRET 2");
  world.quarantine(second.jobId);
  assert.equal(world.pieces["home/quiz"].code, "SECRET 1");
  const heavy = (i) => ({ ...put(`h${i}`, "ann", "x"), code: "y".repeat(24_000) });
  for (let i = 0; i < 9; i++) world.land(heavy(i));
  assert.equal(world.events.at(-1).why, "sunk");
});

test("a piece with server code sinks before there are more than the sandbox runs", () => {
  const { world, clock } = setup();
  for (let i = 0; i <= MAX_SERVED; i++) { clock.t++; world.land({ ...put(`p${i}`, "ann", "x"), page: `page-${i % 4}`, code: "1" }); world.land({ ...put(`q${i}`, "ann", "x"), page: `page-${i % 4}` }); }
  const left = Object.values(world.pieces);
  assert.equal(left.filter((p) => p.code).length, MAX_SERVED);
  assert.equal(left.some((p) => p.name === "p1"), false, "the oldest of the page that has waited longest for a change, and not of the one that grows");
  assert.ok(left.some((p) => p.name === "p0") && left.some((p) => p.name === "q1"));
});

test("the backdrop and the effects take no other piece's place", () => {
  const { world, clock } = setup();
  for (const name of ["background", "effects", ...Array.from({ length: MAX_PIECES }, (_, i) => `p${i}`)]) { clock.t++; world.land(put(name, "ann", "x")); }
  assert.equal(Object.keys(world.pieces).length, MAX_PIECES + 2);
  world.land(put("one-more", "ann", "x"));
  assert.ok(world.pieces["home/effects"] && !world.pieces["home/p0"]);
});

test("a page that is too heavy by its backdrop and effects alone keeps them", () => {
  const { world } = setup();
  for (const name of ["background", "effects"]) assert.equal(world.land(put(name, "ann", "x".repeat(MAX_PAGE_CHARS * 0.6))).result, "live");
  assert.equal(Object.keys(world.pieces).length, 2);
});
