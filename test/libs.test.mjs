// The real library files, loaded the way the stage loads them, and what each piece gets of them.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { createLibrary, LIBS } from "../public/libs.js";
import { createLibs, FIT } from "../public/stage-libs.js";
import { createSlots, countContexts } from "../public/stage-slots.js";

const text = (path) => readFile(new URL(`../public${path}`, import.meta.url), "utf8");

test("the README names every library file with its version and its real SHA-256", async () => {
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
  for (const file of Object.values(LIBS).flat()) {
    const hash = createHash("sha256").update(await text(`/lib/${file}`)).digest("hex");
    assert.ok(readme.includes(hash), file);
    assert.ok(readme.includes(file), file);
  }
});

test("three finds its other half under the name we replace", async () => {
  const main = await text(`/lib/${LIBS.three[1]}`);
  assert.deepEqual([...new Set(main.match(/from\s*['"][^'"]+['"]/g))], ["from './three.core.js'"]);
  assert.equal(/\bimport\s*\(/.test(main), false);
});

test("the shell fetches a library once, tries again after a failure, and refuses other names", async () => {
  const asked = [];
  let down = true;
  const open = createLibrary(async (path) => { asked.push(path); if (down) throw new Error("offline"); return path; });
  assert.deepEqual(await open("matter"), { lib: "matter", error: "offline" });
  down = false;
  await open("matter");
  assert.deepEqual(await open("matter"), { lib: "matter", texts: ["/lib/matter-js-0.20.0/matter.min.js"] });
  assert.equal(asked.length, 2);
  for (const name of ["constructor", "../shell.js", 7, ["three"]]) assert.match((await open(name)).error, /^there is no/);
  assert.equal(asked.length, 2);
});

test("many pieces share one copy, and a failed one can be asked for again", async () => {
  const said = [];
  const libs = createLibs({ say: (m) => said.push(m.lib), read: { matter: async ([t]) => ({ t }) } });
  const [a, b] = [libs.open("matter"), libs.open("matter")];
  libs.take({ lib: "matter", texts: ["x"] });
  assert.equal(await a, await b);
  assert.deepEqual(said, ["matter"]);
  const bad = libs.open("jquery");
  libs.take({ lib: "jquery", error: "there is no" });
  await assert.rejects(bad, /there is no/);
  libs.open("jquery").catch(() => {});
  assert.deepEqual(said, ["matter", "jquery", "jquery"]);
});

test("physics loads without leaving a name behind, and its runner stops with the piece", async () => {
  const frames = new Map();
  let id = 0;
  globalThis.window = { requestAnimationFrame: (fn) => { frames.set(++id, fn); return id; }, cancelAnimationFrame: (n) => frames.delete(n) };
  const libs = createLibs({ say() {} }), loading = libs.open("matter");
  libs.take({ lib: "matter", texts: [await text(`/lib/${LIBS.matter[0]}`)] });
  const stops = [], Matter = FIT.matter(await loading, { stops });
  assert.equal(globalThis.Matter, undefined);
  const engine = Matter.Engine.create(), ball = Matter.Bodies.circle(0, 0, 5);
  Matter.Composite.add(engine.world, ball);
  Matter.Runner.run(Matter.Runner.create(), engine);
  for (let t = 16; t < 400; t += 16) { const now = [...frames.values()]; frames.clear(); now.forEach((fn) => fn(t)); }
  assert.ok(ball.position.y > 1, "it falls");
  assert.equal(frames.size, 1);
  stops.forEach((stop) => stop());
  assert.equal(frames.size, 0);
  delete globalThis.window;
});

test("anime's animations stop and are undone with the piece", async () => {
  const anime = await import(`../public/lib/${LIBS.anime[0]}`);
  const stops = [], { animate, stagger, utils } = FIT.anime(anime, { stops, root: {} });
  const it = { x: 0 };
  const running = animate(it, { x: 100, duration: 5000 });
  running.seek(2500);
  assert.ok(it.x > 0);
  assert.equal(typeof stagger(10), "function");
  assert.equal(utils.clamp(12, 0, 10), 10);
  stops.forEach((stop) => stop());
  assert.equal(it.x, 0);
  await sleep(30);
  assert.equal(it.x, 0);
});

test("a renderer of three is made on the piece's canvas and let go with the piece", () => {
  const log = [];
  class Renderer { constructor(o) { this.o = o; } setAnimationLoop(fn) { log.push(["loop", fn]); } dispose() { log.push("disposed"); } }
  const stops = [], THREE = FIT.three({ WebGLRenderer: Renderer, Scene: 1 }, { stops, newCanvas: () => "made" });
  assert.equal(new THREE.WebGLRenderer().o.canvas, "made");
  assert.deepEqual(new THREE.WebGLRenderer({ canvas: "own", alpha: true }).o, { canvas: "own", alpha: true });
  assert.equal(THREE.Scene, 1);
  stops.forEach((stop) => stop());
  assert.deepEqual(log, [["loop", null], "disposed", ["loop", null], "disposed"]);
});

function slotsFor(max) {
  let time = 0;
  const timers = [], frozen = [], revived = [];
  const slots = createSlots({ max, each: 2, now: () => time, later: (fn, ms) => timers.push([time + ms, fn]), freeze: (o) => frozen.push(o), revive: (o) => { revived.push(o); return `${o}'`; } });
  const pass = async (ms) => { time += ms; for (const one of timers.filter(([at]) => at <= time)) { timers.splice(timers.indexOf(one), 1); one[1](); } await null; };
  return { slots, frozen, revived, pass };
}

test("more 3D pieces than slots: the oldest is seen first, then becomes a picture, and comes back when there is room", async () => {
  const { slots, frozen, revived, pass } = slotsFor(2), got = [];
  for (const o of ["a", "b", "c", "d"]) slots.reserve(o).then(() => got.push(o));
  await pass(0);
  assert.deepEqual([got, frozen], [["a", "b"], []]);
  await pass(1000);
  await pass(0);
  assert.deepEqual([got, frozen], [["a", "b", "c", "d"], ["a", "b"]]);
  slots.leave("d");
  slots.serve();
  assert.deepEqual(revived, ["a"]);
  slots.serve();
  assert.deepEqual(revived, ["a"], "and nobody is pushed out for it");
  slots.wake("b");
  assert.deepEqual([frozen, revived], [["a", "b", "c"], ["a", "b"]], "a touch brings one back in place of the oldest");
});

test("raw WebGL gets a slot at once, a piece has a limit, and 2D canvases do not count", () => {
  const { slots, frozen } = slotsFor(2), warn = console.warn;
  console.warn = () => {};
  class Canvas { constructor(owner) { this.owner = owner && { name: owner }; } getContext(kind, o) { return { kind, ...o }; } }
  class Offscreen { getContext(kind) { return kind; } }
  const kept = [], people = { a: { name: "a" }, b: { name: "b" } };
  countContexts({ Canvas, Offscreen, slots, ownerOf: (c) => people[c.owner?.name], keep: (o) => kept.push(o.name) });
  const [first, second] = [new Canvas("a"), new Canvas("a")];
  assert.equal(first.getContext("webgl2", { alpha: false }).preserveDrawingBuffer, true);
  assert.ok(first.getContext("webgl2") && second.getContext("webgl"));
  assert.equal(new Canvas("a").getContext("webgl"), null);
  assert.ok(new Canvas("a").getContext("2d"));
  assert.equal(new Canvas().getContext("webgl"), null);
  assert.deepEqual([new Offscreen().getContext("webgl2"), new Offscreen().getContext("2d")], [null, "2d"]);
  assert.ok(new Canvas("b").getContext("webgl"));
  assert.deepEqual([kept, frozen], [["a", "a", "b"], [people.a]]);
  console.warn = warn;
});
