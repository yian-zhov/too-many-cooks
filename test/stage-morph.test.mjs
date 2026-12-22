// Changing a piece while it runs: what goes on, what is changed in place, and when its script has to start again.
import test from "node:test";
import assert from "node:assert/strict";
import { declarations, sameScripts } from "../public/stage-morph.js";
import { shownPiece } from "../server/world.mjs";
import { El } from "./fake-dom.mjs";
import { openStage, piece } from "./fake-stage.mjs";

const said = globalThis.said = [];
const CALM = { matchMedia: (q) => ({ matches: q.includes("reduced-motion") }) };
const rootOf = (stage, i = 0) => stage.outers()[i].children[0].shadowRoot;
const glints = (stage, i = 0) => [...stage.outers()[i].children].filter((el) => el.classList.contains("glint"));
const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });

// One piece, live, that has run. `change(html)` puts the next version of it on the page, by another author.
async function running(html, { globals, more } = {}) {
  const stage = await openStage(globals), first = piece("it", html, { jobId: "one", run: "one", ...more });
  await stage.send(stage.sheet({ pieces: [first] }));
  await stage.letRun();
  const root = rootOf(stage);
  async function change(next, also) {
    await stage.send(stage.sheet({ pieces: [piece("it", next, { jobId: "two", run: "one", ...also })] }));
    return stage.letRun();
  }
  return { stage, root, change, find: (tag) => root.querySelector(tag), same: () => rootOf(stage) === root };
}

test("a new color leaves the script, its timer, the typing, the focus and every node as they are", async () => {
  const timers = [], globals = { setInterval: (fn) => timers.push(fn), clearInterval() {} };
  const html = (color) => `<style>p{color:${color}}</style><p>long story</p><input value="name"><script>said.push("start"); let n = 0; setInterval(() => said.push(++n), 200);</script>`;
  const it = await running(html("red"), { globals });
  const p = it.find("p"), input = it.find("input"), style = it.find("style"), words = p.firstChild, tock = timers.at(-1);
  input.value = "half a sen";
  input.focus();
  tock();
  await it.stage.letRun();
  assert.deepEqual(await it.change(html("blue")), [], "no script gets a turn");
  tock();
  await it.stage.letRun();
  assert.deepEqual(said.splice(0), ["start", 1, 2]);
  assert.ok(it.same());
  for (const [now, before] of [[it.find("p"), p], [it.find("input"), input], [it.find("style"), style], [p.firstChild, words]]) assert.ok(now === before);
  assert.equal(style.textContent, "p{color:blue}");
  assert.equal(input.value, "half a sen");
  assert.ok(El.focused === input && input.isConnected);
  assert.equal(it.stage.wrecks().length, 0);
});

test("what the script or the visitor changed stays, unless the source changed that very thing", async () => {
  const html = (o = {}) => `<b title="${o.title ?? "t"}">${o.score ?? "0"}</b><i class="${o.classes ?? "a b"}">${o.word ?? "hi"}</i><u style="${o.style ?? "color:red;margin:1px"}"></u><input value="${o.value ?? "x"}"><script>
    root.querySelector("b").textContent = "12"; root.querySelector("b").setAttribute("title", "mine");
    const i = root.querySelector("i"); i.classList.add("on"); i.classList.remove("b"); root.querySelector("u").style.color = "green";</script>`;
  const it = await running(html());
  const [b, i, u, input] = ["b", "i", "u", "input"].map(it.find);
  input.value = "typed";
  await it.change(html({ word: "hello", classes: "a b c", style: "color:red;margin:2px" }));
  assert.deepEqual([b.textContent, b.getAttribute("title"), i.textContent, input.value], ["12", "mine", "hello", "typed"]);
  assert.deepEqual([...i.names].sort(), ["a", "c", "on"], "the class it took away stays away");
  assert.deepEqual([u.style.color, u.style.margin], ["green", "2px"]);
  await it.change(html({ word: "hello", classes: "c", style: "color:blue", score: "5", title: "new", value: "y" }));
  assert.deepEqual([b.textContent, b.getAttribute("title"), input.value], ["5", "new", "y"]);
  assert.deepEqual([...i.names].sort(), ["c", "on"]);
  assert.deepEqual([u.style.color, u.style.margin], ["blue", undefined]);
  await it.change(html({ word: "hello", classes: "c", style: "color:blue", score: "6", title: "new", value: "y" }));
  assert.equal(b.textContent, "6", "the text put in its place is found again");
  assert.ok(it.same());
});

