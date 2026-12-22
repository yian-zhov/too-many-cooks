// What a trial finds out, with the same code that runs in the author's browser.
import test from "node:test";
import assert from "node:assert/strict";
import { createTrialShared } from "../public/trial-shared.js";
import { compare, tryPiece } from "../public/trial-play.js";
import { GOOD_MARIO, MARIO } from "../tools/eval-scenes.mjs";
import { SYSTEM } from "../server/instructions.mjs";
import { playPart } from "../tools/play.mjs";
import { createTrier, partApart } from "../tools/trial-apart.mjs";

const tried = (html, check, was = null) => tryPiece({ html, check, was }, playPart);
const game = (more) => `<canvas></canvas><script>const g = root.querySelector("canvas").getContext("2d"); let enemies = [0, 200, 400].map((x) => ({ x })), player = { x: 0 }; const keys = {};
addEventListener("keydown", (e) => { keys[e.code] = true; }); addEventListener("keyup", (e) => { keys[e.code] = false; });
(function f() { ${more} if (keys.ArrowRight) player.x += 2; g.fillRect(player.x, 0, 9, 9); for (const e of enemies) g.fillRect(e.x, 50, 9, 9); requestAnimationFrame(f); })();</script>`;
const STILL = game(""), WALKS = game("for (const e of enemies) e.x++;");
const WALK = `const from = enemies.map((e) => e.x); await trial.run(5);
const n = enemies.filter((e, i) => Math.abs(e.x - from[i]) > 24).length; return { ok: n >= 3, saw: \`\${n} of \${enemies.length} walked\` };`;

test("a check sees the variables of the script, lets time pass and holds keys", async () => {
  assert.deepEqual(await tried(WALKS, WALK, STILL), { check: { ok: true, saw: "3 of 3 walked" }, worse: [] });
  assert.deepEqual((await tried(STILL, WALK, STILL)).check, { ok: false, saw: "0 of 3 walked" });
  const run = `const x = player.x; trial.press("ArrowRight"); await trial.run(1); trial.release("ArrowRight"); const at = player.x; await trial.run(1); return { ok: at - x > 100 && player.x === at, saw: "went " + (at - x) };`;
  assert.deepEqual((await tried(WALKS, run)).check, { ok: true, saw: "went 120" });
});

test("a check that is wrong itself is told apart from a change that is wrong", async () => {
  for (const [check, why] of [["return { ok: goombas.length > 0, saw: 'x' }", /threw ReferenceError/], ["let a; let a;", /does not compile/], ["await trial.run(1);", /did not return/], ["await trial.run(61); return { ok: true, saw: 'x' }", /60 seconds/], ["return { ok: true, saw: 'all is well' }", /before the change just as well/]]) {
    const { check: found, worse } = await tried(WALKS, check, STILL);
    assert.match(found.error, why);
    assert.deepEqual(worse, []);
  }
});

test("what is clearly worse than before is seen without any check", async () => {
  const worse = async (html) => (await tried(html, "", WALKS)).worse.join();
  assert.equal(await worse(WALKS), "");
  assert.match(await worse(game("enemies = [];")), /list enemies had 3 things in it and is empty now/);
  assert.match(await worse(game("nope();")), /throws ReferenceError: nope/);
  assert.match(await worse(`<canvas></canvas><script>const g = 1;</script>`), /stays empty now.*nothing does/);
  assert.deepEqual(compare({ errors: ["old"], first: {}, most: {}, alive: false, blank: null }, { errors: ["old"], first: {}, most: {}, alive: false, blank: null }), [], "an error that was there before is not new");
  assert.deepEqual((await tried(game("nope();"), "", null)).worse.length, 1, "in a new piece every error is new");
});

