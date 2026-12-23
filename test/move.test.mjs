// Moving pieces: an event of its own, which changes where things lie and nothing else. Who loses by it, what brings it back, and what must not.
import test from "node:test";
import assert from "node:assert/strict";
import { createDesk } from "../server/desk.mjs";
import { createHistory } from "../server/history.mjs";
import { createLanding } from "../server/landing.mjs";
import { pastOf } from "../server/past.mjs";
import { createVersion } from "../server/version.mjs";
import { applyEvent, createWorld, shownPiece } from "../server/world.mjs";

const A = [0, 0, 20, 20], B = [40, 40, 20, 20], C = [70, 10, 25, 25], FULL = [0, 0, 100, 100];

function setup(options = {}) {
  let ms = 0;
  const history = createHistory(), world = createWorld({ now: () => ++ms, onEvent: history.add, ...options });
  const put = (author, target, more) => world.land({ action: "put", page: "home", target, box: A, html: `<b>${target}</b>`, code: "", notes: {}, author, prompt: `make ${target}`, jobId: `put-${target}-${author}`, ...more });
  // `seen` is where the model saw them, by default where they are.
  const move = (author, jobId, boxes, { page = "home", seen } = {}) => world.land({ action: "move", page, target: "*", box: FULL, boxes, seen: seen ?? Object.fromEntries(Object.keys(boxes).map((name) => [name, world.pieces[`${page}/${name}`]?.box])), author, prompt: `move ${jobId}`, jobId });
  const at = (name) => world.pieces[`home/${name}`], boxes = () => Object.fromEntries(Object.values(world.pieces).map((p) => [p.name, p.box]));
  return { history, world, put, move, at, boxes, last: () => world.events.at(-1) };
}

test("a move changes where pieces lie and nothing else about them, in one event", () => {
  const s = setup();
  s.put("ann", "cat"); s.put("bob", "dog", { box: B });
  const { box: _, ...cat } = s.at("cat");
  assert.deepEqual(s.move("eve", "m1", { cat: B, dog: B, ghost: C }), { result: "live" });
  assert.deepEqual(s.last(), { t: "move", page: "home", boxes: { cat: B }, was: { cat: A }, author: "eve", prompt: "move m1", jobId: "m1", rev: 3, at: 3 }, "only what really moves");
  assert.deepEqual(s.at("cat"), { ...cat, box: B, placed: 3 }, "its author, code, job and rev stay");
  assert.equal("placed" in s.at("dog"), false);
  assert.deepEqual(s.move("eve", "m2", { ghost: C }), { result: "gone" });
  assert.deepEqual(s.move("eve", "m3", { cat: B }), { result: "gone" }, "nothing is left to do");
  assert.equal(s.world.events.length, 3);
});

test("what a move left alone stays as it is live, what it touched wins, number by number", () => {
  const s = setup();
  s.put("ann", "cat");
  s.move("bob", "m1", { cat: [0, 50, 30, 20] });
  s.move("eve", "m2", { cat: [60, 0, 20, 20] }, { seen: { cat: A } });
  assert.deepEqual(s.at("cat").box, [60, 50, 30, 20]);
});

test("an event nobody knows is refused and not taken for a new piece", () => {
  assert.throws(() => applyEvent({}, { t: "explode", page: "home", rev: 1 }), /unknown event explode/);
});

test("a change of the code keeps the place a move gave, and a change with a box of its own ends it", () => {
  const s = setup();
  s.put("ann", "cat"); s.move("eve", "m1", { cat: B });
  s.put("bob", "cat", { box: B, html: "red" });
  assert.deepEqual([s.at("cat").placed, s.at("cat").rev], [2, 3]);
  assert.equal("placed" in s.world.events[2].piece, false, "the log says it once");
  s.put("bob", "cat", { box: C, html: "red" });
  assert.equal("placed" in s.at("cat"), false);
});