test("elements a script has made stay when the text or the style around them changes", async () => {
  const html = (wait, head) => `<h1>${head}</h1><ul>${wait}</ul><p></p><script>const ul = root.querySelector("ul"), li = document.createElement("li"); li.textContent = "a guest"; ul.replaceChildren(li);</script>`;
  const it = await running(html("Loading", "Guests"));
  const li = it.find("li");
  await it.change(html("Wait", "All guests").replace("<p></p>", "<p>below</p>"));
  assert.deepEqual([it.find("h1").textContent, it.find("ul").textContent, it.find("p").textContent], ["All guests", "a guest", "below"]);
  assert.ok(it.find("li") === li);
});

test("only the letters that differ are written, so a selection beside them stays", async () => {
  const it = await running("<p>one old word, then the part that is selected</p>");
  const text = it.find("p").firstChild, writes = [], real = text.replaceData;
  text.replaceData = (...args) => { writes.push(args); real.apply(text, args); };
  await it.change("<p>one new word, then the part that is selected</p>");
  assert.deepEqual(writes, [[4, 3, "new"]]);
});

test("a piece that only moves goes on, and what the effects did to its frame stays", async () => {
  const html = "<b></b><script>said.push('start')</script>", it = await running(html);
  const [outer] = it.stage.outers();
  outer.style.rotate = "9deg";
  assert.deepEqual(await it.change(html, { box: [10, 20, 30, 40] }), []);
  assert.deepEqual(said.splice(0), ["start"]);
  assert.ok(it.stage.outers()[0] === outer);
  assert.deepEqual(["left", "top", "width", "height", "rotate"].map((k) => outer.style[k]), ["10%", "20%", "30%", "40%", "9deg"]);
  assert.equal(it.stage.wrecks().length, 0);
});

test("another script, a new or lost element or a handler starts the whole piece again", async () => {
  const old = "<b>x</b><script>said.push('start')</script>";
  for (const next of [old.replace("start", "anew"), `<u></u>${old}`, old.replace("<b>x</b>", ""), old.replace("<b>x</b>", "<p>x</p>"), old.replace("<b>", `<b onclick="go()">`)]) {
    const it = await running(old);
    assert.deepEqual(await it.change(next, { run: "two" }), ["one", "two"], next);
    await it.stage.frame();
    assert.equal(it.same(), false);
    assert.equal(it.stage.outers().length, 1);
    assert.deepEqual([it.stage.wrecks().length, glints(it.stage).length], [0, 1], "most of it is still the same work");
  }
  said.length = 0;
});

test("the past, a comparison and a draft are always loaded anew, and so is the live page after them", async () => {
  const old = piece("it", "<b>1</b><script>said.push('start')</script>"), young = piece("it", "<b>2</b><script>said.push('start')</script>");
  for (const [first, then] of [[{ pieces: [old] }, { past: true, pieces: [young] }], [{ past: true, pieces: [old] }, { pieces: [young] }], [{ past: true, pieces: [old] }, { past: true, pieces: [young] }]]) {
    const stage = await openStage();
    await stage.send(stage.sheet(first));
    await stage.letRun();
    const root = rootOf(stage);
    await stage.send(stage.sheet(then));
    await stage.letRun();
    assert.ok(rootOf(stage) !== root);
    assert.deepEqual(said.splice(0), ["start", "start"]);
  }
  const stage = await openStage(), draft = (html) => stage.sheet({ previews: [{ id: "d", page: "home", name: "it", box: [0, 0, 9, 9], html }] });
  await stage.send(draft("<b>1"));
  const root = rootOf(stage);
  await stage.send(draft("<b>12"));
  assert.ok(rootOf(stage) !== root);
});

test("a light passes over what changed, over all of it for a style, and never for those who want calm", async () => {
  const html = (word, color) => `<style>p{color:${color}}</style><p>${word}</p><i>x</i>`;
  const timers = [], it = await running(html("a", "red"), { globals: { setTimeout: (fn) => timers.push(fn) } });
  it.stage.outers()[0].rect = box(100, 100, 200, 100);
  it.find("p").rect = box(120, 150, 400, 20);
  await it.change(html("b", "red"));
  assert.deepEqual(glints(it.stage).map((el) => el.style.cssText), ["left:10%;top:50%;width:90%;height:20%"], "cut off at the frame");
  timers.splice(0).forEach((fn) => fn());
  assert.equal(glints(it.stage).length, 0);
  await it.change(html("b", "blue"));
  assert.deepEqual(glints(it.stage).map((el) => el.style.cssText), ["left:0%;top:0%;width:100%;height:100%"]);
  const calm = await running(html("a", "red"), { globals: CALM });
  await calm.change(html("a", "blue"));
  assert.ok(calm.same());
  assert.equal(glints(calm.stage).length, 0);
});

