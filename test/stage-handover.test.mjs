// A script that changed while people are using its piece: what the new version takes over, when it is shown, and who runs when.
import test from "node:test";
import assert from "node:assert/strict";
import { pairsOf, sameWork } from "../public/stage-handover.js";
import { sourceOf } from "../public/stage-morph.js";
import { El } from "./fake-dom.mjs";
import { Node, openStage, parse, piece } from "./fake-stage.mjs";

const said = globalThis.said = [];
const rootOf = (outer) => outer.children[0].shadowRoot;
const outline = (html) => { const { head, body } = parse(html, (tag) => new Node(tag)); return sourceOf(null, html, [...head.childNodes, ...body.childNodes]).top; };

async function running(html, globals) {
  const stage = await openStage(globals);
  const show = (next, jobId, more) => stage.send(stage.sheet({ pieces: next === null ? [] : [piece("it", next, { jobId, run: jobId })], ...more }));
  await show(html, "one");
  await stage.letRun();
  const root = rootOf(stage.outers()[0]);
  return { stage, show, root, find: (tag) => rootOf(stage.outers().at(-1)).querySelector(tag), errors: () => stage.heard.filter((m) => m.broke).map((m) => m.broke) };
}

test("the same element is found by its id, its attributes, its text or its order, and a doubtful one is not", () => {
  const found = (was, now) => pairsOf(outline(was), outline(now)).slice(1).map(([a, b]) => [a, b].map(({ tag, attributes }) => `${tag}${attributes.get("id") ?? attributes.get("name") ?? attributes.get("placeholder") ?? ""}`).join(">"));
  assert.deepEqual(found(`<input id="a"><input id="b">`, `<div><input id="b" class="x"></div><input id="a">`), ["inputa>inputa", "inputb>inputb"]);
  assert.deepEqual(found(`<input placeholder="name"><input placeholder="mail">`, `<input placeholder="mail">`), ["inputmail>inputmail"], "what was typed as a name never becomes a mail address");
  assert.deepEqual(found(`<input placeholder="name">`, `<b>new</b><input placeholder="your name">`), ["inputname>inputyour name"]);
  assert.deepEqual(found(`<input><input>`, `<input>`), []);
  assert.deepEqual(found(`<input type="text">`, `<input type="password">`), []);
  assert.deepEqual(found(`<p>a</p><p>b</p>`, `<p>b</p><p>c</p><p>a</p>`), ["p>p", "p>p"]);
});

test("a rewrite is told from a change by how much of the code is left", () => {
  const html = "<p>a</p>\n<script>\nlet a = 1;\nlet b = 2;\nlet c = 3;\n</script>";
  assert.ok(sameWork(html, html.replace("b = 2", "b = 3").replace("<p>", "<i></i><p>")));
  assert.equal(sameWork(html, "<canvas></canvas><script>draw()</script>"), false);
});

test("typing, choices, focus, scrolling and what is open are there before anything is seen, and what the source changed is new", async () => {
  const html = (more, first = "") => `<input id="say"><input id="size" value="1${first}"><input id="on" type="checkbox"><textarea></textarea><details><b>x</b></details><div class="long"></div>${more}<script>said.push(root.querySelector("input").value)</script>`;
  const it = await running(html("")), [say, size, on] = it.root.querySelectorAll("input"), text = it.root.querySelector("textarea");
  say.value = "half a sen"; size.value = "9"; on.checked = true; text.value = "draft";
  it.root.querySelector("details").open = true;
  it.root.querySelector("div").scrollTop = 120;
  say.focus();
  say.setSelectionRange(2, 4, "forward");
  await it.show(html("<button>Like</button>", "0"), "two");
  assert.ok(it.stage.outers()[0].classList.contains("coming") && rootOf(it.stage.outers()[1]) === it.root, "the old one is still on the screen");
  assert.deepEqual(await it.stage.letRun(), ["one", "two"]);
  assert.deepEqual(said.splice(0), ["", "half a sen"], "the script finds it at its start");
  say.value = "half a sentence"; // Typed while the new one was on its way.
  say.setSelectionRange(15, 15, "none");
  await it.stage.frame();
  assert.equal(it.stage.outers().length, 1);
  assert.equal(it.stage.outers()[0].classList.contains("coming"), false);
  const root = rootOf(it.stage.outers()[0]), [say2, size2, on2] = root.querySelectorAll("input");
  assert.deepEqual([say2.value, size2.value, on2.checked, root.querySelector("textarea").value], ["half a sentence", "10", true, "draft"]);
  assert.ok(root !== it.root && El.focused === say2);
  assert.deepEqual([say2.selectionStart, say2.selectionEnd, root.querySelector("details").open, root.querySelector("div").scrollTop], [15, 15, true, 120]);
});

