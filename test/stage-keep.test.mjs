// What a script keeps when somebody changes it: three-way merging, and what may be kept at all.
import test from "node:test";
import assert from "node:assert/strict";
import { createDice, createKeep, mergeKept } from "../public/stage-keep.js";

const realm = () => ({ Math: Object.create(Math, { random: { value: Math.random, writable: true, configurable: true } }), Date, performance: { now: () => performance.now() } });
// Runs `init` as one version, lets `play` change the value, then starts the next version with `then`.
function twice(init, play, then, win = realm()) {
  const dice = createDice(win), one = createKeep({ dice }), first = one.keep("it", () => init(win));
  play(first);
  const { kept, errors } = one.leave(true), two = createKeep({ dice, before: () => kept });
  return { value: two.keep("it", () => then(win)), errors, first, two };
}

test("what the source left alone stays, what it changed is new, what it took out goes and what it added is there", () => {
  const { value } = twice(() => ({ x: 40, speed: 1, old: 1, on: { sound: true, dark: false } }), (v) => { v.x = 300; v.speed = 1.5; v.on.sound = false; v.found = "key"; },
    () => ({ x: 40, speed: 3, lives: 3, on: { sound: true, dark: true } }));
  assert.deepEqual(value, { x: 300, speed: 3, lives: 3, on: { sound: false, dark: true }, found: "key" });
});

test("lists are merged item by item while they are equally long", () => {
  const foes = (speed, n = 2) => () => ({ foes: Array.from({ length: n }, (_, i) => ({ x: i, speed })) }), move = (v) => { for (const f of v.foes) f.x += 100; };
  assert.deepEqual(twice(foes(1), move, foes(2)).value, { foes: [{ x: 100, speed: 2 }, { x: 101, speed: 2 }] });
  assert.deepEqual(twice(foes(1), (v) => { v.foes.pop(); }, foes(1)).value, { foes: [{ x: 0, speed: 1 }] }, "shorter by itself, and the source is the same");
  assert.deepEqual(twice(foes(1), (v) => { v.foes.pop(); }, foes(2)).value, foes(2)());
  assert.deepEqual(twice(foes(1), move, foes(1, 3)).value, foes(1, 3)());
  assert.deepEqual(mergeKept({ a: [1] }, { a: { b: 1 } }, { a: [2] }), { a: [2] }, "of another kind");
  assert.deepEqual(mergeKept({ a: 1, b: 1 }, {}, { a: 1, b: 2 }), { b: 2 }, "what the script deleted stays deleted, unless it was changed");
});

test("dice and clock are the same for both first values, and are put back", () => {
  const win = realm(), { random } = win.Math, init = (more) => (w) => ({ dots: Array.from({ length: 5 }, () => w.Math.random()), since: w.Date.now(), day: new w.Date().getTime(), at: w.performance.now(), ...more });
  const { value, first } = twice(init(), (v) => { v.dots[0] = 9; v.since -= 5000; }, init({ size: 2 }), win);
  assert.deepEqual(value, { ...first, size: 2 });
  assert.ok(new Set(value.dots).size === 5 && value.day === value.since + 5000);
  assert.ok(win.Math.random === random && win.Date === Date);
  assert.throws(() => createKeep({ dice: createDice(win) }).keep("a", () => { throw new Error("mine"); }), /mine/);
  assert.ok(win.Math.random === random && win.Date === Date, "after an error, too");
});

test("only plain data can be kept, and the error says where the other thing is", () => {
  const { keep } = createKeep({ dice: createDice(realm()) });
  class Foe {}
  for (const [init, why] of [[() => ({ foes: [{}, { el: new Foe() }] }), /keep\("a"\)\.foes\[1\]\.el is an object of the kind Foe\. Only plain data/], [() => ({ f() {} }), /\.f is a function/], [() => [new Map()], /\[0\] is an object of the kind Map/],
    [() => ({ get x() { return 1; } }), /\.x is a getter/], [() => 3, /needs an object or a list/], [() => null, /needs an object or a list/], [() => ({ t: "x".repeat(200_001) }), /too big/], [{ x: 1 }, /needs a function/]]) assert.throws(() => keep("a", init), why);
  assert.throws(() => keep("", () => ({})), /needs a name/);
  assert.deepEqual(keep("a", () => ({ best: Infinity, none: undefined })), { best: Infinity, none: undefined }, "a name is free again after an error");
  assert.ok(keep("a", () => ({ other: 1 })) === keep("a"), "one name is one thing");
});

test("what went bad since is said and begins anew, and the rest is handed over", () => {
  const dice = createDice(realm()), one = createKeep({ dice }), game = one.keep("game", () => ({ x: 1 })), list = one.keep("list", () => []);
  Object.assign(game, { x: 2, el: new Map() });
  list.push({ text: "milk" });
  const { kept, errors } = one.leave(true);
  assert.match(errors.map((e) => e.message).join(), /^keep\("game"\)\.el is an object of the kind Map/);
  const two = createKeep({ dice, before: () => kept });
  assert.deepEqual([two.keep("game", () => ({ x: 1 })), two.keep("list", () => [])], [{ x: 1 }, [{ text: "milk" }]]);
  list.push("late");
  assert.equal(two.keep("list").length, 1, "the old script holds a thing of its own");
  two.keep("list").push("x".repeat(200_001));
  assert.match(two.leave(true).errors[0].message, /has grown too big/);
});

test("one thing at two places stays one thing, also in a circle", () => {
  const { value } = twice(() => ({ foes: [{ x: 1 }, { x: 2 }], target: null }), (v) => { v.target = v.foes[1]; v.foes[0].me = v.foes[0]; }, () => ({ foes: [{ x: 1 }, { x: 2 }], target: null, more: 1 }));
  assert.ok(value.target === value.foes[1] && value.foes[0].me === value.foes[0]);
});

test("a version that never got to its keep passes on what it was given, and one that did without it does not", () => {
  const kept = new Map([["it", { first: { n: 0 }, now: { n: 7 }, start: { seed: 1, at: { date: 0, now: 0 } } }]]), next = () => createKeep({ dice: createDice(realm()), before: () => kept });
  assert.deepEqual([...next().leave(false).kept.keys()], ["it"]);
  assert.deepEqual([...next().leave(true).kept.keys()], []);
});
