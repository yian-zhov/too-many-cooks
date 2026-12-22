// "Thrown back" is a bug where nobody could see it coming, not where the player meets a hole that is there to be seen.
import test from "node:test";
import assert from "node:assert/strict";
import { judgeEdit } from "../tools/eval-checks.mjs";
import { play } from "../tools/play.mjs";

const AIR = ".".repeat(60), GROUND = "#".repeat(60);
const put = (row, at, what) => row.slice(0, at) + what + row.slice(at + what.length);
const withHoles = [20, 33].reduce((row, at) => put(row, at, ".."), GROUND);
const FLAT = [...Array(5).fill(AIR), GROUND, GROUND], BLOCK = [...Array(4).fill(AIR), put(AIR, 11, "#"), GROUND, GROUND];
const HOLES = [...Array(5).fill(AIR), withHoles, withHoles], WALL = [...Array(5).fill(put(AIR, 40, "#")), GROUND, GROUND];

// The collision code is that of a real answer (r3-rewind #4, 2026-12-21). With `edge` 0 the corners on the right count as inside the
// block they only touch, as they did there, and the player is pushed into the floor. With 1 it is sound.
const level = (map, { edge = 1, more = "" } = {}) => `<script>
const TS = 16, lvl = ${JSON.stringify(map)}, rows = lvl.length, cols = lvl[0].length, flagX = (cols - 5) * TS;
const solid = lvl.map((row) => [...row].map((c) => c === "#")), enemies = [], keys = {}, player = { x: 24, y: 64, vx: 0, vy: 0, w: 12, h: 16, onGround: false };
const hit = (x, y) => Boolean(solid[Math.floor(y / TS)]?.[Math.floor(x / TS)]);
addEventListener("keydown", (e) => { keys[e.code] = true; });
addEventListener("keyup", (e) => { keys[e.code] = false; });
let n = 0;
const die = () => { Object.assign(player, { x: 24, y: 64, vx: 0, vy: 0 }); };
(function frame() {
  requestAnimationFrame(frame);
  const p = player, right = p.w - ${edge};
  n++; ${more}
  p.vx = (p.vx + (keys.ArrowRight ? 0.35 : 0)) * 0.86;
  if (keys.Space && p.onGround) p.vy = -4.3;
  p.vy = Math.min(6, p.vy + 0.22);
  p.x += p.vx;
  for (const dx of [p.x, p.x + right]) if (hit(dx, p.y + p.h - 1)) { p.x = Math.floor(dx / TS) * TS + (p.vx > 0 ? -p.w : TS); p.vx = 0; break; }
  p.y += p.vy; p.onGround = false;
  for (const dx of [p.x, p.x + right]) if (hit(dx, p.y + p.h)) { p.y = Math.floor((p.y + p.h) / TS) * TS - p.h; p.vy = 0; p.onGround = true; }
  for (const dx of [p.x, p.x + right]) if (hit(dx, p.y)) { p.y = (Math.floor(p.y / TS) + 1) * TS; p.vy = 0.5; }
  if (p.y > 160) die();
})();
</script>`;
const DIES = "if (n % 150 === 0) die();";
const steady = (before, after) => judgeEdit({ checks: ["steady"], was: {}, is: {}, before, after, relay: null, strays: [] });

test("whoever sinks into the floor beside a block is thrown back each time and never arrives", async () => {
  const [before, sunk, sound] = await Promise.all([level(FLAT, { more: DIES }), level(BLOCK, { edge: 0 }), level(BLOCK)].map(play));
  assert.ok(sunk.back > 10, JSON.stringify(sunk));
  assert.deepEqual([sunk.arrived, sound.arrived, sound.back], [0, 5, 0]);
  assert.equal(steady(before, sunk).verdict, "failed");
  assert.equal(steady(before, sound).verdict, "passed");
});

test("holes are known from the map, whether it is a table or a function", async () => {
  const table = level(HOLES), asFunction = table.replace("const solid =", "const ground =").replaceAll("solid[Math.floor(y / TS)]?.[Math.floor(x / TS)]", "solid(Math.floor(x / TS), Math.floor(y / TS))")
    .replace("let n = 0;", "let n = 0; function solid(cx, cy) { return cx < 0 || cx >= cols || Boolean(ground[cy]?.[cx]); }");
  for (const html of [table, asFunction]) {
    const { error, back, arrived } = await play(html);
    assert.deepEqual([error, back, arrived], [undefined, 0, 5]);
  }
});

test("a level that nobody can finish is no repair, even if nobody is thrown back in it", async () => {
  const [before, walled] = await Promise.all([level(FLAT, { more: DIES }), level(WALL)].map(play));
  assert.deepEqual([walled.back, walled.arrived], [0, 0]);
  const { verdict, notes } = steady(before, walled);
  assert.equal(verdict, "failed");
  assert.match(notes, /0 of 5 at the flag/);
});

test("three of five have to arrive, thrown back at most half as often", () => {
  const before = { back: 20, arrived: 0 };
  assert.deepEqual([[10, 3], [10, 2], [11, 5]].map(([back, arrived]) => steady(before, { back, arrived }).verdict), ["passed", "failed", "failed"]);
});

test("without a map or a flag in the code nobody can tell", async () => {
  const before = await play(level(FLAT, { more: DIES })), html = level(BLOCK);
  assert.ok(before.back > 10, JSON.stringify(before));
  for (const other of [html.replaceAll("solid", "stones"), html.replaceAll("flagX", "theEnd")]) {
    const after = await play(other);
    assert.deepEqual([after.error, after.back, after.arrived], [undefined, null, null]);
    assert.equal(steady(before, after).verdict, "unknown");
  }
});
