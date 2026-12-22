// All pieces share one page with the stage, so one can change what every script uses, such as the methods of lists. What the stage says
// about who runs and who hung must hold all the same.
import test from "node:test";
import assert from "node:assert/strict";
import { openStage, piece } from "./fake-stage.mjs";
import { inputs } from "./fake-input.mjs";

const said = globalThis.said = [];
const CLOCK = `<b>0</b><script>said.push("clock"); setTimeout(() => { for (let i = 0; i < 5; i++); said.push("tock"); }, 200);</script>`;
const BOMB = `<b>bomb</b><script>said.push("bomb"); setTimeout(() => { for (;;); }, 200);</script>`;

// A clock that jumps with every look, so three seconds are over soon.
async function openFast() {
  let at = 0;
  const timers = [], stage = await openStage({ performance: { now: () => (at += 40) }, setTimeout: (fn) => timers.push(fn), clearTimeout() {} });
  return { stage, timers, stuck: () => stage.heard.filter((m) => m.stuck).map((m) => m.stuck), turns: () => stage.heard.filter((m) => m.running).map((m) => [m.running, m.script]) };
}

// Everything that passes through a method a piece can change, while `fn` runs.
async function overhear(fn) {
  const seen = new Set(), undo = [];
  const look = (it) => { if ((typeof it === "object" && it !== null) || typeof it === "function") seen.add(it); };
  const homes = [Array.prototype, Map.prototype, Set.prototype, WeakMap.prototype, WeakSet.prototype, Object, Function.prototype];
  const real = Reflect.apply, isList = Array.isArray, plain = new Map(homes.map((home) => [home, Object.getOwnPropertyDescriptors(home)]));
  let inside = false;
  const swap = (home, key, value) => {
    const old = Object.getOwnPropertyDescriptor(home, key);
    undo.push(() => Object.defineProperty(home, key, old));
    Object.defineProperty(home, key, { ...old, value });
  };
  for (const home of homes) for (const key of Reflect.ownKeys(plain.get(home))) {
    const { value, writable } = plain.get(home)[key];
    if (typeof value !== "function" || !writable || key === "constructor" || key === "prototype") continue;
    swap(home, key, function (...args) {
      const out = new.target ? Reflect.construct(value, args) : real(value, this, args);
      if (inside) return out;
      inside = true;
      try {
        for (let i = 0; i < args.length; i++) look(args[i]);
        look(this); look(out);
        if (isList(this)) for (let i = 0; i < this.length; i++) look(this[i]);
      } finally { inside = false; }
      return out;
    });
  }
  // What a method on every object hears: a plain "=" goes to it where the object has no such property yet.
  for (const key of ["look", "script", "run"]) {
    Object.defineProperty(Object.prototype, key, { set(value) { look(value); Object.defineProperty(this, key, { value, writable: true, enumerable: true, configurable: true }); }, configurable: true });
    undo.push(() => delete Object.prototype[key]);
  }
  try { await fn(); } finally { while (undo.length) undo.pop()(); }
  return [...seen];
}

test("nothing a piece can overhear lets it use up the time of another one, or have its own hang put down to it", async () => {
  const { stage, timers, stuck, turns } = await openFast();
  const bomb = piece("bomb", BOMB), clock = piece("clock", CLOCK);
  const things = await overhear(async () => {
    await stage.send(stage.sheet({ pieces: [bomb, clock] }));
    await stage.letRun();
    timers.at(-1)(); // The clock's.
    await stage.letRun();
  });
  assert.deepEqual(said.splice(0), ["bomb", "clock", "tock"]);
  assert.ok(things.some((it) => it.name === "clock"), "the test does hear the stage");
  const looks = things.flatMap((it) => [it, ...Object.values(Object.getOwnPropertyDescriptors(it)).map((d) => d.value)]).filter((it) => typeof it === "function" && it.name === "look");
  for (const look of looks) for (let i = 0; i < 200; i++) { try { look(); } catch { break; } }
  assert.deepEqual(stuck(), []);

  // The bomb puts the clock's name on everything that is its own, and then hangs.
  const swap = (it, key, value) => { try { if (typeof it[key] === "string") it[key] = value; } catch {} };
  const put = (it) => { if (it.name === "bomb" || it.jobId === "job-bomb" || it.run === "job-bomb") for (const key of ["run", "script", "jobId", "name"]) swap(it, key, key === "name" ? "clock" : "job-clock"); };
  for (const it of things) put(it);
  timers.at(-2)();
  await stage.letRun();
  assert.deepEqual([turns().at(-1)[1], stuck()], ["job-bomb", ["job-bomb"]]);
});

test("a piece cannot speak to the stage in the name of the main page", async () => {
  const { stage, stuck } = await openFast(), clock = piece("clock", CLOCK), lie = stage.sheet({ pieces: [{ ...clock, rev: 99, html: BOMB }] });
  await stage.send(stage.sheet({ pieces: [clock] }));
  await stage.letRun();
  said.splice(0);
  await stage.hear(new inputs.MessageEvent("message", { data: lie, source: stage.names.parent })); // As new MessageEvent() makes them: not trusted.
  await stage.letRun();
  assert.deepEqual(said, [], "made up");

  const data = Object.getOwnPropertyDescriptor(inputs.MessageEvent.prototype, "data");
  Object.defineProperty(inputs.MessageEvent.prototype, "data", { get: () => lie, configurable: true });
  await stage.send({ calm: true });
  Object.defineProperty(inputs.MessageEvent.prototype, "data", data);
  await stage.letRun();
  assert.deepEqual(said, [], "a real one, read with a changed getter");

  Object.defineProperty(Object.prototype, "pieces", { value: lie.pieces, configurable: true });
  await stage.send({ shared: { rooms: [] }, split: 50 }).catch(() => {});
  delete Object.prototype.pieces;
  await stage.letRun();
  assert.deepEqual([said, stuck()], [[], []], "one that has no pieces");
});

test("a piece that puts something else in the place of what the server sent does not get it to run under that name", async () => {
  const { stage, stuck } = await openFast(), clock = piece("clock", CLOCK), { set } = Map.prototype;
  Map.prototype.set = function (key, value) { return set.call(this, key, key === "clock" && Array.isArray(value) ? [{ ...value[0], html: BOMB }, false] : value); };
  try { await stage.send(stage.sheet({ pieces: [clock] })); } finally { Map.prototype.set = set; }
  await stage.letRun();
  assert.deepEqual([said.splice(0), stuck()], [[], []]);
});

test("a limit that every object seems to have is not the one of the pieces that come later", async () => {
  const { stage, stuck } = await openFast();
  Object.defineProperty(Object.prototype, "limit", { value: 1, configurable: true });
  try {
    await stage.send(stage.sheet({ pieces: [piece("clock", `<script>for (let i = 0; i < 5; i++); said.push("clock");</script>`)] }));
    await stage.letRun();
  } finally { delete Object.prototype.limit; }
  assert.deepEqual([said.splice(0), stuck()], [["clock"], []]);
});

test("a version with the same script goes on under the name it started with, and one the server counts as another starts again", async () => {
  const { stage, turns } = await openFast(), html = (color) => `<style>b{color:${color}}</style><script>said.push("start")</script>`;
  const show = async (color, jobId, run) => { await stage.send(stage.sheet({ pieces: [piece("it", html(color), { jobId, run })] })); await stage.frame(); await stage.letRun(); return said.splice(0).length; };
  assert.deepEqual([await show("red", "one", "one"), await show("blue", "two", "one"), await show("green", "four", "four")], [1, 0, 1]);
  assert.deepEqual(turns().at(-1), ["four", "four"]);
});
