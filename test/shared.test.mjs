import test from "node:test";
import assert from "node:assert/strict";
import { createShared, LIMITS } from "../server/shared.mjs";
import { applyFrame } from "../public/shared-hub.js";

const j = JSON.stringify;
let jobs = 0;
const setup = (saved) => {
  const clock = { t: 1000 };
  const data = createShared({ now: () => clock.t, saved });
  return { clock, data, on: (...ids) => ids.forEach((id) => data.apply({ t: "put", piece: { page: id.split("/")[0], name: id.split("/")[1], jobId: `${id} ${++jobs}` } })) };
};
const frame = (news) => JSON.parse(`{${news.text}}`);
const plain = (rooms) => Object.fromEntries([...rooms].filter(([, r]) => r.size).map(([p, r]) => [p.slice(2), Object.fromEntries([...r].sort())]));
const whole = (data) => plain(applyFrame(new Map(), frame(data.since(-1, "p"))).rooms);

test("add is atomic, so two scorers never overwrite each other", () => {
  const { data } = setup();
  for (let i = 0; i < 10; i++) for (const who of ["ann", "bob"]) assert.equal(data.write(who, ["p/score", "add", "total", "1"]), true);
  assert.deepEqual(whole(data), { score: { total: 20 } });
  data.write("ann", ["p/score", "set", "name", j("x")]);
  assert.equal(data.write("ann", ["p/score", "add", "name", "1"]), "not a number");
  assert.equal(data.write("ann", ["p/score", "add", "total", j("1")]), "not a number");
});

test("push keeps the newest items and never outgrows a value", () => {
  const { data, clock } = setup();
  const push = (item) => { clock.t += 1000; return data.write("ann", ["p/guestbook", "push", "notes", j(item)]); };
  for (let i = 0; i < LIMITS.items + 5; i++) assert.equal(push(i), true);
  const notes = whole(data).guestbook.notes;
  assert.equal(notes.length, LIMITS.items);
  assert.equal(notes.at(-1), LIMITS.items + 4);
  for (let i = 0; i < 20; i++) assert.equal(push("x".repeat(1000)), true);
  assert.ok(j(whole(data).guestbook.notes).length <= LIMITS.value);
  assert.equal(push("x".repeat(LIMITS.value)), "value too big");
});

test("data is kept apart by piece, and goes when the piece goes", () => {
  const { data, on } = setup();
  on("p/a", "p/b", "p/c");
  data.write("ann", ["p/a", "set", "k", "1"]);
  data.write("ann", ["p/b", "set", "k", "2"]);
  data.write("ann", ["p/c", "set", "k", "3"]);
  data.apply({ t: "put", piece: { page: "p", name: "a", jobId: "a2" } });
  assert.deepEqual(whole(data), { a: { k: 1 }, b: { k: 2 }, c: { k: 3 } });
  data.apply({ t: "remove", page: "p", name: "a" });
  assert.deepEqual(whole(data), { b: { k: 2 }, c: { k: 3 } });
  data.apply({ t: "wipe", page: "p" });
  assert.deepEqual(whole(data), {});
  assert.deepEqual(data.save().entries, []);
});

test("every limit refuses with a reason and changes nothing", () => {
  const { data, clock } = setup();
  const write = (...op) => { clock.t += 1000; return data.write("ann", op); };
  const big = j("x".repeat(LIMITS.value - 2));
  assert.equal(write("p/p", "set", "k", j("x".repeat(LIMITS.value))), "value too big");
  assert.equal(write("p/p", "set", "字", j("字".repeat(LIMITS.value / 2))), "value too big");
  assert.equal(write("p/p", "set", "k".repeat(LIMITS.key + 1), "1"), "bad key");
  assert.equal(write("p/p", "set", "", "1"), "bad key");
  assert.equal(write("p/p", "set", "k", "{oops"), "bad value");
  assert.equal(write("p/p", "set", "k", { not: "text" }), "bad value");
  assert.equal(write("p/p", "eval", "k", "1"), "unknown request");
  assert.equal(data.write("ann", "nonsense"), "unknown request");
  assert.equal(write("p/p", "send", "", j("x".repeat(LIMITS.message))), "message too big");
  assert.deepEqual(data.save().entries, []);
  for (let i = 0; i < LIMITS.keys; i++) assert.equal(write("p/p", "set", `k${i}`, "1"), true);
  assert.equal(write("p/p", "set", "one more", "1"), "too many keys");
  assert.equal(write("p/p", "set", "k0", "2"), true);
  assert.equal(write("p/p", "set", "k0", "null"), true);
  assert.equal(write("p/p", "set", "one more", "1"), true);
  const answers = Array.from({ length: 200 }, (_, i) => write(`q${Math.floor(i / 10)}/p`, "set", `k${i % 10}`, big));
  assert.ok(answers.includes("piece is full"));
  assert.ok(answers.includes("site is full"));
  assert.ok(data.save().entries.reduce((n, [, key, json]) => n + key.length + json.length, 0) <= LIMITS.total);
});