test("a log from before moves reads as it did, and a log with moves comes back the same", () => {
  const s = setup();
  s.put("ann", "cat"); s.put("bob", "dog"); s.move("eve", "m1", { cat: B, dog: C }); s.put("ann", "cat", { box: B, html: "red" }); s.world.restore("bob", 3);
  const again = createWorld({ history: JSON.parse(JSON.stringify(s.world.events)) });
  assert.deepEqual(again.pieces, s.world.pieces);
  const old = s.world.events.slice(0, 2).map((e) => ({ ...e, piece: { ...e.piece, run: undefined } }));
  assert.deepEqual(Object.values(createWorld({ history: old }).pieces).map((p) => [p.name, p.box, "placed" in p]), [["cat", A, false], ["dog", A, false]]);
});

test("every event may name the set it belongs to, and nothing trips over it", () => {
  const s = setup();
  s.put("ann", "cat"); s.move("eve", "m1", { cat: B });
  const plain = s.world.events, set = plain.map((e, i) => ({ ...e, set: { id: "s", i, n: 2 } }));
  assert.deepEqual(createWorld({ history: set }).pieces, createWorld({ history: plain }).pieces);
  assert.deepEqual(createHistory(set).rows, createHistory(plain).rows);
});

test("bringing a version back brings its code back and leaves the piece where it lies now", () => {
  const s = setup();
  s.put("ann", "cat"); s.put("bob", "cat", { html: "bob's" }); s.move("eve", "m1", { cat: B });
  assert.equal(s.world.restore("ann", 1), "ok");
  assert.deepEqual([s.at("cat").html, s.at("cat").box, s.at("cat").placed], ["<b>cat</b>", B, 3]);
  s.world.land({ action: "remove", page: "home", target: "cat", author: "bob", prompt: "away", jobId: "r" });
  assert.equal(s.world.restore("ann", 1), "ok");
  assert.deepEqual(s.at("cat").box, B, "also where it lay last");
  assert.equal(s.world.restore("ann", 1, "shop"), "ok");
  assert.deepEqual(s.world.pieces["shop/cat"].box, A, "on another page it has never been moved");
});

test("a rollback and an undone takedown leave the layout alone too", () => {
  const s = setup();
  s.put("ann", "cat", { jobId: "good" }); s.put("bob", "cat", { html: "<script>for(;;);</script>", jobId: "hangs" }); s.move("eve", "m1", { cat: B });
  s.world.quarantineScript("hangs");
  assert.deepEqual([s.at("cat").jobId, s.at("cat").box], ["good", B]);
  s.world.takedown("good", "home"); s.world.allow("good");
  assert.deepEqual([s.at("cat").jobId, s.at("cat").box], ["good", B]);
});

test("whose piece was moved can take the whole move back, and the mover can do it again", () => {
  const s = setup();
  s.put("ann", "cat"); s.put("bob", "dog"); s.put("cid", "hat");
  s.move("eve", "m1", { cat: B, dog: C, hat: C });
  s.move("cid", "m2", { hat: B });
  assert.equal(s.world.restore("zoe", 4), "author");
  assert.equal(s.world.restore("ann", 4, "shop"), "rev", "a layout belongs to its page");
  assert.equal(s.world.restore("ann", 4), "ok");
  assert.deepEqual(s.boxes(), { cat: A, dog: A, hat: B }, "what has moved on since stays");
  const { author, undo, prompt, jobId } = s.last();
  assert.deepEqual([author, undo, prompt, jobId], ["ann", 4, undefined, undefined]);
  assert.equal(s.world.restore("ann", 4), "live");
  assert.equal(s.world.restore("eve", 4), "ok");
  assert.deepEqual([s.last().back, s.last().jobId, s.boxes()], [true, "m1", { cat: B, dog: C, hat: C }]);
  assert.equal(s.world.restore("eve", 4), "live");
});

