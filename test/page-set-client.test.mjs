// Moves and themes in the browser: what arrives, when it is shown, how it is told, and what the stage makes of it.
import test from "node:test";
import assert from "node:assert/strict";
import { createWords } from "../public/i18n.js";
import { createIncoming } from "../public/incoming.js";
import { createPager } from "../public/pager.js";
import { THEME } from "../public/place.js";
import { createGlide } from "../public/stage-glide.js";
import { createSteady, STEADY_MS } from "../public/steady.js";
import { changedNames, tell } from "../public/timeline.js";
import { TABLES } from "../server/language.mjs";
import { openStage, piece } from "./fake-stage.mjs";

const said = globalThis.said = [];
const A = [0, 0, 50, 50], B = [50, 20, 25, 50];
const cat = { page: "home", name: "cat", box: A, html: "<b>cat</b>", prompt: "a cat", jobId: "c", run: "c", rev: 1, at: 1 };
const rootOf = (stage, i = 0) => stage.outers()[i].children[0].shadowRoot;
const skinOf = (root) => root.adoptedStyleSheets.map((sheet) => sheet.text).join();
const theme = (css) => piece(THEME, `<style>${css}</style>`, { box: [0, 0, 100, 100] });
const styleOf = ({ style }) => ["left", "top", "width", "height"].map((side) => style[side] ?? new RegExp(`${side}:([^;]+)`).exec(style.cssText)[1]); // The stand-in does not read cssText.
const START = `<b>x</b><script>said.push("start " + root.querySelector("b").textContent)</script>`;

test("what was only moved arrives without its text and becomes a new object, and what did not change stays the same one", () => {
  const read = createIncoming(), first = read({ pieces: [cat, { ...cat, name: "dog", rev: 2 }] }).pieces;
  const moved = read({ pieces: [{ rev: 1, box: B, placed: 3 }, { rev: 2 }] }).pieces;
  assert.deepEqual(moved[0], { ...cat, box: B, placed: 3 });
  assert.equal(moved[1], first[1]);
  assert.deepEqual(first[0].box, A, "nobody's copy is changed");
  assert.deepEqual(read({ pieces: [{ rev: 1, box: A }] }).pieces, [cat], "no move holds it any more");
});

test("the way through the past fills in what was only moved, there and back", async () => {
  const answers = { 1: [cat], 3: [{ rev: 1, box: B, placed: 3 }], 2: [{ rev: 1, box: A }] };
  const turn = createPager(async (rev) => answers[rev]);
  await turn([1], "home");
  assert.deepEqual((await turn([3], "home"))[0], [{ ...cat, box: B, placed: 3 }]);
  assert.deepEqual((await turn([2], "home"))[0], [cat]);
});

test("a move counts as a change on the screen and in a comparison", () => {
  const clock = { t: 0 }, steady = createSteady({ now: () => clock.t, ok: () => true }), moved = { ...cat, box: B, placed: 3 }, again = { ...cat, placed: 4 };
  steady("home", [cat]);
  assert.deepEqual(steady("home", [moved]), { pieces: [moved], wait: null });
  clock.t += 500;
  assert.deepEqual(steady("home", [again]), { pieces: [moved], wait: STEADY_MS - 500 }, "not more often than other changes");
  assert.deepEqual(changedNames([cat, { ...cat, name: "dog" }], [moved, { ...cat, name: "dog" }]), ["cat"]);
});