test("keep goes on, and the old script has stopped and left before the new one runs", async () => {
  const html = (speed, word) => `<b>x</b><script>const it = keep("it", () => ({ n: 0, speed: ${speed} })); said.push("${word} " + it.n + " " + it.speed); shared.on("k", (v) => { if (v) said.push("${word} hears"); });
    (function f() { it.n += it.speed; said.push("${word}"); requestAnimationFrame(f); })();</script>`;
  const it = await running(html(1, "old"));
  await it.stage.frame();
  assert.deepEqual(said.splice(0), ["old 0 1", "old", "old"]);
  await it.show(html(5, "new"), "two");
  await it.stage.send({ shared: { set: [["home/it", "k", 1]] } });
  await it.stage.frame();
  assert.deepEqual(said, [], "neither runs in between");
  await it.stage.letRun();
  assert.deepEqual(said.splice(0), ["new 2 5", "new hears", "new"]);
  await it.stage.frame();
  await it.show(html(5, "newer"), "three");
  await it.stage.letRun();
  assert.equal(said.at(-2 - 1), "newer 12 5");
  said.length = 0;
  // What cannot be kept is said, by the version that put it there.
  const bad = await running(`<script>keep("a", () => ({})).el = root; const b = keep("b", () => ({ n: 0 })); b.n = 7;</script>`);
  await bad.show(`<script>said.push(keep("a", () => ({ x: 1 })), keep("b", () => ({ n: 0 })))</script>`, "two");
  await bad.stage.letRun();
  assert.deepEqual(said.splice(0), [{ x: 1 }, { n: 7 }]);
  assert.match(bad.errors().join(), /^one,TypeError: keep\("a"\)\.el is .*,one$/);
});

test("letters that are being composed are never taken away: the change waits, and the newest version wins", async () => {
  const timers = [], stage = await openStage({ setTimeout: (fn) => timers.push(fn), clearTimeout() {} });
  const show = (html, jobId) => stage.send(stage.sheet({ pieces: [piece("it", html, { jobId, run: jobId })] }));
  const html = (word) => `<input><script>said.push("${word}")</script>`;
  await show(html("one"), "one");
  await stage.letRun();
  const host = stage.outers()[0].children[0], input = host.shadowRoot.querySelector("input");
  const composes = (type, isTrusted = true) => stage.composing[type]({ isTrusted, target: host });
  composes("compositionstart", false);
  composes("compositionstart");
  await show(html("two"), "two");
  await show(html("three"), "three");
  assert.deepEqual(await stage.letRun(), []);
  assert.ok(stage.outers().length === 1 && input.isConnected);
  input.value = "饺子";
  composes("compositionend", false); // As Chromium sends it when the text is put in at once.
  assert.deepEqual(await stage.letRun(), [], "the piece itself hears of the end first");
  timers.splice(0).forEach((fn) => fn());
  assert.deepEqual(await stage.letRun(), ["one", "three"]);
  // Begun in the old one while the new one is on its way.
  composes("compositionstart");
  await stage.frame();
  assert.equal(stage.outers().length, 2);
  composes("compositionend", false); // As Chromium sends it when the text is put in at once.
  timers.splice(0).forEach((fn) => fn());
  assert.equal(stage.outers().length, 1);
  assert.equal(rootOf(stage.outers()[0]).querySelector("input").value, "饺子");
  assert.deepEqual(said.splice(0), ["one", "three"]);
});

test("a script that never gets to its end is shown after a second, and a version that comes meanwhile is not lost", async () => {
  const timers = [], it = await running("<b>1</b><script>said.push(1)</script>", { setTimeout: (fn) => timers.push(fn), clearTimeout() {} });
  await it.show("<b>1</b><script>said.push(2); await new Promise(() => {});</script>", "two");
  await it.stage.letRun();
  await it.stage.frame();
  assert.equal(it.stage.outers().length, 2);
  await it.show("<b>1</b><script>said.push(3)</script>", "three");
  assert.deepEqual(await it.stage.letRun(), [], "one after the other");
  timers.splice(0).forEach((fn) => fn());
  assert.deepEqual(await it.stage.letRun(), ["two", "three"]);
  await it.stage.frame();
  assert.equal(it.stage.outers().length, 1);
  assert.deepEqual(said.splice(0), [1, 2, 3]);
});

test("a piece that leaves on its way takes both versions along, and the past, a page change and the effects take nothing over", async () => {
  const kept = (more = "") => `<b></b><script>const it = keep("it", () => ({ n: 0 })); said.push(it.n); it.n = 5;${more}</script>`;
  const it = await running(kept());
  await it.show(kept("1"), "two");
  await it.show(null);
  assert.equal(it.stage.outers().length, 0);
  await it.stage.letRun();
  await it.show(kept("2"), "three", { past: true });
  await it.stage.letRun();
  await it.show(kept("3"), "four");
  await it.stage.letRun();
  assert.deepEqual(said.splice(0), [0, 0, 0]);
  const stage = await openStage(), fx = (more) => stage.sheet({ pieces: [piece("effects", kept(more)), piece("cat", "<i>x</i>")] });
  await stage.send(fx());
  await stage.letRun();
  await stage.send(fx("1"));
  await stage.letRun();
  assert.deepEqual(said.splice(0), [0, 0]);
  assert.equal(stage.wrecks().length, 0);
});

test("a 3D piece keeps its last picture until the next one is drawn, and gives its place back at once", async () => {
  const lost = [], it = await running("<b></b>");
  it.stage.realContext.make = () => ({ getExtension: () => ({ loseContext: () => lost.push(it.stage.outers().length) }), drawImage: () => said.push("picture") });
  await it.show(`<canvas></canvas><script>root.querySelector("canvas").getContext("webgl"); said.push(1)</script>`, "two");
  await it.stage.letRun();
  await it.stage.frame();
  assert.deepEqual(lost, []);
  said.length = 0;
  await it.show(`<canvas></canvas><script>root.querySelector("canvas").getContext("webgl"); said.push(2)</script>`, "three");
  assert.deepEqual([said.splice(0), lost], [["picture"], [2]], "the picture first, while the old one is still there");
});
