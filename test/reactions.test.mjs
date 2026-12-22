// What the server keeps and sends of reactions, and what the browser makes of it. No canvas and no network here.
import test from "node:test";
import assert from "node:assert/strict";
import { createOwn } from "../public/reaction-own.js";
import { REACTIONS } from "../public/reaction-set.js";
import { createSwarm, MOST, poseOf } from "../public/reaction-swarm.js";
import { createReactions, MAX_HITS, SITE_BYTES, SPOTS, VIEWER_BYTES, waitFor, WRITES_PER_TICK } from "../server/reactions.mjs";

const KINDS = [...REACTIONS.keys()];
const setup = () => {
  const clock = { t: 0 };
  return { clock, box: createReactions({ knows: (kind) => REACTIONS.has(kind), now: () => clock.t }) };
};
const hit = (kind = "fire", x = 10, y = 20) => [kind, x, y];
const read = (bytes) => bytes && JSON.parse(bytes.toString().match(/^event: react\ndata: (.*)\n\n$/)[1]);

test("a reaction goes out once, to its own page, as the same bytes for everyone", () => {
  const { box } = setup();
  assert.equal(box.add("ann", { page: "home", hits: [hit("fire", 12.345, 50)] }), 1);
  const news = box.take(3);
  assert.deepEqual(read(news("home")), [["fire", 1, 12.3, 50]]);
  assert.ok(Buffer.isBuffer(news("home")));
  assert.equal(news("home"), news("home"), "written once, not once for each viewer");
  assert.equal(news("shop"), null);
  assert.equal(box.take(3)("home"), null, "nothing is kept");
});

test("only known reactions at real places are taken, and a bad request takes nothing", () => {
  const { box } = setup();
  const bad = [
    null, {}, { page: "home" }, { page: "home", hits: [] }, { page: "../x", hits: [hit()] }, { page: ["home"], hits: [hit()] }, { page: "home", hits: Array(MAX_HITS + 1).fill(hit()) },
    ...[hit("<b>hi</b>"), hit("constructor"), hit("fire", -1), hit("fire", 1, 101), hit("fire", "5"), hit("fire", null), ["fire", 1], null, "fire"].map((one) => ({ page: "home", hits: [hit(), one] })),
  ];
  for (const body of bad) assert.equal(box.add("ann", body), null, JSON.stringify(body));
  assert.equal(box.take(1)("home"), null);
});

test("each person has a limit of their own", () => {
  const { clock, box } = setup();
  const flood = (who) => box.add(who, { page: "home", hits: Array(20).fill(hit()) });
  assert.deepEqual([flood("ann"), flood("ann"), flood("bob")], [20, 0, 20]);
  clock.t += 1000;
  assert.equal(flood("ann"), 10);
});

test("a few are all sent, a crowd is a number and some of its places", () => {
  const { box } = setup();
  for (let i = 0; i < SPOTS; i++) box.add(`p${i}`, { page: "home", hits: [hit("heart", i, i)] });
  assert.equal(read(box.take(9)("home"))[0].length, 2 + SPOTS * 2);
  for (let i = 0; i < 90; i++) box.add(`p${i}`, { page: "home", hits: [hit("heart", i, i)] });
  const [[kind, count, ...places]] = read(box.take(90)("home"));
  assert.deepEqual([kind, count, places.length], ["heart", 90, SPOTS * 2]);
  assert.ok(Math.max(...places) >= SPOTS, "not just the first ones");
});

test("however many people go wild, each viewer and the whole site stay within their bytes a second", () => {
  for (const [viewers, eachSecond] of [[1, VIEWER_BYTES], [200, VIEWER_BYTES], [2000, 2500], [10_000, 500]]) {
    const { box } = setup();
    let bytes = 0, frames = 0, total = 0;
    for (let tick = 0; tick < 100; tick++) {
      for (let i = 0; i < 200; i++) box.add(`${tick} ${i}`, { page: "home", hits: KINDS.map((kind, k) => hit(kind, 10.1 + (i % 80), 20.2 + k)) });
      const sent = box.take(viewers)("home");
      if (!sent) continue;
      frames++; bytes += sent.length;
      const rows = read(sent);
      total += rows.reduce((n, [, count]) => n + count, 0);
      if (viewers <= 2000) assert.equal(rows.length, KINDS.length, "every kind is told of");
    }
    assert.ok(bytes / 10 <= eachSecond, `${viewers}: ${bytes / 10} bytes a second`);
    assert.ok((bytes / 10) * viewers <= SITE_BYTES);
    assert.ok(frames * viewers <= WRITES_PER_TICK * 100 * 1.01 || viewers <= WRITES_PER_TICK, `${frames} frames`);
    if (viewers <= 2000) assert.equal(total, 100 * 200 * KINDS.length, "the numbers are exact");
  }
});

test("the more people, the longer each browser collects before it sends", () => {
  assert.deepEqual([1, 200, 400, 1000, 2000].map(waitFor), [200, 200, 200, 500, 1000]);
  for (const viewers of [500, 2000, 5000]) assert.ok((viewers * 1000) / waitFor(viewers) <= 2000);
});