test("a move that was taken down is put back, cannot be done again, and comes back if it is allowed", () => {
  const s = setup();
  s.put("ann", "cat"); s.put("bob", "dog"); s.move("eve", "m1", { cat: B, dog: B }); s.move("bob", "m2", { dog: C });
  assert.ok(s.world.takedown("m1", "home"));
  assert.deepEqual([s.boxes(), s.last().why], [{ cat: A, dog: C }, "takedown"]);
  assert.equal(s.world.restore("eve", 3), "down");
  assert.ok(s.history.rows.filter((row) => row.t === "move").every((row) => !/m1/.test(JSON.stringify(row))), "its prompt is gone from the list");
  s.world.allow("m1");
  assert.deepEqual(s.boxes(), { cat: B, dog: C });
  s.world.takedown("m1", "home");
  assert.deepEqual(s.boxes(), { cat: A, dog: C }, "and it can be taken down once more");
  s.move("bob", "m3", { cat: C });
  s.world.allow("m1");
  assert.deepEqual(s.boxes(), { cat: C, dog: C }, "where something has moved since, that stays");
});

// cat: A, then B by m1 (rev 3), then C by m2 (rev 4). dog: A, then B by m1.
function twoDeep() {
  const s = setup();
  s.put("ann", "cat"); s.put("bob", "dog"); s.move("eve", "m1", { cat: B, dog: B }); s.move("zoe", "m2", { cat: C });
  return s;
}

test("once a move is taken back, the one before it holds again and can be taken back too", () => {
  const s = twoDeep();
  assert.equal(s.world.restore("ann", 4), "ok");
  assert.deepEqual([s.at("cat").box, s.at("cat").placed, s.at("dog").placed], [B, 3, 3], "as it was before the second move");
  assert.deepEqual(s.history.takenFrom("ann", 2).map(({ rev, name }) => [rev, name]), [[3, "cat"]], "the first one is in effect again, and so is the note about it");
  assert.equal(s.world.restore("ann", 3), "ok");
  assert.deepEqual(s.boxes(), { cat: A, dog: A });
  assert.equal("placed" in s.at("cat"), false, "no move has put it there");
  assert.deepEqual(s.world.events.reduce(applyEvent, {}), s.world.pieces, "the log says it all");
});

test("a move that others have moved on from is taken back only where it still holds, and the rest once it does again", () => {
  const s = twoDeep();
  assert.equal(s.world.restore("bob", 3), "ok");
  assert.deepEqual(s.boxes(), { cat: C, dog: A });
  assert.equal(s.world.restore("ann", 4), "ok");
  assert.deepEqual([s.boxes(), s.at("cat").placed], [{ cat: B, dog: A }, 3]);
  assert.equal(s.world.restore("bob", 3), "ok");
  assert.deepEqual(s.boxes(), { cat: A, dog: A });
});

test("taking down an earlier move works after the later one was taken back, and allowing it brings back the very same move", () => {
  const s = twoDeep();
  s.world.restore("ann", 4);
  s.world.takedown("m1", "home");
  assert.deepEqual(s.boxes(), { cat: A, dog: A });
  s.world.allow("m1");
  assert.deepEqual([s.boxes(), s.at("cat").placed, s.at("dog").placed], [{ cat: B, dog: B }, 3, 3]);
  assert.equal(s.world.restore("ann", 3), "ok", "so whoever lost by it can take it back");
  assert.deepEqual(s.boxes(), { cat: A, dog: A });
});

test("nothing goes back to where a move that is down had put it", () => {
  const s = twoDeep();
  s.world.takedown("m1", "home");
  assert.deepEqual(s.boxes(), { cat: C, dog: A }, "what has moved on stays");
  s.world.restore("ann", 4);
  assert.deepEqual([s.boxes(), "placed" in s.at("cat")], [{ cat: A, dog: A }, false]);
});

test("a move back to the same spot is still a move of its own under the one that is taken down", () => {
  const s = setup();
  s.put("ann", "cat"); s.move("eve", "m1", { cat: B }); s.move("zoe", "m2", { cat: A });
  s.world.takedown("m1", "home");
  assert.equal(s.world.restore("ann", 3), "ok");
  assert.deepEqual([s.at("cat").box, "placed" in s.at("cat")], [A, false]);
  assert.deepEqual(s.history.takenFrom("ann", 0), [], "and nobody is told of it any more");
});