test("moves and themes are told in words of their own, in every language", () => {
  const rows = [{ t: "move", name: "cat", n: 1 }, { t: "move", name: "*", n: 3, big: true }, { t: "move", name: "*", n: 3, undo: 4 }, { t: "put", name: "cat" }, { t: "put", name: THEME, big: true }];
  for (const lang of Object.keys(TABLES)) {
    const { t } = createWords({ lang, words: TABLES[lang] }), told = rows.map((row) => tell({ rev: 5, ...row }, t));
    assert.equal(new Set(told).size, rows.length, `${lang}\n${told.join("\n")}`);
    assert.ok(told.every((text) => !/undefined|[{@*]/.test(text)), told.join("\n"));
    assert.ok(told[0].includes("cat") && told[1].includes(createWords({ lang, words: TABLES[lang] }).number(3)), told.join("\n"));
    assert.equal(tell({ rev: 5, t: "move", name: "cat", n: 1, why: "takedown" }, t), told[2], "put back is put back, whoever did it");
  }
});

const frame = () => ({ runs: [], animate(frames, options) { const run = { frames, options, part: 0, cancel() { this.part = null; }, effect: { getComputedTiming: () => ({ progress: run.part }) } }; this.runs.push(run); return run; } });

test("a frame glides from where it is seen to its new box, also when it is on its way already, and not for those who want calm", () => {
  const outer = frame(), calm = { is: false }, glide = createGlide({ isStill: () => calm.is });
  glide.go(outer, A, B);
  assert.deepEqual(outer.runs[0].frames, [{ offset: 0, translate: "-150% -40%", scale: "2 1" }], "in parts of its own new size, so no scale of the page matters");
  outer.runs[0].part = 0.5;
  assert.deepEqual(glide.seenAt(outer, B), [25, 10, 37.5, 50]);
  glide.go(outer, glide.seenAt(outer, B), A);
  assert.equal(outer.runs[0].part, null, "one at a time");
  outer.runs[1].part = null;
  assert.deepEqual(glide.seenAt(outer, A), A, "it has arrived");
  glide.go(outer, A, A);
  calm.is = true;
  glide.go(outer, A, B);
  assert.equal(outer.runs.length, 2);
});

test("a move takes the frame to its new place, and the script, the typing and the elements stay", async () => {
  const stage = await openStage(), one = piece("it", `<input>${START}`);
  await stage.send(stage.sheet({ pieces: [one] }));
  await stage.letRun();
  const root = rootOf(stage), outer = stage.outers()[0];
  root.querySelector("input").value = "half a sen";
  await stage.send(stage.sheet({ pieces: [{ ...one, box: B, placed: 9 }] }));
  assert.deepEqual([await stage.letRun(), said.splice(0)], [[], ["start x"]]);
  assert.ok(rootOf(stage) === root && stage.outers()[0] === outer);
  assert.deepEqual([styleOf(outer), outer.animations.length, root.querySelector("input").value], [["50%", "20%", "25%", "50%"], 1, "half a sen"]);
  await stage.send(stage.sheet({ pieces: [{ ...one, box: B, placed: 9 }] }));
  assert.equal(outer.animations.length, 1, "nothing is new");
});

test("a move and a new color at once are both there, and one that arrives while a new version waits moves what is seen", async () => {
  const stage = await openStage(), html = (color, n) => `<style>b{color:${color}}</style><b>x</b><script>said.push(${n})</script>`;
  const one = piece("it", html("red", 1), { jobId: "one", run: "one" });
  await stage.send(stage.sheet({ pieces: [one] }));
  await stage.letRun();
  const two = piece("it", html("blue", 1), { jobId: "two", run: "one", box: B, placed: 9 });
  await stage.send(stage.sheet({ pieces: [two] }));
  assert.deepEqual([styleOf(stage.outers()[0])[0], rootOf(stage).querySelector("style").textContent, said.splice(0)], ["50%", "b{color:blue}", [1]]);
  const three = piece("it", html("blue", 3), { jobId: "three", run: "three", box: B, placed: 9 });
  await stage.send(stage.sheet({ pieces: [three] }));
  assert.equal(stage.outers().length, 2);
  await stage.send(stage.sheet({ pieces: [{ ...three, box: A, placed: 12 }] }));
  assert.deepEqual(stage.outers().map((outer) => styleOf(outer)[0]), ["0%", "0%"], "the one on the screen, and the one that comes");
  await stage.letRun(); await stage.frame();
  assert.deepEqual([stage.outers().length, styleOf(stage.outers()[0])[0], said.splice(0)], [1, "0%", [3]]);
});

test("the past shows the layout of its moment, and a comparison both places", async () => {
  const stage = await openStage(), one = piece("it", START), moved = { ...one, box: B, placed: 9 };
  await stage.send(stage.sheet({ past: true, pieces: [one] }));
  const root = rootOf(stage);
  await stage.send(stage.sheet({ past: true, pieces: [moved] }));
  assert.ok(rootOf(stage) === root);
  assert.equal(styleOf(stage.outers()[0])[0], "50%");
  await stage.send(stage.sheet({ past: true, pieces: [one], after: [moved], changed: ["it"] }));
  assert.deepEqual(stage.outers().map((outer) => styleOf(outer)[0]).toSorted(), ["0%", "50%"]);
  assert.deepEqual(stage.outers().map((outer) => outer.children[0].classList.contains("right")), [false, true]);
  await stage.letRun(); said.splice(0);
});

test("the place of a move is kept when the effects leave", async () => {
  const stage = await openStage(), one = piece("it", "<b>x</b>"), fx = piece("effects", "<style>.piece{rotate:1deg}</style>");
  await stage.send(stage.sheet({ pieces: [one, fx] }));
  await stage.send(stage.sheet({ pieces: [{ ...one, box: B, placed: 9 }, fx] }));
  await stage.send(stage.sheet({ pieces: [{ ...one, box: B, placed: 9 }] }));
  assert.equal(styleOf(stage.outers()[0])[0], "50%");
});

test("a theme is no piece: it reaches the inside of every piece, also of later and coming ones, and no script starts again", async () => {
  const stage = await openStage(), one = piece("it", START), pixel = theme("button{border:4px solid}");
  await stage.send(stage.sheet({ pieces: [one] }));
  await stage.letRun();
  const root = rootOf(stage);
  assert.equal(skinOf(root), "");
  await stage.send(stage.sheet({ pieces: [one, pixel] }));
  assert.deepEqual([stage.outers().length, skinOf(root), rootOf(stage) === root], [1, "button{border:4px solid}", true]);
  const late = piece("late", "<b>late</b>"), next = piece("it", START.replace("start", "again"), { jobId: "n", run: "n" });
  await stage.send(stage.sheet({ pieces: [next, late, pixel], previews: [{ id: "d", page: "home", name: "new", box: A, html: "<b>" }] }));
  assert.equal(stage.outers().length, 4);
  for (let i = 0; i < 4; i++) assert.equal(skinOf(rootOf(stage, i)), "button{border:4px solid}", `frame ${i}`);
  await stage.letRun(); await stage.frame();
  assert.deepEqual(said.splice(0), ["start x", "again x"]);
  await stage.send(stage.sheet({ pieces: [next, late, theme("b{color:lime}")] }));
  assert.equal(skinOf(rootOf(stage)), "b{color:lime}");
  await stage.send(stage.sheet({ pieces: [next, late] }));
  assert.deepEqual([skinOf(rootOf(stage)), await stage.letRun(), said.splice(0)], ["", [], []]);
});

test("a comparison shows the theme of the bigger side, and what breaks keeps its looks", async () => {
  const stage = await openStage(), one = piece("it", "<b>x</b>"), [old, young] = [theme("b{color:red}"), theme("b{color:blue}")];
  await stage.send(stage.sheet({ past: true, pieces: [one, old], after: [young], changed: [THEME], split: 60 }));
  assert.equal(skinOf(rootOf(stage)), "b{color:red}");
  await stage.send({ split: 40 });
  assert.deepEqual([skinOf(rootOf(stage)), stage.outers().length], ["b{color:blue}", 1]);
  await stage.send(stage.sheet({ page: "shop", pieces: [one, old] }));
  await stage.send(stage.sheet({ page: "shop", pieces: [old] }));
  assert.equal(skinOf(stage.wrecks()[0].children[0].children[0].shadowRoot), "b{color:red}");
});