test("the user's own game: a repair that takes the mushrooms away or leaves them standing does not pass", async () => {
  // The example the model is given, on this game. It has to be content with a repair in which the mushrooms turn round.
  const example = /<script type="check">\n(const x = boat[^]*?)<\/script>/.exec(SYSTEM)[1];
  const was = MARIO[2].html, check = example.replaceAll("fish", "enemies").replaceAll("boat", "player");
  const good = await tried(GOOD_MARIO.html, check, was);
  assert.deepEqual([good.check.ok, good.worse], [true, []], good.check.saw);
  assert.equal((await tried(was, check, was)).check.ok, false);
  const gone = await tried(was.replace("if (c === 'g' && y > 0)", "if (false)"), "return { ok: true, saw: 'fine' }", was);
  assert.match(gone.worse.join(), /enemies had 299 things/);
});

test("in the eval every part has a process of its own, without environment, and an endless one is killed", async () => {
  const look = await partApart({ kind: "check", html: WALKS, check: "const p = trial.run.constructor('return typeof process + typeof fetch')(); return { ok: true, saw: String(await p) };" });
  assert.deepEqual(look, { ok: true, saw: "undefinedundefined" });
  assert.deepEqual(await createTrier({ ms: 2500 })({ html: game("for (;;);"), check: "", was: null }), { check: null, worse: ["the browser hangs: something in the code never ends"] });
  assert.equal(await partApart({ kind: "look", html: "<b>no canvas</b>" }), null, "without a DOM nothing can be said of it");
});

test("a new version takes over from the old one in the same trial, and what it throws or loses then is seen", async () => {
  const kept = (state, more = "") => `<canvas></canvas><script>const g = root.querySelector("canvas").getContext("2d"); const it = keep("it", () => (${state})); ${more}
(function f() { it.x += it.speed; g.fillRect(it.x, 0, 9, 9); requestAnimationFrame(f); })();</script>`;
  const orders = [], part = (...order) => { orders.push(order); return playPart(...order); };
  const was = kept("{ x: 40, speed: 1 }"), worse = async (html) => (await tryPiece({ html, check: "", was }, part)).worse.join();
  assert.equal(await worse(kept("{ x: 40, speed: 3, lives: 3 }")), "");
  assert.equal(orders.length, 2, "no part more than without it");
  const plain = await playPart("look", was), both = await playPart("look", was, undefined, kept("{ x: 40, speed: 3 }", "if (it.x < 150) throw new Error('it is at ' + it.x);"));
  assert.deepEqual(both, { ...plain, taken: { errors: [], lost: [] } });
  assert.match(await worse(kept("{ x: 40, speed: 1 }", "it.x = 40;")), /^keep\("it"\) is put back to its first values/);
  assert.match(await worse(was.replace('keep("it"', 'keep("state"')), /^keep\("it"\) has another name now/);
  assert.match(await worse(kept("{ x: 40, speed: 1 }", "if (it.x > 100) nope();")), /when it takes over from the version before it throws ReferenceError: nope/);
  assert.match(await worse(kept("{ x: 40, speed: 1 }", "it.el = new Map();")), /it throws TypeError: keep\("it"\)\.el is /);
  assert.equal(await worse(kept("{ x: 40, speed: 1 }").replace('keep("it", () => (', "((").replace("}));", "}));")), "", "one that keeps nothing is not made to take over");
});

test("the shared data of a trial begins empty and stays in it", async () => {
  const shared = createTrialShared(), heard = [];
  shared.on("n", (v) => heard.push(v));
  await shared.add("n", 2); await shared.add("n", 3); await shared.push("l", "a"); await shared.set("n", null);
  shared.onMessage((m) => heard.push(m)); await shared.send({ a: 1 });
  assert.deepEqual([heard, shared.all()], [[undefined, 2, 5, undefined, { a: 1 }], { l: ["a"] }]);
});