test("errors, turns and the list of scripts name the version on screen and the one the script is from", async () => {
  const html = (word) => `<b>${word}</b><script>said.push(() => { throw new Error("click"); }); setTimeout(() => { throw new Error("later"); }, 200); setTimeout(() => {}, 200);</script>`;
  const timers = [], it = await running(html("a"), { globals: { setTimeout: (fn) => timers.push(fn) } });
  const [click] = said.splice(0), [late, last] = timers.splice(0), { heard } = it.stage;
  await it.change(html("b"));
  late();
  assert.deepEqual(heard.at(-1), { running: "two", script: "one" });
  await it.stage.letRun();
  try { click(); } catch (error) { it.stage.listeners.dispatchEvent(Object.assign(new Event("error"), { error })); }
  assert.deepEqual(heard.filter((m) => m.broke).map((m) => m.broke), [["two", "Error: later", "one"], ["two", "Error: click", "one"]]);
  assert.deepEqual(heard.findLast((m) => m.drawn).scripts, [["two", "one"]]);
  // A version that lands between "running" and "go" must not leave the turn open for ever.
  last();
  const from = heard.length;
  await it.stage.send(it.stage.sheet({ pieces: [piece("it", html("c"), { jobId: "three", run: "one" })] }));
  await it.stage.send({ go: "two" });
  assert.deepEqual(heard.slice(from).filter((m) => m.ran), [{ ran: "two" }]);
});

test("a 3D piece that was put to rest wakes up as its newest version", async () => {
  const stage = await openStage({ matchMedia: (q) => ({ matches: /coarse|reduced-motion/.test(q) }) });
  stage.realContext.make = () => ({ getExtension: () => null, drawImage() {} });
  const cube = (i, word = "old") => piece(`cube${i}`, `<b>${word}</b><canvas></canvas><script>root.querySelector("canvas").getContext("webgl"); said.push(root.querySelector("b").textContent);</script>`);
  const cubes = Array.from({ length: 7 }, (_, i) => cube(i));
  await stage.send(stage.sheet({ pieces: cubes }));
  await stage.letRun();
  said.length = 0;
  const next = [cube(0, "new"), ...cubes.slice(1)];
  await stage.send(stage.sheet({ pieces: next }));
  await stage.send(stage.sheet({ pieces: next.slice(0, 6) }));
  await stage.letRun();
  assert.deepEqual(said.splice(0), ["new"]);
});

test("server code never reaches the stage, and a change of it alone stops nothing there", async () => {
  const at = (secret, rev) => ({ ...shownPiece({ ...piece("it", "<b>x</b><script>said.push('start')</script>"), code: `let s = "${secret}"`, rev }), run: "job-it" });
  const stage = await openStage();
  await stage.send(stage.sheet({ pieces: [at("first-secret", 901)] }));
  await stage.letRun();
  const root = rootOf(stage);
  await stage.send(stage.sheet({ pieces: [at("second-secret", 902)] }));
  assert.deepEqual(await stage.letRun(), []);
  assert.ok(rootOf(stage) === root);
  assert.equal(glints(stage).length, 0, "nothing to be seen has changed");
  assert.deepEqual(said.splice(0), ["start"]);
  assert.equal(JSON.stringify([at("first-secret", 1), stage.heard]).includes("secret"), false);
});

test("the rule for whose script it is reads HTML as text", () => {
  const same = (a, b) => assert.equal(sameScripts(a, b), true, `${a} | ${b}`), other = (a, b) => assert.equal(sameScripts(a, b), false, `${a} | ${b}`);
  same("<b>1</b><script>x()</script>", "<style>i{}</style><b class=q>2</b>\n<SCRIPT >x()</SCRIPT >");
  same("<!-- <script>a</script> --><b>", "<b>");
  same("<style>a{} /* <script>a</script> */</style>", "<style></style>");
  same(`<b title="<script>a</script> onclick=x">`, "<b>");
  same("<p>onclick=1 < 2</p>", "<p></p>");
  same(`<b ONCLICK='a("1")'>`, `<i onclick='a("1")' title=t></i>`);
  other("<script>x()</script>", "<script>y()</script>");
  other("<script>x()</script>", "<script>x()</script><script>x()</script>");
  other("<b onclick=a()>", "<b onclick=b()>");
  other("<svg/onload='a'>", "<svg>");
});

test("a style is taken apart at its own semicolons only", () => {
  const read = (text) => [...declarations(text)].map(([name, { value, priority }]) => [name, value, priority]);
  assert.deepEqual(read(`color: red !important; background:url(data:image/png;base64,a:b); --A:"x;y"; /* a:b; */ MARGIN:1px`),
    [["color", "red", "important"], ["background", "url(data:image/png;base64,a:b)", ""], ["--A", `"x;y"`, ""], ["margin", "1px", ""]]);
});