test("no page fills up the space of all the others, and home has a part that is only its own", () => {
  const { data } = setup();
  const big = j("x".repeat(LIMITS.value - 100)), fill = (piece) => data.serverWrite(piece, Array.from({ length: 8 }, (_, i) => ["set", `k${i}`, big]));
  assert.ok(fill("a/one").every((answer) => answer === true));
  assert.equal(fill("a/two").at(-1), "page is full");
  assert.equal(data.serverWrite("a/one", [["set", "k0", "1"]])[0], true, "it can still shrink");
  assert.ok(fill("b/one").every((answer) => answer === true), "another page has its own share");
  for (let i = 0; i < 20; i++) fill(`p${i}/one`);
  assert.equal(fill("late/one")[0], "site is full");
  assert.ok([1, 2, 3].flatMap((i) => fill(`home/${i}`)).filter((answer) => answer === true).length * LIMITS.value > LIMITS.home * 0.9);
  assert.equal(fill("home/4").at(-1), "page is full");
});

test("one person's flood is cut off without touching anyone else", () => {
  const { data, clock } = setup();
  const flood = Array.from({ length: 500 }, () => data.write("ann", ["p/p", "add", "n", "1"]));
  assert.equal(flood.filter((a) => a === true).length, LIMITS.burst);
  assert.equal(flood.at(-1), "too fast");
  assert.equal(data.write("bob", ["p/p", "add", "n", "1"]), true);
  clock.t += 1000;
  const later = Array.from({ length: 500 }, () => data.write("ann", ["p/p", "add", "n", "1"]));
  assert.equal(later.filter((a) => a === true).length, LIMITS.perSecond);
});

test("messages are handed out once and stop at the budget of one tick", () => {
  const { data } = setup();
  const msg = j("x".repeat(500));
  const answers = Array.from({ length: 30 }, (_, i) => data.write(`v${i}`, ["p/game", "send", "", msg]));
  assert.ok(answers.includes("busy"));
  const text = data.takeMessages().get("p");
  assert.ok(text.length <= LIMITS.messagesPerTick + 2 * LIMITS.message);
  assert.deepEqual(JSON.parse(`{${text}}`).say[0], ["p/game", "x".repeat(500)]);
  assert.equal(data.takeMessages().size, 0);
  assert.equal(data.write("late", ["p/game", "send", "", msg]), true);
  assert.deepEqual(data.save().entries, []);
});

test("a message over a tiny budget is paid back over the next ticks", () => {
  const { data } = setup();
  let taken = 0;
  data.takeMessages(50);
  for (let i = 0; i < 100; i++) {
    if (data.write(`v${i}`, ["p/game", "send", "", j("x".repeat(500))]) === true) taken++;
    data.takeMessages(50);
  }
  assert.ok(taken >= 9 && taken <= 11, `${taken} messages of 500 bytes in 100 ticks of 50`);
});