test("the stand-in tells sizes and passes pointers on, as a browser does", async () => {
  const catcher = `<canvas></canvas><b></b><script>const canvas = root.querySelector("canvas"), g = canvas.getContext("2d"), label = root.querySelector("b"); let x = 0, width = 0, taps = 0, kept = 0;
new ResizeObserver(([entry]) => { width = entry.contentRect.width; }).observe(canvas);
window.addEventListener("pointermove", (e) => { x = e.clientX - root.host.getBoundingClientRect().left; });
canvas.onpointerdown = (e) => { taps++; if (e.target === canvas) label.textContent = taps; };
root.host.addEventListener("pointerdown", () => { kept++; }, { once: true });
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
(function f() { g.fillRect(x, 0, 9, 9); requestAnimationFrame(f); })();</script>`;
  const check = `await trial.run(0.1);
window.dispatchEvent(new PointerEvent("pointermove", { clientX: 120, clientY: 5 }));
for (let i = 0; i < 2; i++) canvas.dispatchEvent(new PointerEvent("pointerdown", { clientX: 1, clientY: 1, bubbles: true }));
await trial.run(0.1);
return { ok: x === 120 && width === 760 && label.textContent === "2" && kept === 1 && calm === false, saw: [x, width, label.textContent, kept, calm].join() };`;
  assert.deepEqual(await tried(catcher, check), { check: { ok: true, saw: "120,760,2,1,false" }, worse: [] });
});

test("without a browser nothing is drawn, so a check that looks at the pixels says neither yes nor no", async () => {
  // From a real answer: the glowing trail was there, and the check was told twice that nothing glowed.
  const glows = `const img = g.getImageData(0, 0, 600, 300).data; let glow = 0;
for (let i = 0; i < img.length; i += 4) if (img[i + 2] > 100 && img[i + 2] > img[i] + 25) glow++;`;
  assert.deepEqual(await tried(WALKS, `${glows} return { ok: glow > 300, saw: glow + " glowing pixels" };`, STILL), { check: null, worse: [] });
  assert.equal((await tried(WALKS, `${glows} return { ok: glow === 0, saw: "nothing glows" };`, STILL)).check, null, "a yes would be made up as well");
  assert.equal((await tried(WALKS, `return { ok: root.querySelector("canvas").toDataURL().length > 9000, saw: "x" };`, STILL)).check, null);
  assert.match((await tried(game("nope();"), `${glows} return { ok: glow > 300, saw: "x" };`, STILL)).worse.join(), /nope/, "what is seen without pixels still counts");
});

test("the stand-in's window and key events are those of a browser", async () => {
  // Both from real answers that work in a browser and were sent back.
  const own = WALKS.replace("(function f", "if (globalThis.__shipAbort) globalThis.__shipAbort.abort(); globalThis.__shipAbort = new AbortController(); (function f");
  assert.deepEqual(await tried(own, WALK, STILL), { check: { ok: true, saw: "3 of 3 walked" }, worse: [] });
  const keys = WALKS.replace("(function f", `let own = 0, typing = 0; addEventListener("keydown", (e) => { if (e.code.startsWith("Arrow") && e.composedPath().includes(root.host)) own++; if (e.target.closest("input") || e.target.isContentEditable || e.target.tagName === "INPUT") typing++; });
let path = []; root.host.addEventListener("tap", (e) => { path = e.composedPath(); }); (function f`);
  const check = `trial.press("ArrowRight"); await trial.run(1); root.host.dispatchEvent(new Event("tap", { bubbles: true }));
return { ok: player.x > 100 && own === 0 && typing === 0 && path[0] === root.host && path.at(-1) === window, saw: [player.x, own, typing, path.length].join() };`;
  assert.deepEqual(await tried(keys, check, STILL), { check: { ok: true, saw: "120,0,0,3" }, worse: [] });
  assert.match((await tried(WALKS.replace("(function f", "globalThis.__ship.stop(); globalThis.__ship = 1; (function f"), "", STILL)).worse.join(), /TypeError/, "what is really not there still throws");
});

test("a piece that uses a library cannot be tried without a browser, and is not said to have failed", async () => {
  for (const name of ["three", "matter", "anime"]) {
    const html = `<canvas></canvas><script>const lib = await use("${name}"); const thing = lib.make(); thing.position.set(1, 2, 3); while (thing.x < lib.end) thing.x++;</script>`;
    assert.equal(await tried(html, "return { ok: thing.x > 0, saw: 'x' };"), null, name);
  }
  assert.match((await tried(`<canvas></canvas><script>nope(); await use("three");</script>`, "")).worse.join(), /nope/, "what is wrong before the library still counts");
});