test("people are told who moved their piece, once for each piece, until it has gone somewhere else", () => {
  const s = setup();
  s.put("ann", "cat"); s.put("ann", "dog"); s.put("eve", "hat");
  s.move("eve", "m1", { cat: B, dog: B, hat: B });
  assert.deepEqual(s.history.takenFrom("ann", 3), [
    { rev: 4, t: "move", page: "home", name: "cat", prompt: "move m1" }, { rev: 4, t: "move", page: "home", name: "dog", prompt: "move m1" }]);
  assert.deepEqual(s.history.takenFrom("eve", 0), []);
  s.move("bob", "m2", { dog: C });
  assert.deepEqual(s.history.takenFrom("ann", 3).map(({ rev, name }) => [rev, name]), [[4, "cat"], [5, "dog"]]);
  s.world.restore("ann", 4);
  assert.deepEqual(s.history.takenFrom("ann", 3).map(({ rev, name }) => [rev, name]), [[5, "dog"]]);
  assert.deepEqual(s.history.takenFrom("eve", 0), [], "taking a move back takes nobody's work");
});

test("the list of changes has one line for a move, without boxes of others or private ids", () => {
  const s = setup();
  for (const name of ["cat", "dog", "hat"]) s.put("ann", name);
  s.move("eve", "m1", { cat: B }); s.move("eve", "m2", { cat: C, dog: C, hat: C }); s.world.restore("ann", 5);
  assert.deepEqual(s.history.rows.slice(3), [
    { rev: 4, t: "move", page: "home", name: "cat", box: B, prompt: "move m1", job: "m1", at: 4, n: 1 },
    { rev: 5, t: "move", page: "home", name: "*", box: FULL, prompt: "move m2", job: "m2", at: 5, n: 3, big: true },
    { rev: 6, t: "move", page: "home", name: "*", box: FULL, at: 7, n: 3, undo: 5 }]); // This clock moves whenever it is asked, and whoever takes back is asked about their day first.
});

test("any moment of the past has its own layout, and what was only moved is sent without its text", () => {
  const s = setup();
  s.put("ann", "cat"); s.put("ann", "dog"); s.move("eve", "m1", { cat: B });
  const boxesAt = (n) => s.history.page(n, "home").map((p) => p.box);
  assert.deepEqual([boxesAt(2), boxesAt(3)], [[A, A], [B, A]]);
  assert.deepEqual(s.history.page(3, "home", 2), [{ rev: 1, box: B, placed: 3 }, { rev: 2 }]);
  assert.deepEqual(s.history.page(2, "home", 3), [{ rev: 1, box: A }, { rev: 2 }]);
  assert.equal(s.history.page(3, "home")[0].placed, 3);
});

test("whoever holds a piece is told of a move by its box alone, whoever holds an older one gets both", () => {
  const s = setup(), long = "<p>a line</p>\n".repeat(50);
  s.put("ann", "cat", { html: long });
  const one = createVersion(s.at("cat"));
  s.move("eve", "m1", { cat: B });
  const two = createVersion(s.at("cat"));
  s.put("ann", "cat", { html: `${long}!`, box: B, jobId: "more" });
  const three = createVersion(s.at("cat"));
  assert.deepEqual([JSON.parse(two.since(one)), JSON.parse(two.since(two))], [{ rev: 1, box: B, placed: 2 }, { rev: 1 }]);
  const { from, delta, box, placed, rev } = JSON.parse(three.since(one));
  assert.deepEqual([from, Boolean(delta), box, placed, rev], [1, true, B, 2, 3]);
  assert.equal(shownPiece(s.at("cat")).placed, 2);
});

test("two people who move the same things back and forth are at it; moves of other things are not", () => {
  const s = setup();
  s.put("ann", "cat"); s.put("ann", "dog");
  s.move("bob", "m1", { cat: B }); s.move("eve", "m2", { cat: C }); s.move("bob", "m3", { cat: B });
  assert.deepEqual(s.history.rows.at(-1).tug, { round: 2, from: 4, against: "move m2" });
  s.move("eve", "m4", { dog: C });
  assert.equal(s.history.rows.at(-1).tug, undefined);
});