test("a viewer who skips frames and gets small helpings still ends up with the exact state", () => {
  const { data, clock, on } = setup();
  let seed = 7;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const viewers = [{ v: -1, rooms: new Map(), every: 1 }, { v: -1, rooms: new Map(), every: 17 }];
  const catchUp = (one, limit) => {
    const news = data.since(one.v, "p", limit);
    if (!news) return false;
    Object.assign(one, { v: news.v, rooms: applyFrame(one.rooms, frame(news)).rooms });
    return true;
  };
  for (let i = 0; i < 4000; i++) {
    clock.t += 1000;
    const [piece, key] = [`p/p${rnd(4)}`, `k${rnd(12)}`];
    on(piece);
    const roll = rnd(100);
    if (roll < 2) data.apply({ t: "wipe", page: "p" });
    else if (roll < 6) data.apply({ t: "remove", page: "p", name: piece.slice(2) });
    else if (roll < 25) data.write("ann", [piece, "set", key, "null"]);
    else data.write("ann", [piece, "set", key, j("v".repeat(rnd(60)))]);
    for (const one of viewers) if (i % one.every === 0) catchUp(one, 40);
  }
  for (const one of viewers) {
    while (catchUp(one, 40));
    assert.deepEqual(plain(one.rooms), whole(data));
  }
});

test("a helping stays near its size however much has changed", () => {
  const { data, clock } = setup();
  for (let i = 0; i < 100; i++) { clock.t += 1000; data.write("ann", ["p/p", "set", `k${i}`, j("x".repeat(500))]); }
  const news = data.since(0, "p", 4096);
  assert.ok(news.size >= 4096 && news.size <= 4096 + LIMITS.value);
  assert.equal(data.since(data.rev, "p", 4096), null);
});

test("saved data comes back after a restart", () => {
  const { data } = setup();
  data.write("ann", ["p/guestbook", "push", "notes", j({ text: "你好" })]);
  data.write("ann", ["p/score", "add", "ann", "3"]);
  const again = setup(JSON.parse(j(data.save()))).data;
  assert.deepEqual(whole(again), whole(data));
  assert.equal(again.write("bob", ["p/score", "add", "ann", "1"]), true);
  assert.equal(whole(again).score.ann, 4);
});

test("a viewer gets the data and the messages of their own page only, and a wipe elsewhere leaves it alone", () => {
  const { data, on } = setup();
  on("home/game", "shop/game");
  for (const id of ["home/game", "shop/game"]) { data.write("ann", [id, "set", "k", j(id)]); data.write("ann", [id, "send", "", j(id)]); }
  assert.deepEqual(frame(data.since(-1, "shop")).set, [["shop/game", "k", "shop/game"]]);
  const say = data.takeMessages();
  assert.deepEqual([...say.keys()].sort(), ["home", "shop"]);
  assert.deepEqual(JSON.parse(`{${say.get("shop")}}`).say, [["shop/game", "shop/game"]]);
  const from = data.rev;
  data.apply({ t: "wipe", page: "home" });
  assert.equal(frame(data.since(from, "home")).rooms.length, 0);
  assert.deepEqual(frame(data.since(from, "shop")).rooms, ["shop/game"]);
  const later = data.rev;
  data.write("ann", ["shop/game", "set", "k", "2"]);
  assert.deepEqual(data.since(later, "home"), { v: data.rev, size: 0, text: "" });
});

test("only server code writes keys that start with _, and it is held to the sizes but not to one person's pace", () => {
  const { data, on } = setup();
  on("p/quiz");
  for (const op of ["set", "add", "push"]) assert.match(data.write("ann", ["p/quiz", op, "_round", "1"]), /only server code/);
  assert.deepEqual(data.serverWrite("p/quiz", [["set", "_round", "1"], ["add", "_round", "2"], ["push", "list", j("a")], ["set", "gone", "1"], ["set", "gone", "null"], ["send", "", j("go")]]), Array(6).fill(true));
  assert.deepEqual(data.read("p/quiz"), [["_round", "3"], ["list", `["a"]`]]);
  assert.deepEqual(data.read("p/nothing"), []);
  assert.deepEqual(data.serverWrite("p/quiz", Array.from({ length: 150 }, () => ["add", "n", "1"])).filter((a) => a !== true), []);
  assert.deepEqual(data.serverWrite("p/quiz", [["set", "big", j("x".repeat(LIMITS.value))], ["add", "list", "1"], ["drop", "n", "1"]]), ["value too big", "not a number", "unknown request"]);
  const fill = data.serverWrite("p/quiz", Array.from({ length: 20 }, (_, i) => ["set", `f${i}`, j("x".repeat(LIMITS.value - 2))]));
  assert.equal(fill.at(-1), "piece is full");
  data.apply({ t: "remove", page: "p", name: "quiz" });
  assert.deepEqual(data.read("p/quiz"), []);
});
