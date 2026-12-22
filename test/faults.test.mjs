import test from "node:test";
import assert from "node:assert/strict";
import { createFaults, FAULTS_EACH, FAULT_CHARS } from "../server/faults.mjs";

test("an author's browser reports what a live piece threw: a few, short, each once", () => {
  let pieces = { "home/cat": { run: "j1" }, "home/dog": { run: "j2" } };
  const faults = createFaults({ pieces: () => pieces, authorOf: (job) => ({ j1: "ann", j2: "bob", j9: "ann" })[job] });
  assert.equal(faults.add("ann", "j1", "x is not defined"), true);
  faults.add("ann", "j1", "x is not defined");
  for (const [who, job, text] of [["bob", "j1", "his words"], ["ann", "j9", "gone"], ["ann", "constructor", "x"], ["ann", "j1", 5], ["ann", "j1", " "]]) assert.equal(faults.add(who, job, text), false);
  assert.deepEqual(faults.of("j1"), ["x is not defined"]);
  for (let i = 0; i < 20; i++) faults.add("ann", "j1", `${i}${"y".repeat(5000)}`);
  assert.equal(faults.of("j1").length, FAULTS_EACH);
  assert.ok(faults.of("j1").every((f) => f.length <= FAULT_CHARS));
  pieces = { "home/dog": pieces["home/dog"] };
  faults.add("bob", "j2", "boom");
  assert.deepEqual([faults.of("j1"), faults.of("j2")], [[], ["boom"]], "a version that is gone takes its errors along");
});