test("the next model is told what was moved, and never of a move that was taken back", () => {
  const s = setup();
  s.put("ann", "cat"); s.put("ann", "dog"); s.move("eve", "m1", { cat: B, dog: C }); s.world.restore("ann", 3);
  const past = (author, id) => pastOf({ events: s.world.events, failures: [], down: new Set(), author, id });
  assert.deepEqual(past("eve", "home/cat").visitor, [{ prompt: "move m1", mine: true, page: "home", name: "*", result: "moved cat, dog" }]);
  assert.deepEqual(past("ann", "home/cat").visitor.map((p) => p.prompt), ["make cat", "make dog"]);
  assert.deepEqual(past("eve", "home/cat").piece.map((p) => p.prompt), ["make cat"], "it is no request about this piece");
});

test("what somebody moved is among their works, and live as long as a piece lies where they put it", () => {
  const s = setup();
  s.put("ann", "cat"); s.move("eve", "m1", { cat: B }); s.move("eve", "m2", { cat: C });
  const works = () => s.history.works("eve");
  assert.deepEqual(works(), [{ page: "home", name: "*", live: 3, versions: [{ rev: 3, prompt: "move m2", at: 3 }, { rev: 2, prompt: "move m1", at: 2 }] }]);
  s.world.restore("eve", 2);
  assert.deepEqual([works()[0].live, works()[0].versions.length], [2, 2]);
  s.world.restore("ann", 4);
  assert.equal(works()[0].live, 3, "the move before it holds again");
  s.world.restore("ann", 3); s.world.restore("ann", 2);
  assert.equal(works()[0].live, null);
});

test("who moves things on a page has joined in on it, and a page has only so many of one maker", () => {
  const s = setup({ now: () => 0 });
  for (const page of ["one", "two", "three"]) s.put("ann", "cat", { page });
  assert.equal(s.world.refusal({ author: "ann", address: null }, "four"), "own-pages");
  s.move("bob", "m1", { cat: B }, { page: "one" });
  assert.equal(s.world.refusal({ author: "ann", address: null }, "four"), null);
});

test("a change that began before a move does not put the piece back, and still sets what it changed itself", async () => {
  const s = setup(), landing = createLanding({ world: s.world, fault: async () => null });
  s.put("ann", "cat", { html: "<b>1</b>\n<i>2</i>" });
  const base = s.at("cat"), signal = new AbortController().signal;
  const land = async (jobId, html, box) => {
    const patch = { action: "put", page: "home", target: "cat", box, html, code: "", notes: {}, author: "bob", prompt: jobId, jobId };
    return landing.land({ patch, base, signal, onMix() {} }, { last: true, put: ({ patch: done, ...landed }) => s.world.land({ ...done, ...landed }) });
  };
  s.move("eve", "m1", { cat: [40, 40, 20, 20] });
  await land("color", "<b>1</b>\n<i>red</i>", A);
  assert.deepEqual([s.at("cat").html, s.at("cat").box, s.at("cat").placed], ["<b>1</b>\n<i>red</i>", B, 2]);
  s.move("eve", "m2", { cat: [70, 40, 20, 20] });
  await land("wide", "<b>one</b>\n<i>2</i>", [0, 0, 60, 20]);
  assert.deepEqual([s.at("cat").html, s.at("cat").box], ["<b>one</b>\n<i>red</i>", [70, 40, 60, 20]], "code, place and size of three people");
});

test("the desk knows a move and names what it moved", () => {
  const s = setup();
  s.put("ann", "cat"); s.move("eve", "m1", { cat: B });
  const none = { of: (kind, id) => ({ kind, id, reports: [], ignored: false }), all: () => [] };
  const desk = createDesk({ world: s.world, kitchen: { find: () => null }, pack: { kept: () => null, down: [] }, data: { dataOf: () => [] }, reactions: {}, reports: none });
  const { page, text, html, pieces, moved } = desk.item("job", "m1");
  assert.deepEqual([page, text, html, pieces, moved], ["home", "move m1", null, [], ["cat"]]);
});
