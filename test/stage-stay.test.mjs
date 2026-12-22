// A piece that loads the stage's page again or sends it elsewhere: the page stays. If a visitor's own click or key press asked that very piece for it, the shell is asked for a new stage.
import test from "node:test";
import assert from "node:assert/strict";
import { jobIn } from "../public/piece-scope.js";
import { openStage } from "./fake-stage.mjs";
import { createStay } from "../public/stage-stay.js";

const settle = () => new Promise((r) => setTimeout(r, 5));
function setup() {
  const listeners = [], said = [], gesture = { isActive: false };
  let stopped = 0;
  const win = { addEventListener: (type, fn, capture) => listeners.push([type, fn, capture]), stop() { assert.equal(this, win); stopped++; }, queueMicrotask, setTimeout, navigator: { userActivation: gesture } };
  createStay({ win, say: (m) => said.push(m), scriptAt: (e) => e.at, scriptIn: jobIn });
  const fire = (e) => { for (const [type, fn] of listeners) if (type === e.type) fn(e); };
  return {
    win, listeners, gesture,
    // The script `run` starts to leave. Its name is in the stack, as on the stage.
    leaves: async (run) => {
      const before = stopped, asked = said.length;
      const go = () => fire({ type: "beforeunload", isTrusted: true });
      if (run) new Function("go", `go();\n//# sourceURL=piece:${run}`)(go); else go();
      const at = stopped;
      await settle();
      assert.equal(at, before, "too early does nothing, so it is not called");
      assert.ok(stopped > before, "the page itself never goes");
      assert.ok(said.slice(asked).every((m) => m.again === true));
      return said.length > asked ? "again" : "stays";
    },
    input: (type, at, isTrusted = true) => { gesture.isActive ||= isTrusted; fire({ type, at, isTrusted }); },
  };
}

test("a page that is left by itself stays, whoever does it", async () => {
  const { leaves } = setup();
  assert.deepEqual([await leaves("a1"), await leaves(), await leaves("a1")], ["stays", "stays", "stays"]);
});

test("a click on a piece lets its own script have a new stage, also a little later, and only once", async () => {
  for (const later of [false, true]) {
    const { input, leaves } = setup();
    input("click", "a1");
    if (later) await settle();
    assert.deepEqual([later, await leaves("a1"), await leaves("a1")], [later, "again", "stays"]);
  }
});

test("a click or a key for one piece does not let another one do it", async () => {
  const { input, leaves } = setup();
  for (const type of ["pointerup", "click", "keydown"]) {
    input(type, "b1");
    assert.equal(await leaves("a1"), "stays");
    assert.equal(await leaves(), "stays", "nor one that nobody can name, once the click is over");
  }
});

test("a key that is for no piece, and a link, count while they are handled", async () => {
  const key = setup();
  key.input("keydown", undefined);
  assert.equal(await key.leaves("a1"), "again");
  const late = setup();
  late.input("keydown", undefined);
  await settle();
  assert.equal(await late.leaves("a1"), "stays");
  const link = setup();
  link.input("click", "a1");
  assert.equal(await link.leaves(), "again");
});

test("what no visitor did, or did long ago, starts nothing anew", async () => {
  const made = setup();
  made.input("click", "a1", false);
  assert.equal(await made.leaves("a1"), "stays");
  const old = setup();
  old.input("click", "a1");
  await settle();
  old.gesture.isActive = false;
  assert.equal(await old.leaves("a1"), "stays");
});

test("a piece that breaks what this looks at does not get away", async () => {
  const { win, leaves, input } = setup(), { exec } = RegExp.prototype;
  win.stop = win.queueMicrotask = win.setTimeout = () => {};
  input("click", "a1");
  RegExp.prototype.exec = () => { throw new Error("no"); };
  let went;
  try { went = await leaves("a1").catch(() => "threw"); } finally { RegExp.prototype.exec = exec; }
  assert.notEqual(went, "again");
  assert.equal(await leaves("b1"), "stays");
});

test("it hears of everything before any piece does", () => {
  assert.ok(setup().listeners.every(([, , capture]) => capture === true));
});

test("the real stage calls it off", async () => {
  let stopped = 0;
  const stage = await openStage({ stop() { stopped++; } });
  stage.listeners.dispatchEvent(new Event("beforeunload"));
  await settle();
  assert.ok(stopped > 0);
});
