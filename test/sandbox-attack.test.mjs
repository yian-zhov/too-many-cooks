// Code that means harm. Every test also checks, through withSandbox, that this process never stood still.
import test from "node:test";
import assert from "node:assert/strict";
import { withSandbox, until, wait, children, ECHO } from "./sandbox-kit.mjs";
import { readAnswer } from "../server/sandbox/answer.mjs";

const LOOP = "for (;;);";
const NATIVE = "[].indexOf.call({ length: 2 ** 53 - 1 }, 1);"; // One native loop: the engine never looks at the clock.

const endings = {
  "endless loop at the top": [LOOP, "timeout"],
  "endless loop in every": [`every(100, () => { ${LOOP} })`, "timeout"],
  "endless loop in join": [`on("join", () => { ${LOOP} })`, "timeout"],
  "endless loop inside try and finally": [`every(100, () => { while (true) { try { ${LOOP} } catch {} finally { continue } } })`, "timeout"],
  "native loop the engine cannot interrupt": [`every(100, () => { ${NATIVE} })`, "timeout"],
  "slow regular expression": [`every(100, () => /^(a+)+$/.test("a".repeat(40) + "b"))`, "timeout"],
  "promise jobs without end": [`every(100, () => { const again = () => Promise.resolve().then(again); again(); })`, "timeout"],
  "async loop without end": [`every(100, async () => { for (;;) await null; })`, "timeout"],
  "getter without end in an answer to nobody": [`every(100, () => shared.set("a", { toJSON() { ${LOOP} } }))`, "timeout"],
  "memory bomb of small objects": [`const all = []; every(100, () => { for (;;) all.push({ a: 1 }); })`, /^(memory|timeout)$/],
  "memory bomb of big arrays": [`const all = []; every(100, () => { for (;;) all.push(new Uint8Array(1 << 20)); })`, "memory"],
  "memory bomb of long strings": [`let s = "x"; every(100, () => { for (;;) s += s; })`, /memory|error/],
};

for (const [name, [code, reason]] of Object.entries(endings)) {
  test(`${name}: stopped, and reported once`, withSandbox(async ({ box, stops, logs }) => {
    box.join("evil", "ann");
    box.start("good", ECHO, 1);
    await box.call("good", "echo", [1], "ann");
    const before = children();
    box.start("evil", code, 7);
    if (reason instanceof RegExp) await until(() => stops.length || logs.length >= 3, "an end");
    else await until(() => stops.length, "the stop", 15_000);
    if (stops.length) {
      const [{ piece, version, reason: why }] = stops;
      assert.deepEqual([piece, version], ["evil", 7]);
      if (reason instanceof RegExp) assert.match(why, reason); else assert.equal(why, reason);
      assert.deepEqual(await box.call("evil", "x", [], "ann"), { ok: false, error: "no such piece" });
    }
    assert.deepEqual(await box.call("good", "echo", [1], "ann"), { ok: true, value: 1 });
    await wait(200);
    assert.ok(stops.length <= 1);
    // Only a loop inside the engine's own native code costs the others their process.
    if (!code.includes(NATIVE)) assert.deepEqual(children(), before);
  }));
}

test("endless loop in handle: the caller is told, and the third time ends the piece", withSandbox(async ({ box, stops }) => {
  box.start("evil", `handle("hang", () => { ${LOOP} })`, 1);
  for (let i = 0; i < 3; i++) assert.deepEqual(await box.call("evil", "hang", [], "ann"), { ok: false, error: "timeout" });
  assert.equal(stops.length, 1);
  assert.equal(stops[0].reason, "timeout");
}));

const DEEP = {
  function: "function f() { f() } f()",
  json: `JSON.parse("[".repeat(1e6))`,
  stringify: "let a = []; for (let i = 0; i < 1e5; i++) a = [a]; JSON.stringify(a)",
  toString: "let a = []; for (let i = 0; i < 1e5; i++) a = [a]; String(a)",
  parser: `(0, eval)("(".repeat(1e5))`,
  regexp: `new RegExp("(?:".repeat(1e5))`,
  sort: "function g() { [2, 1].sort(g) } g()",
  proxy: "let p = {}; for (let i = 0; i < 2e4; i++) p = new Proxy(p, {}); p.x",
};
test("very deep recursion of every kind ends in an error, and only for that piece", withSandbox(async ({ box, stops, t }) => {
  box.start("good", ECHO, 1);
  for (const [name, code] of Object.entries(DEEP)) {
    box.start("evil", `handle("deep", () => { ${code}; return "survived"; })`, name);
    const answer = await box.call("evil", "deep", [], "ann");
    t.diagnostic(`${name}: ${JSON.stringify(answer).slice(0, 100)}`);
    assert.equal(answer.ok, false, name);
    assert.deepEqual(await box.call("good", "echo", [name], "ann"), { ok: true, value: name });
  }
  assert.deepEqual(stops, []);
}));

