import test from "node:test";
import assert from "node:assert/strict";
import { createSteady, STEADY_MS } from "../public/steady.js";

const v = (name, rev) => ({ name, rev });
function setup() {
  const clock = { t: 0 }, bad = new Set();
  const steady = createSteady({ now: () => clock.t, ok: (p) => !bad.has(p.rev) });
  const see = (...pieces) => { const { pieces: shown, wait } = steady("home", pieces); return [shown.map((p) => p.name + p.rev).join(), wait]; };
  return { clock, bad, steady, see };
}

test("a piece changes on screen at most once in two seconds, and then to its newest version", () => {
  const { clock, see } = setup();
  assert.deepEqual(see(v("a", 1)), ["a1", null]);
  clock.t = STEADY_MS;
  assert.deepEqual(see(v("a", 2)), ["a2", null], "the first change is shown at once");
  clock.t += 500;
  assert.deepEqual(see(v("a", 3), v("b", 4)), ["a2,b4", 1500], "each piece has its own time");
  clock.t += 500;
  assert.deepEqual(see(v("a", 5), v("b", 4)), ["a2,b4", 1000]);
  clock.t += 1000;
  assert.deepEqual(see(v("a", 5), v("b", 4)), ["a5,b4", null]);
});

test("leaving and coming back count as changes", () => {
  const { clock, see } = setup();
  see();
  see(v("a", 1));
  clock.t = 100;
  assert.deepEqual(see(), ["a1", STEADY_MS - 100]);
  clock.t = STEADY_MS;
  assert.deepEqual(see(), ["", null]);
  clock.t += 100;
  assert.deepEqual(see(v("a", 2)), ["", STEADY_MS - 100]);
  clock.t += STEADY_MS;
  assert.deepEqual(see(v("a", 2)), ["a2", null]);
});

test("a script that hung goes at once, and another page starts afresh", () => {
  const { bad, see, steady } = setup();
  see(v("a", 1), v("b", 2));
  bad.add(1);
  assert.deepEqual(see(v("a", 3), v("b", 2)), ["a3,b2", null]);
  bad.add(3);
  assert.deepEqual(see(v("a", 3), v("b", 2)), ["b2", null], "nothing that hung is ever shown");
  assert.deepEqual(steady("shop", [v("a", 9)]), { pieces: [v("a", 9)], wait: null });
});
