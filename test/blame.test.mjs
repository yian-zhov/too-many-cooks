// Whose script it is: every version says in `run` which job last changed its browser script, and everything that looks for a culprit goes by it.
import test from "node:test";
import assert from "node:assert/strict";
import { createFaults } from "../server/faults.mjs";
import { createHistory } from "../server/history.mjs";
import { createLive } from "../server/live.mjs";
import { createReactions } from "../server/reactions.mjs";
import { createShared } from "../server/shared.mjs";
import { pastOf } from "../server/past.mjs";
import { createWorld, shownPiece, withRuns } from "../server/world.mjs";

const html = (color, script) => `<style>b{color:${color}}</style><b>x</b><script>${script}</script>`;
const setup = (history) => {
  let at = 0; // Every change has a moment of its own.
  const record = createHistory(), world = createWorld({ now: () => ++at, history, onEvent: record.add });
  const put = (jobId, author, text, more) => world.land({ action: "put", page: "home", target: "cat", box: [0, 0, 9, 9], html: text, author, prompt: `prompt ${jobId}`, jobId, ...more });
  return { world, record, put, cat: (page = "home") => world.pieces[`${page}/cat`] };
};

test("a version that leaves the script alone runs under the job that wrote it, and a new script under its own", () => {
  const { world, put, cat } = setup();
  const runs = [["j1", "red", "walk()"], ["j2", "blue", "walk()"], ["j3", "green", "walk()"], ["j4", "green", "jump()"], ["j5", "pink", "jump()"]]
    .map(([job, color, script]) => { put(job, "ann", html(color, script)); return cat().run; });
  assert.deepEqual(runs, ["j1", "j1", "j1", "j4", "j4"]);
  assert.deepEqual(world.events.map((e) => e.piece.run), runs, "it is in the log");
  put("j6", "ann", html("red", "walk()"), { page: "shop" });
  assert.equal(cat("shop").run, "j6", "another place has its own");
  world.land({ action: "remove", page: "home", target: "cat", author: "ann", prompt: "", jobId: "r" });
  put("j7", "ann", html("pink", "jump()"));
  assert.equal(cat().run, "j7", "and so has a new piece at an old place");
});

test("server code is not part of it", () => {
  const { put, cat } = setup();
  put("j1", "ann", html("red", "walk()"), { code: "SECRET 1" });
  put("j2", "bob", html("red", "walk()"), { code: "SECRET 2" });
  assert.equal(cat().run, "j1");
});

test("a version that is brought back keeps the run of its script, also on another page", () => {
  const { world, put, cat } = setup();
  put("j1", "ann", html("red", "walk()")); put("j2", "ann", html("blue", "walk()")); put("j3", "bob", html("blue", "jump()"));
  assert.equal(world.restore("ann", 2), "ok");
  assert.deepEqual([cat().jobId, cat().run], ["j2", "j1"]);
  world.restore("ann", 2, "shop");
  assert.deepEqual([cat("shop").jobId, cat("shop").run], ["j2", "j1"]);
});

test("a log from before gets the same runs when it is read, and a log that has them is left alone", () => {
  const { world, put } = setup();
  put("j1", "ann", html("red", "walk()")); put("j2", "ann", html("blue", "walk()")); put("j3", "bob", html("blue", "jump()"));
  world.restore("ann", 2); put("j4", "bob", html("pink", "walk()")); world.quarantine("j4"); world.restore("ann", 2, "shop");
  const old = world.events.map((e) => { if (!e.piece) return e; const { run, ...piece } = e.piece; return { ...e, piece }; });
  assert.deepEqual(withRuns(old), world.events);
  assert.deepEqual(withRuns(world.events), world.events);
  assert.deepEqual(createWorld({ history: old }).events, world.events, "createWorld sees to it");
});

test("a script that hangs goes with every color it was given since, on every page, and none of them comes back", () => {
  const { world, record, put, cat } = setup();
  put("j1", "ann", html("red", "walk()"));
  put("j2", "bob", html("red", "for(;;);")); put("j3", "ann", html("blue", "for(;;);")); put("j4", "cid", html("pink", "for(;;);"));
  world.restore("ann", 3, "shop");
  assert.equal(world.quarantineScript("j4"), false, "the version on the screen is not to blame");
  assert.equal(world.quarantineScript("j2"), true);
  assert.deepEqual([cat().jobId, cat("shop")], ["j1", undefined]);
  assert.deepEqual(world.events.slice(-2).map((e) => [e.why, e.hung, "bad" in e]), [["quarantine", "j2", false], ["quarantine", "j2", false]]);
  assert.equal(world.restore("ann", 3), "down");
  assert.equal(world.restore("ann", 1), "live");
  assert.deepEqual(record.page(4, "home").map((p) => [p.down, p.html]), [[true, undefined]], "the replay does not hand it out");
  assert.deepEqual(record.works("ann").find((place) => place.page === "home").versions.map((v) => [v.rev, v.down]), [[3, true], [1, undefined]]);
  const past = pastOf({ events: world.events, failures: [], down: world.down, author: "ann", id: "home/cat" });
  assert.deepEqual(past.piece.map((p) => p.result.startsWith("froze")), [false, true, true, true]);
});

test("server code that breaks takes down its own version, not one that only shares the browser script", () => {
  const { world, put, cat } = setup();
  put("j1", "ann", html("red", "walk()"), { code: "good" });
  put("j2", "ann", html("red", "walk()"), { code: "bad" }); put("j3", "bob", html("blue", "walk()"), { code: "bad" });
  world.quarantine("j3");
  assert.equal(cat().jobId, "j1", "past the version with the same server code");
  assert.equal(world.restore("ann", 1), "live");
});

test("what a script throws is told by its author, whoever changed the color since, and kept as long as the script is", () => {
  const { world, put } = setup(), faults = createFaults({ pieces: () => world.pieces, authorOf: world.authorOf });
  put("j1", "ann", html("red", "walk()")); put("j2", "bob", html("blue", "walk()"));
  assert.deepEqual([faults.add("bob", "j1", "x"), faults.add("bob", "j2", "x"), faults.add("ann", "j1", "walk is not defined")], [false, false, true]);
  assert.deepEqual(faults.of("j1"), ["walk is not defined"]);
});

test("the live page and the replay both say whose script a piece runs, and a preview has a run of its own", () => {
  const { world, record, put, cat } = setup();
  put("j1", "ann", html("red", "walk()")); put("j2", "bob", html("blue", "walk()"));
  assert.equal(shownPiece(cat()).run, "j1");
  assert.deepEqual(record.page(2, "home").map((p) => [p.jobId, p.run]), [["j2", "j1"]]);
  const sent = [], job = { id: "d1", seq: 1, prompt: "p", author: "ann", stage: "writing", page: "home", target: "cat", box: [0, 0, 9, 9], html: "<b>", tail: "", chars: 3 };
  const live = createLive({ world, kitchen: { jobs: [job], tick() {} }, data: createShared(), history: record, visit: () => () => {}, reactions: createReactions({ knows: () => true }) });
  live.join({ write: (text) => sent.push(String(text)), on() {} }, "v", "home");
  live.tick();
  const state = JSON.parse(sent.find((text) => text.startsWith("data:")).slice(5));
  assert.deepEqual([state.pieces[0].run, state.previews[0].run], ["j1", "d1"]);
});
