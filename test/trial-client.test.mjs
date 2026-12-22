// The author's side of a trial: when it starts, one part after the other, and how a part that never ends is told.
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { createAgain } from "../public/again.js";
import { createTrials } from "../public/trial.js";
import { RELOADS, tryPiece } from "../public/trial-play.js";
import { readTrial, verdictOf } from "../server/trials.mjs";

const LOOK = { errors: [], first: {}, most: {}, alive: true, blank: null };

// `answer(order)` is what the frame says to a part; undefined is a frame that hangs.
function setup(answer, draft = { html: "new", check: "c", was: "old", box: [0, 0, 1, 1] }) {
  const page = new EventTarget(), told = [], orders = [], frames = new Set();
  let ms = 0, tick = [];
  const say = (source, data) => page.dispatchEvent(Object.assign(new Event("message"), { source, data }));
  const update = createTrials({
    page, now: () => ms, every: (fn) => { tick.push(fn); return () => { tick = tick.filter((f) => f !== fn); }; },
    load: async () => draft, tell: async (...news) => { told.push(news); }, lend: async (name) => ({ lib: name }),
    openFrame() {
      const contentWindow = { postMessage(order) { orders.push(order.lib ?? `${order.kind} ${order.html}`); const part = order.lib ? undefined : answer(order); if (part !== undefined) queueMicrotask(() => say(contentWindow, { part })); } };
      const frame = { contentWindow, remove: () => frames.delete(frame) };
      frames.add(frame);
      queueMicrotask(() => say(contentWindow, { ready: true }));
      return frame;
    },
  });
  return { update, told, orders, frames, say, pass(n) { ms += n; for (const fn of [...tick]) fn(); } };
}
const waits = [{ id: "j1", stage: "trying", draft: "j1#1" }];

test("a waiting change is played part by part, told once, and leaves no frame behind", async () => {
  const s = setup(({ kind, html }) => (kind === "look" ? LOOK : { ok: html === "new", saw: "s" }));
  s.update([{ id: "j0", stage: "writing" }]); s.update(waits); s.update(waits);
  await sleep(20);
  assert.deepEqual(s.orders, ["look new", "check new", "look old", "check old"]);
  assert.deepEqual([s.told, s.frames.size], [[["j1", { check: { ok: true, saw: "s" }, worse: [] }]], 0]);
});

test("every part is dressed in the theme of the page", async () => {
  const themes = [], s = setup((order) => { themes.push(order.theme); return order.kind === "look" ? LOOK : { ok: true, saw: "s" }; }, { html: "new", check: "", was: "old", box: [0, 0, 1, 1], theme: "<style>b{color:red}</style>" });
  s.update(waits);
  await sleep(20);
  assert.deepEqual(themes, Array(2).fill("<style>b{color:red}</style>"));
});

test("a change that never ends is told as that, and messages from anywhere else are ignored", async () => {
  const s = setup(() => undefined);
  s.update(waits);
  await sleep(5);
  s.say({}, { part: LOOK });
  s.pass(5500);
  await sleep(5);
  assert.deepEqual([s.told[0][1].worse, s.frames.size], [["the browser hangs: something in the code never ends"], 0]);
});

test("a change that loads the page again does not pass, and the model hears what to do instead", async () => {
  const again = { check: null, worse: [RELOADS] };
  const early = setup(() => undefined);
  early.update(waits);
  await sleep(5);
  const [frame] = early.frames;
  frame.onload();
  assert.equal(early.told.length, 0, "every frame loads once");
  frame.onload();
  await sleep(5);
  assert.deepEqual([early.told, early.orders, early.frames.size], [[["j1", again]], ["look new"], 0]);

  const says = setup(() => undefined); // The page is still there for a while after the call, and says that it is about to go.
  says.update(waits);
  await sleep(5);
  says.say([...says.frames][0].contentWindow, { leaves: true });
  await sleep(5);
  assert.deepEqual(says.told, [["j1", again]]);

  const inCheck = await tryPiece({ html: "new", check: "c", was: "old" }, async (kind) => (kind === "look" ? LOOK : { reloads: true }));
  assert.deepEqual(inCheck, again);
  const { fix } = verdictOf(readTrial(again), "");
  assert.match(fix.error, /location\.reload\(\)[^]*variables/);
  assert.ok(RELOADS.length <= 400, "server/trials.mjs keeps no more of a line");
});

test("a change is not measured against a version that loads the page again", async () => {
  const mended = await tryPiece({ html: "new", check: "c", was: "old" }, async (kind, html) => (html === "old" ? { reloads: true } : kind === "look" ? { ...LOOK, errors: ["Error: x"] } : { ok: true, saw: "s" }));
  assert.deepEqual(mended, { check: { ok: true, saw: "s" }, worse: [] });
});

test("nothing is told of a draft that is gone", async () => {
  const s = setup(() => LOOK, null);
  s.update(waits);
  await sleep(5);
  assert.deepEqual([s.told, s.orders], [[], []]);
});

test("the note says what was seen, as text, and says so when nothing was tried", () => {
  const made = [], again = { replaceChildren: (...all) => { made.push(all.map((e) => e.textContent)); } };
  globalThis.document = { createElement: () => ({}) };
  const { update } = createAgain({ $: () => again, words: { t: (key, more) => `${key} ${more?.saw ?? ""}`.trim() }, ask() {}, onDraw() {} });
  for (const [i, tried] of [{ result: "failed", saw: "<b>0 of 3" }, { result: "none", saw: "" }, { result: "passed", saw: "fine" }, null].entries()) update([{ id: `${i}`, prompt: "p", stage: "live", again: true, tried }]);
  delete globalThis.document;
  assert.deepEqual(made.map((all) => all.slice(1, -2)), [["tried-failed <b>0 of 3"], ["tried-none"], [], []]);
});
