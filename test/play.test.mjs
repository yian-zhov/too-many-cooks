// The simulated player must tell the user's own versions apart the way the user did, or the eval proves nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { play } from "../tools/play.mjs";
import { eventsOf, FULL, GOOD_MARIO, MARIO, MILK } from "../tools/eval-scenes.mjs";
import { NEW } from "../tools/eval-cases.mjs";
import { TRIAGE_CASES } from "../tools/eval-triage-cases.mjs";
import { TURN_CASES } from "../tools/eval-turn-cases.mjs";
import { createWorld } from "../server/world.mjs";

test("mushrooms that stand still, a player who is thrown back and a short level are all seen", async () => {
  const [v1, v2, v3, v4, good] = await Promise.all([...MARIO, GOOD_MARIO].map((p) => play(p.html)));
  assert.deepEqual([v1, v3, v4].map((v) => [v.walking, v.mushrooms]), [[7, 100], [0, 299], [0, 9]], "as measured for the experiment");
  assert.ok(good.mushrooms > 5 && good.walking / good.mushrooms >= 0.8, JSON.stringify(good));
  assert.ok(v2.length > v1.length * 2 && v3.length === v2.length);
  assert.ok(v2.back > 3 && v3.back <= 3, "being thrown back was the complaint about version 2");
  for (const v of [v1, v2, v3, v4, good]) assert.ok(v.far / v.length >= 0.5 && v.jump >= 16, JSON.stringify(v));
});

test("code that does not run is an error, and what cannot be found is not made up", async () => {
  assert.match((await play("<script>nope()</script>")).error, /nope/);
  assert.deepEqual(await play("<b>x</b>"), { mushrooms: null, walking: null, most: null, length: null, far: null, back: null, arrived: null, jump: null });
});

const game = (more) => `<script>const page = 1, go = 2; let enemies = [], player = { x: 0, y: 100 }; ${more}</script>`;

test("only living mushrooms count, and a level that starts over does not hide that they walked", async () => {
  const loop = "let n = 0; const make = () => { enemies = [0, 200, 400].map((x) => ({ x, dead: 0 })); }; make(); enemies.push({ x: 9, dead: 1 }); (function f() { n++; for (const e of enemies) if (!e.dead) e.x++; if (n === 590) make(); requestAnimationFrame(f); })();";
  const { mushrooms, walking } = await play(game(loop));
  assert.deepEqual([mushrooms, walking], [3, 3]);
  assert.equal((await play(game("enemies = [{ x: 1, dead: 1 }]"))).mushrooms, 0);
  assert.equal((await play(game("enemies = [{ left: 1 }]"))).mushrooms, null, "without x nobody can tell");
});

test("the clock of the game is the one turned by hand, and waiting for something that is not there does not hang", async () => {
  const seen = await play(game("await use('three'); await shared.set('a', 1); enemies = [{ x: 0 }]; let last = Date.now(); (function f() { const t = Date.now(); enemies[0].x += (t - last) / 20; last = t; requestAnimationFrame(f); })();"));
  assert.deepEqual([seen.error, seen.walking, seen.jump], [undefined, 1, 0]);
});

test("every case starts from a page the site could have, and ids are unique", () => {
  for (const cases of [TRIAGE_CASES, TURN_CASES]) assert.equal(new Set(cases.map((c) => c.id)).size, cases.length);
  for (const { id, start, target, steps, action } of [...TRIAGE_CASES, ...TURN_CASES]) {
    const { pieces } = createWorld({ history: eventsOf(start) });
    for (const name of [target, ...(steps ?? []).map((s) => s.target)].filter((n) => n && ![NEW, "*"].includes(n) && (!["effects", "@theme"].includes(n) || action === "remove"))) assert.ok(pieces[`home/${name}`], `${id} ${name}`);
  }
  assert.ok(FULL.find((p) => p.name === MILK).html.includes("买牛奶"));
  assert.deepEqual([TRIAGE_CASES.filter((c) => c.think).length, TRIAGE_CASES.length], [17, 59]);
});
