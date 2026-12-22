import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHistory } from "../server/history.mjs";
import { createWorld, MAX_PIECES } from "../server/world.mjs";
import { createSite, until } from "./site.mjs";

let n = 0;
const put = (author, target, html, more) => ({ action: "put", page: "home", target, box: [0, 0, 9, 9], html, code: `code ${html}`, author, prompt: `make ${html}`, jobId: `j${++n}`, ...more });
function setup() {
  const history = createHistory(), world = createWorld({ onEvent: history.add });
  return { history, world, now: (id = "home/cat") => world.pieces[id]?.html };
}

test("an author brings back their own version, whatever became of it, the way any change lands", () => {
  const { world, now } = setup();
  const mine = put("ann", "cat", "mine");
  world.land(mine); world.land(put("bob", "cat", "theirs"));
  assert.equal(world.restore("ann", 1), "ok");
  const e = world.events.at(-1);
  assert.deepEqual([e.t, e.back, e.rev, e.piece.rev, e.piece.code, e.piece.jobId, e.piece.prompt], ["put", true, 3, 3, "code mine", mine.jobId, "make mine"]);
  world.land({ action: "remove", page: "home", target: "cat", author: "bob", prompt: "away", jobId: "r" });
  assert.equal(world.restore("ann", 3), "ok", "a version that was brought back is as good as the first");
  assert.equal(now(), "mine");
  assert.equal(world.events.length, 5, "nothing is lost on the way");
});

test("nobody brings back what is not theirs, not there, already live, or was taken down", () => {
  const { world, now } = setup();
  const bad = put("ann", "cat", "hangs");
  world.land(put("ann", "cat", "fine")); world.land(bad); world.quarantine(bad.jobId);
  world.land({ action: "remove", page: "home", target: "cat", author: "bob", prompt: "away", jobId: "r" });
  assert.deepEqual([["bob", 1], ["ann", 4], ["ann", 99], ["ann", 0], ["ann", 2]].map(([who, rev]) => world.restore(who, rev)), ["author", "rev", "rev", "rev", "down"]);
  assert.equal(now(), undefined);
  assert.equal(world.restore("ann", 3), "ok", "the version a rollback put there is still its author's");
  assert.equal(world.restore("ann", 1), "live");
  assert.equal(world.events.length, 5);
});

test("it can go to another page too, and there it hangs or stays as its own piece", () => {
  const { world, now } = setup();
  world.land(put("ann", "cat", "x"));
  assert.equal(world.restore("ann", 1, "shop"), "ok");
  assert.deepEqual([now("home/cat"), now("shop/cat")], ["x", "x"]);
  assert.equal(world.restore("ann", 1, "shop"), "live");
});

test("what others took from someone is known, and nothing else is", () => {
  const { world, history } = setup();
  world.land(put("ann", "cat", "a")); world.land(put("ann", "cat", "b")); world.land(put("ann", "hat", "h"));
  world.land(put("bob", "cat", "c"));
  const [taken, ...more] = history.takenFrom("ann", 0);
  assert.deepEqual([taken, more], [{ rev: 2, t: "put", page: "home", name: "cat", prompt: "make c" }, []]);
  assert.deepEqual(history.takenFrom("ann", 4), []);
  assert.deepEqual(history.takenFrom("bob", 0), []);
  world.restore("ann", 2);
  assert.deepEqual(history.takenFrom("ann", 0), [], "it is back");
  assert.equal(history.takenFrom("bob", 0)[0].round, 2);
  world.land({ action: "remove", page: "home", target: "hat", author: "bob", prompt: "no hat", jobId: "r" });
  assert.deepEqual(history.takenFrom("ann", 5).map((x) => [x.t, x.rev, x.prompt]), [["remove", 3, "no hat"]]);
});

test("the server restores by private id, once for each request, and not without end", { timeout: 40_000 }, async (t) => {
  const site = createSite(), { start, post, watch } = site;
  const [ANN, BOB] = ["private-ann", "private-bob"];
  const dir = await mkdtemp(join(tmpdir(), "cooks-"));
  t.after(() => rm(dir, { recursive: true }));
  const server = await start(t, dir, { DEMO: "1", DEMO_PACE: "0.01" });
  const [ann, bob] = [watch(t, ANN), watch(t, BOB)];
  const first = () => ann.pieces.find((p) => p.name === "background")?.prompt;
  const restore = async (me, body) => { const res = await post(me, "/restore", body); return [res.status, (await res.json()).error]; };
  for (const [me, prompt] of [[ANN, "background red"], [BOB, "background blue"]]) { await post(me, "/prompt", { prompt }); await until(() => first() === prompt, prompt); }
  await until(() => ann.taken.length === 1, "ann is told");
  assert.deepEqual([ann.taken[0].rev, ann.taken[0].prompt, bob.taken.length], [1, "background blue", 0]);
  assert.deepEqual(await restore(BOB, { rev: 1 }), [403, "author"]);
  assert.deepEqual(await restore(ANN, { rev: 1 }), [200, undefined]);
  await until(() => first() === "background red" && bob.taken.length === 1, "back");
  assert.equal(bob.taken[0].round, 2);
  assert.deepEqual(await restore(ANN, { rev: 1 }), [409, "live"]);
  assert.deepEqual(await restore(ANN, { rev: "1" }), [404, "rev"]);
  assert.deepEqual(await restore(ANN, { rev: 1, page: "../x" }), [400, "page"]);
  assert.deepEqual(await restore(ANN, { rev: 1, page: "shop" }), [200, undefined]);
  const many = await Promise.all(Array.from({ length: MAX_PIECES + 4 }, () => restore(ANN, { rev: 1 })));
  assert.deepEqual(many.at(-1), [429, "fast"]);
  assert.equal((await fetch(`${site.base}/restore?me=${ANN}`, { method: "POST", body: `{"rev":1}` })).status, 403, "another site may not");
  for (const secret of [ANN, BOB]) assert.equal(`${ann.raw}${bob.raw}`.includes(secret), false);
  ann.close(); bob.close();
  await server.stop();
});