test("a flood of writes is cut off and slowed down", withSandbox(async ({ box, rooms, t }) => {
  box.start("good", ECHO, 1);
  box.start("evil", `for (let i = 0; i < 8; i++) every(1, () => { for (;;) shared.add("n", 1); })`, 1);
  await wait(2000);
  t.diagnostic(`${rooms.get("evil", "n") / 2} writes a second got through`);
  assert.ok(rooms.get("evil", "n") <= 100 * 8 * 10 * 2.2);
  const from = performance.now();
  assert.equal((await box.call("good", "echo", [1], "ann")).ok, true);
  assert.ok(performance.now() - from < 300);
}));

test("big values are refused before they are sent", withSandbox(async ({ box, rooms, logs }) => {
  box.start("evil", `handle("go", () => [shared.set("a", "x".repeat(1e6)), shared.set("k".repeat(65), 1), shared.set("", 1), shared.send("x".repeat(2000)), shared.add("a", "1"), shared.add("a", NaN)])`, 1);
  assert.deepEqual((await box.call("evil", "go", [], "ann")).value, [false, false, false, false, false, false]);
  assert.deepEqual(rooms.read("evil"), []);
  assert.ok(logs.length >= 5);
}));

test("a flood of log lines is cut", withSandbox(async ({ box, logs }) => {
  box.start("evil", `every(100, () => { for (let i = 0; i < 30; i++) log("x".repeat(1000)); })`, 1);
  await wait(1500);
  assert.ok(logs.length > 0 && logs.length <= 40, `${logs.length} lines`);
  assert.ok(logs.every((l) => l.text.length <= 300));
}));

test("code that breaks the tools it runs on only breaks itself", withSandbox(async ({ box, rooms, stops }) => {
  box.start("good", ECHO, 1);
  const evil = [
    `Object.prototype.toJSON = () => "x".repeat(1e6)`,
    `Array.prototype.toJSON = () => ({ ops: [["rm", 1, 2]] })`,
    `JSON.stringify = () => "[[[["; JSON.parse = () => { throw 1 }`,
    `Array.prototype.map = Array.prototype.push = () => { throw 1 }`,
    `Map.prototype.get = Map.prototype.entries = () => 5`,
    `Object.defineProperty(Object.prototype, "ops", { get() { return [["set", "x".repeat(1e5), 5]] } })`,
    `Promise.prototype.then = () => { throw 1 }`,
    `Object.defineProperty(Array.prototype, 0, { set() { throw 1 }, get() { return "hi" } })`,
  ];
  for (const [i, code] of evil.entries()) {
    box.start("evil", `${code}; handle("x", () => 1); every(100, () => shared.set("a", 1));`, i);
    await box.call("evil", "x", [], "ann");
    await wait(150);
    assert.deepEqual(await box.call("good", "echo", [i], "ann"), { ok: true, value: i });
  }
  for (const [key] of rooms.read("evil")) assert.equal(key, "a");
  assert.ok(stops.every((s) => s.piece === "evil"));
}));

test("whatever a run hands back is checked before it is used", () => {
  const good = { ops: [["set", "a", "1"]], lines: ["hi"], errors: [], timers: [[1, 100]], names: ["x"], people: false };
  const read = (change) => readAnswer(JSON.stringify({ out: JSON.stringify({ ...good, ...change }) }));
  assert.deepEqual(read({ reply: { json: "[1]" } }), { ...good, reply: { ok: true, value: [1] } });
  const bad = [
    { ops: undefined }, { ops: {} }, { ops: Array(101).fill(good.ops[0]) }, { ops: [["rm", "a", "1"]] }, { ops: [["set", "a"]] }, { ops: [["set", "k".repeat(65), "1"]] },
    { ops: [["set", 1, "1"]] }, { ops: [["set", "a", 1]] }, { ops: [["set", "a", "x".repeat(9000)]] }, { lines: [5] }, { lines: ["x".repeat(301)] }, { lines: Array(21).fill("") },
    { errors: "no" }, { timers: Array(9).fill([1, 100]) }, { timers: [[1, 5]] }, { timers: [[1, 1e12]] }, { timers: [["1", 100]] }, { names: Array(51).fill("x") }, { names: [null] },
    { people: 1 }, { reply: 5 }, { reply: { json: "{" } }, { reply: { json: "1".repeat(9000) } }, { reply: { error: {} } },
  ];
  for (const change of bad) assert.deepEqual(read(change), { fail: "bad-output" }, JSON.stringify(change).slice(0, 80));
  for (const text of ["", "null", "5", "{}", `{"out":5}`, `{"out":"null"}`, `{"fail":{}}`]) assert.deepEqual(readAnswer(text), { fail: "bad-output" }, text);
});

test("a timer too long for Node, which would fire at once, is not accepted", withSandbox(async ({ box, stops }) => {
  const warnings = [];
  const hear = (w) => warnings.push(w.name);
  process.on("warning", hear);
  box.start("far", `every(1e15, () => {}); ${ECHO}`, 1);
  assert.equal((await box.call("far", "echo", [1], "ann")).ok, true);
  box.start("evil", "Math.min = () => 1e12; every(1000, () => {})", 1);
  await wait(300);
  process.off("warning", hear);
  assert.deepEqual(warnings, []);
  assert.deepEqual(stops.map((s) => [s.piece, s.reason]), [["evil", "bad-output"]]);
}));