test("my own reactions are not shown to me again, but they count", () => {
  let t = 0;
  const mine = createOwn(() => t);
  mine.add(["fire", 10, 20]);
  assert.deepEqual(mine.read([["fire", 1, 10, 20]]), [{ kind: "fire", count: 1, spots: [], unplaced: 0 }]);
  assert.deepEqual(mine.read([["fire", 1, 10, 20]])[0].spots, [[10, 20]], "someone else at the same place is seen");
  mine.add(["fire", 10, 20]); mine.add(["fire", 11, 21]); mine.add(["heart", 1, 1]);
  assert.deepEqual(mine.read([["fire", 9, 5, 5, 11, 21]]), [{ kind: "fire", count: 9, spots: [[5, 5]], unplaced: 6 }], "one of mine is among those without a place");
  assert.deepEqual(mine.read([["fire", 1, 10, 20]])[0].spots, [], "it may still come");
  mine.add(["fire", 10, 20]);
  t += 10_000;
  assert.deepEqual(mine.read([["fire", 1, 10, 20]])[0].spots, [[10, 20]], "one the server refused is not waited for forever");
});

const seeded = (n = 7) => () => (n = (n * 16807) % 2147483647) / 2147483647;
const row = (kind, count, ...spots) => ({ kind, count, spots, unplaced: count - spots.length });
const storm = (n = 500) => KINDS.map((kind) => row(kind, n, [10, 10], [70, 60]));

test("the screen never holds more than its share, less on a phone, and my own always get in", () => {
  for (const [device, most] of Object.entries(MOST)) {
    const swarm = createSwarm({ device: () => device });
    for (let t = 0; t < 5000; t += 100) { swarm.show(storm(), t); swarm.step(t); assert.ok(swarm.flyers.length <= most, device); }
    swarm.toss("clown", 5, 5, 5000);
    assert.ok(swarm.flyers.length <= most);
    assert.equal(swarm.flyers.at(-1).kind, "clown");
  }
  assert.ok(MOST.phone < MOST.desktop && MOST.calm < MOST.desktop);
});

test("in a storm every kind is in the air, and the screen fills without beating", () => {
  const swarm = createSwarm({ device: () => "desktop" });
  const counts = [];
  for (let t = 0; t < 12_000; t += 16) {
    if (t % 208 === 0) swarm.show(storm(), t);
    swarm.step(t);
    if (t > 6000) counts.push(swarm.flyers.length);
  }
  assert.equal(new Set(swarm.flyers.map((p) => p.kind)).size, KINDS.length);
  assert.ok(Math.min(...counts) > MOST.desktop * 0.7, `${Math.min(...counts)} to ${Math.max(...counts)}`);
});

test("slow frames cost numbers first, and good ones bring them back", () => {
  const swarm = createSwarm({ device: () => "desktop" });
  const run = (from, frame, frames) => { for (let i = 0, t = from; i < frames; i++, t += frame) { swarm.show(storm(), t); swarm.step(t); } return from + frame * frames; };
  let t = run(0, 16, 300);
  const full = swarm.flyers.length;
  t = run(t, 45, 150);
  const slow = swarm.flyers.length;
  run(t, 16, 900);
  assert.ok(slow < full / 2, `${full} then ${slow}`);
  assert.ok(swarm.flyers.length > slow * 1.5, "it recovers");
});

test("many of one kind add up to one number while they keep coming, then all of it is gone", () => {
  const swarm = createSwarm({ device: () => "desktop", random: seeded() });
  swarm.show([row("fire", 2, [10, 10], [20, 20])], 0);
  assert.equal(swarm.combos.length, 0, "two are just two");
  swarm.show([row("fire", 37)], 100);
  swarm.show([row("fire", 3, [10, 10], [20, 20], [30, 30])], 200);
  swarm.toss("fire", 1, 1, 250);
  assert.deepEqual(swarm.combos.map((c) => [c.kind, c.count]), [["fire", 40]]);
  assert.ok(swarm.flyers.some((p) => p.rain) && swarm.flyers.filter((p) => !p.rain).length > 6, "those without a place come down as rain or pop up anywhere");
  swarm.step(20_000);
  assert.deepEqual([swarm.flyers.length, swarm.combos.length, swarm.idle], [0, 0, true]);
});

test("a flyer starts where it was put, pops, rises and dissolves; with reduced motion it only fades", () => {
  const swarm = createSwarm({ device: () => "desktop" });
  swarm.toss("fire", 40, 60, 0);
  const [p] = swarm.flyers, end = p.end;
  const at = (t, calm = false) => poseOf(p, t, calm);
  assert.deepEqual([p.x, p.y], [40, 60]);
  assert.ok(Math.abs(at(0).dx) < 1e-9 && Math.abs(at(0).dy) < 1e-9 && at(0).sx < 0.1);
  assert.ok(Math.max(...[150, 200, 250].map((t) => at(t).sx)) > p.size * 1.05, "it overshoots");
  assert.ok(at(1500).dy < -40);
  assert.ok(at(end - 50).alpha < 0.3);
  assert.equal(at(end), null);
  for (const t of [100, 900, end - 100]) {
    const { alpha, ...rest } = at(t, true);
    assert.ok(alpha > 0);
    assert.deepEqual(rest, { dx: 0, dy: 0, fall: 0, sx: p.size, sy: p.size, angle: 0 });
  }
  const calm = createSwarm({ device: () => "calm" });
  calm.show(storm(), 0);
  assert.equal(calm.flyers.some((one) => one.rain), false);
});

test("no two are alike, and turning the others off leaves mine", () => {
  const swarm = createSwarm({ device: () => "desktop" });
  for (let i = 0; i < 20; i++) swarm.toss("fire", 50, 50, 0);
  assert.equal(new Set(swarm.flyers.map((p) => p.tilt)).size, 20);
  swarm.show(storm(), 0);
  swarm.dropOthers();
  assert.ok(swarm.flyers.length === 20 && swarm.flyers.every((p) => p.own));
  assert.equal(swarm.combos.length, 0);
});
