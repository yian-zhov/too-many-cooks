// How it holds up: neighbors of a bad piece, many pieces at once, and what they cost.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LIMITS } from "../server/sandbox/limits.mjs";
import { withSandbox, wait, children, until, ECHO } from "./sandbox-kit.mjs";

const memoryMb = (pid) => Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))[1]) / 1024;

async function timeCalls(box, piece, count, gap = 20) {
  const times = [];
  for (let i = 0; i < count; i++) {
    const from = performance.now();
    assert.deepEqual(await box.call(piece, "echo", [i], "ann"), { ok: true, value: i });
    times.push(performance.now() - from);
    await wait(gap);
  }
  times.sort((a, b) => a - b);
  return { median: times[times.length >> 1], worst: times.at(-1) };
}
const show = ({ median, worst }) => `median ${median.toFixed(1)} ms, worst ${worst.toFixed(1)} ms`;

test("a neighbor that burns all the time it may barely slows the others", withSandbox(async ({ box, rooms, stops, t }) => {
  box.start("evil", `for (let i = 0; i < 8; i++) every(100, () => { shared.add("n", 1); const end = Date.now() + 30; while (Date.now() < end); })`, 1);
  box.start("good", ECHO, 1);
  await box.call("good", "echo", [1], "ann");
  const from = performance.now();
  const busy = await timeCalls(box, "good", 100);
  t.diagnostic(`with a neighbor that burns 30 ms a turn: ${show(busy)}`);
  assert.ok(busy.worst < 120);
  // Half of the budget is its share, on top of what it had saved up.
  const used = rooms.get("evil", "n") * 30, may = (performance.now() - from) / 4 + 200;
  t.diagnostic(`the neighbor used ${used} ms and may use about ${may.toFixed(0)} ms`);
  assert.ok(used < may * 1.3);
  assert.deepEqual(stops, []);
}));

test("a neighbor that hangs the whole child holds the others up only until it is stopped", withSandbox(async ({ box, stops, t }) => {
  box.start("good", ECHO, 1);
  await timeCalls(box, "good", 5);
  box.start("evil", `every(100, () => [].indexOf.call({ length: 2 ** 53 - 1 }, 1))`, 1);
  const hung = await timeCalls(box, "good", 60, 50);
  t.diagnostic(`while the child is killed three times: ${show(hung)}`);
  await until(() => stops.length === 1, "the stop");
  assert.ok(hung.worst < 1500);
  t.diagnostic(`after it was stopped: ${show(await timeCalls(box, "good", 50))}`);
}));

test("twenty pieces at once", withSandbox(async ({ box, rooms, stops, t }) => {
  box.start("warm", ECHO, 1);
  await box.call("warm", "echo", [1], "ann");
  const [pid] = children(), empty = memoryMb(pid);
  const from = performance.now();
  for (let i = 0; i < 20; i++) box.start(`p${i}`, `${ECHO}; every(100, () => shared.add("n", 1))`, 1);
  await until(() => Array.from({ length: 20 }, (_, i) => rooms.get(`p${i}`, "n")).every(Boolean), "all twenty");
  t.diagnostic(`20 started and through their first turn in ${(performance.now() - from).toFixed(0)} ms, 100 of it waiting for the clock`);
  t.diagnostic(`child: ${empty.toFixed(0)} MB with 1 piece, ${memoryMb(pid).toFixed(0)} MB with 21`);
  const ticks = () => Number(readFileSync(`/proc/${pid}/stat`, "utf8").split(" ").slice(13, 15).reduce((a, b) => Number(a) + Number(b), 0));
  const cpu = ticks(), own = process.cpuUsage();
  t.diagnostic(`calls among them: ${show(await timeCalls(box, "p3", 100))}`);
  const used = process.cpuUsage(own);
  t.diagnostic(`CPU over about 2 s with 200 turns a second: child ${(ticks() - cpu) * 10} ms, main ${((used.user + used.system) / 1000).toFixed(0)} ms`);
  assert.deepEqual(stops, []);
}));

test("as many pieces as there may be, all with full memory, stay under the cap", withSandbox(async ({ box, stops, t }) => {
  const count = LIMITS.pieces;
  for (let i = 0; i < count; i++) box.start(`p${i}`, `const all = []; try { for (;;) all.push(new Uint8Array(1 << 18).fill(1)); } catch {} all.pop(); ${ECHO}`, 1);
  for (let i = 0; i < count; i++) await box.call(`p${i}`, "echo", [1], "ann");
  const used = Math.max(...children().map(memoryMb));
  t.diagnostic(`child with ${count} full pieces: ${used.toFixed(0)} MB, stopped: ${stops.length}`);
  assert.ok(used < 700);
}));

test("versions and dry runs leave no memory behind", withSandbox(async ({ box, t }) => {
  const code = `const all = Array.from({ length: 20 }, () => new Uint8Array(1 << 18).fill(1)); ${ECHO}`;
  for (let i = 0; i < 100; i++) {
    box.start("p", code, i);
    assert.equal((await box.call("p", "echo", [i], "ann")).ok, true);
    assert.equal((await box.dryRun(code)).ok, true);
  }
  const used = children().map(memoryMb);
  t.diagnostic(`after 100 versions and 100 dry runs: ${used.map((n) => n.toFixed(0)).join(" and ")} MB`);
  assert.ok(Math.max(...used) < 480);
}));

test("too many pieces, and too many calls at once, are turned away", withSandbox(async ({ box, stops }) => {
  for (let i = 0; i <= LIMITS.pieces; i++) box.start(`p${i}`, ECHO, 1);
  assert.deepEqual(stops.map((s) => [s.piece, s.reason]), [[`p${LIMITS.pieces}`, "too-many"]]);
  const answers = await Promise.all(Array.from({ length: 200 }, (_, i) => box.call("p0", "echo", [i], "ann")));
  assert.ok(answers.some((a) => a.error === "busy"));
  assert.ok(answers.filter((a) => a.ok).length >= 50);
}));
