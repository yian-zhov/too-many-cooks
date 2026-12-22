import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { openStage, piece, stageCode } from "./fake-stage.mjs";

const CALM = { matchMedia: (q) => ({ matches: q.includes("reduced-motion") }) };
const said = globalThis.said = [];
const names = (stage) => stage.outers().map((el) => el.dataset.name);

test("the parts make one valid module", async () => {
  const { status, stderr } = spawnSync(process.execPath, ["--check", "--input-type=module", "-"], { input: await stageCode(), encoding: "utf8" });
  assert.equal(status, 0, stderr);
});

test("a script resumes only in a turn of its own, whatever it waited for", async () => {
  const timers = [], ring = () => timers.shift()(); // Rung by hand, so a busy machine changes nothing.
  const stage = await openStage({ setTimeout: (fn) => timers.push(fn) });
  await stage.send(stage.sheet({ pieces: [
    piece("slow", `<script>said.push("slow 1"); await new Promise((r) => setTimeout(r, 5)); said.push("slow 2"); await shared.set("k", 1); said.push("slow 3"); setTimeout(() => said.push("slow timer"), 120);</script>`),
    piece("other", `<script>said.push("other")</script>`)] }));
  assert.deepEqual(await stage.letRun(), ["job-slow", "job-other"]);
  assert.deepEqual(said.splice(0), ["slow 1", "other"]);
  ring();
  assert.deepEqual(said, [], "the timer is due, but nobody has said go");
  assert.deepEqual(await stage.letRun(), ["job-slow"]);
  assert.deepEqual(said.splice(0), ["slow 2"]);
  const { shared } = stage.heard.find((m) => m.shared);
  await stage.send({ answers: [[shared.id, true]] });
  assert.deepEqual(said, []);
  assert.deepEqual(await stage.letRun(), ["job-slow"]);
  assert.deepEqual(said.splice(0), ["slow 3"]);
  ring();
  assert.deepEqual(said, []);
  assert.deepEqual(await stage.letRun(), ["job-slow"], "a slow timer takes a turn even when the script is done");
  assert.deepEqual(said.splice(0), ["slow timer"]);
  assert.equal(stage.heard.filter((m) => m.running).length, stage.heard.filter((m) => m.ran).length);
});

test("whatever a piece throws is told to the shell with its version, wherever it was thrown", async () => {
  const timers = [], stage = await openStage({ setTimeout: (fn) => timers.push(fn) });
  // What a browser does with an error nobody caught.
  const uncaught = (run, type = "error", key = "error") => { try { run(); } catch (e) { stage.listeners.dispatchEvent(Object.assign(new Event(type), { [key]: e })); } };
  const broke = () => stage.heard.filter((m) => m.broke).map((m) => m.broke);
  const late = piece("late", `<script>said.push(() => { null.click; }, () => { throw new Error("in a promise"); }); setTimeout(() => { throw new Error("in a slow timer"); }, 200); //# sourceURL=other</script>`);
  await stage.send(stage.sheet({ pieces: [piece("top", `<script>let x = 1; nope(x);</script>`), piece("syntax", `<script>let a; let a;</script>`), late] }));
  await stage.letRun();
  const [click, promise] = said.splice(0);
  uncaught(click);
  uncaught(promise, "unhandledrejection", "reason");
  timers.shift()();
  await stage.letRun();
  assert.deepEqual(broke().map(([job]) => job), ["job-top", "job-syntax", "job-late", "job-late", "job-late"]);
  assert.deepEqual(broke().map(([, text]) => text.split(":")[0]), ["ReferenceError", "SyntaxError", "TypeError", "Error", "Error"]);
  assert.match(broke()[0][1], /nope is not defined/);
  uncaught(() => { throw new Error("the stage's own"); });
  uncaught(() => { throw "no stack"; });
  uncaught(() => { throw null; });
  assert.equal(broke().length, 5, "what cannot be traced to a piece is blamed on nobody");
});

test("a piece that leaves gives its turn away and never runs again", async () => {
  const stage = await openStage();
  const gone = piece("gone", `<script>said.push("gone")</script>`), stays = piece("stays", `<script>said.push("stays"); const f = () => { said.push("frame"); requestAnimationFrame(f); }; f();</script>`);
  await stage.send(stage.sheet({ pieces: [gone, stays] }));
  await stage.send(stage.sheet({ pieces: [stays] }));
  assert.deepEqual(names(stage), ["stays"]);
  await stage.letRun();
  assert.deepEqual(said.splice(0), ["stays", "frame"]);
  await stage.frame();
  assert.deepEqual(said.splice(0), ["frame"], "frames of a finished script need no turn");
  await stage.send(stage.sheet());
  await stage.frame();
  assert.deepEqual(said, []);
});

test("changing the page keeps what arrives meanwhile in order, and each page sees only its own data", async () => {
  const pictures = [];
  const stage = await openStage();
  stage.document.startViewTransition = (update) => { pictures.push(update); return { ready: Promise.resolve() }; };
  const watch = (name, page) => piece(name, `<script>shared.on("n", (v) => said.push("${name} " + v))</script>`, { page });
  await stage.send(stage.sheet({ pieces: [watch("a", "home")], shared: { rooms: [], set: [["home/a", "n", 1]] } }));
  assert.equal(pictures.length, 0, "the first page does not fly in");
  await stage.letRun();
  const shop = watch("b", "shop");
  await stage.send(stage.sheet({ page: "shop", enter: [20, 30], pieces: [shop], shared: { rooms: [], set: [["shop/b", "n", 5]] }, no: 2 }));
  await stage.send({ shared: { set: [["shop/b", "n", 6]] } });
  assert.deepEqual(names(stage), ["a"], "the old page stays until its picture is taken");
  assert.equal(stage.heard.some((m) => m.drawn === 2), false);
  pictures[0]();
  assert.deepEqual(names(stage), ["b"]);
  assert.ok(stage.heard.some((m) => m.drawn === 2));
  await stage.letRun();
  assert.deepEqual(said.splice(0), ["a 1", "b 6"]);
});

test("go and data-go need a click of their own, and links never replace the stage", async () => {
  const stage = await openStage();
  const visits = () => stage.heard.filter((m) => m.visit).map((m) => [m.visit, m.at]);
  await stage.send(stage.sheet({ pieces: [piece("door", `<script>go("trap"); window.goLater = go;</script>`)] }));
  await stage.letRun();
  assert.deepEqual(visits(), [], "a script alone moves nobody");
  const el = (localName, dataset = {}, href = null) => ({ localName, dataset, hasAttribute: () => href !== null, getAttribute: () => href });
  const click = (...path) => {
    const e = Object.assign(new Event("click", { cancelable: true }), { clientX: 200, clientY: 100, composedPath: () => path });
    Object.defineProperty(e, "isTrusted", { value: true });
    stage.listeners.dispatchEvent(e);
    return e.defaultPrevented;
  };
  assert.equal(click(el("b"), el("button", { go: "shop" }), {}), false);
  assert.deepEqual(visits(), [["shop", [20, 20]]]);
  stage.names.goLater("again");
  assert.equal(visits().length, 1, "one click, one visit");
  assert.equal(click(el("a", {}, "https://example.com")), true);
  assert.equal(visits().length, 1);
  assert.equal(click(el("a", {}, "/p/attic")), true);
  assert.deepEqual(visits().at(-1), ["attic", [20, 20]]);
  click(el("p"));
  stage.names.goLater("game-over");
  assert.equal(visits().at(-1)[0], "game-over");
});

test("what follows `await use` runs in a turn of its own piece, and everything a 3D piece holds is let go", async () => {
  const lost = [];
  const stage = await openStage(CALM);
  const gl = () => ({ getExtension: () => ({ loseContext: () => lost.push("lost") }) });
  stage.realContext.make = gl;
  const cube = piece("cube", `<canvas></canvas><script>const Lib = await use("matter"); said.push(typeof Lib.Engine.create); root.querySelector("canvas").getContext("webgl");</script>`);
  const bad = piece("bad", `<script>try { await use("jquery"); } catch (e) { said.push(e.message); }</script>`);
  await stage.send(stage.sheet({ pieces: [cube, bad] }));
  await stage.letRun();
  assert.deepEqual(stage.heard.filter((m) => m.lib).map((m) => m.lib), ["matter", "jquery"]);
  await stage.send({ lib: "matter", texts: ["this.Matter = { Runner: {}, Render: {}, Engine: { create() {} } }"] });
  await stage.send({ lib: "jquery", error: "there is no jquery" });
  assert.deepEqual(said, []);
  assert.deepEqual(await stage.letRun(), ["job-cube", "job-bad"]);
  assert.deepEqual(said.splice(0), ["function", "use: there is no jquery"]);
  assert.deepEqual(lost, []);
  await stage.send(stage.sheet());
  assert.deepEqual(lost, ["lost"]);
});

test("beyond the limit the oldest 3D piece becomes a picture and starts again when there is room", async () => {
  const stage = await openStage({ matchMedia: (q) => ({ matches: /coarse|reduced-motion/.test(q) }) });
  stage.realContext.make = () => ({ getExtension: () => null, drawImage: () => said.push("picture") });
  const cubes = Array.from({ length: 7 }, (_, i) => piece(`cube${i}`, `<canvas></canvas><script>said.push(${i}); root.querySelector("canvas").getContext("webgl");</script>`));
  await stage.send(stage.sheet({ pieces: cubes }));
  await stage.letRun();
  assert.deepEqual(said.splice(0), [0, 1, 2, 3, 4, 5, 6, "picture"]);
  await stage.send(stage.sheet({ pieces: cubes.slice(0, 6) }));
  await stage.letRun();
  assert.deepEqual(said.splice(0), [0]);
  await stage.frame();
  assert.deepEqual(names(stage), cubes.slice(0, 6).map((p) => p.name), "in its old place");
});

test("the effects reach the whole page and leave nothing behind", async () => {
  const stage = await openStage();
  const cat = piece("cat", `<script>said.push("cat")</script>`), dog = piece("dog", "<b>");
  const tilt = piece("effects", `<style></style><script>
    page.style.filter = "invert(1)"; page.classList.add("mad"); document.documentElement.setAttribute("style", "x");
    for (const el of pieces()) { el.style.rotate = "9deg"; el.dataset.hit = 1; }
    said.push(pieces().map((el) => el.dataset.name).join(), root.host);
    (function f() { said.push(pieces().length); requestAnimationFrame(f); })();</script>`);
  await stage.send(stage.sheet({ pieces: [cat, tilt, dog] }));
  await stage.letRun();
  assert.deepEqual(said.splice(0), ["cat", "cat,dog", undefined, 2]);
  assert.deepEqual(names(stage), ["cat", "dog"], "they are not a piece on the page");
  const [page, overlay] = stage.document.body.children, inside = [...page.children].map((el) => el.children[0]);
  assert.equal(overlay.id, "effects");
  await stage.send(stage.sheet({ pieces: [cat, tilt, dog, piece("new", "")] }));
  await stage.frame();
  assert.deepEqual(said.splice(0), [3], "a newcomer is there on the next frame");

  await stage.send(stage.sheet({ pieces: [cat, dog] }));
  const after = stage.document.body.children;
  assert.equal(after.length, 1);
  assert.notEqual(after[0], page);
  assert.deepEqual([after[0].className, after[0].style.filter], ["page", undefined]);
  assert.deepEqual(stage.outers().map((el) => [el.dataset.name, el.style.rotate, el.dataset.hit]), [["cat", undefined, undefined], ["dog", undefined, undefined]]);
  assert.deepEqual(stage.outers().map((el) => el.children[0]), inside, "the pieces themselves go on as they were");
  assert.equal(stage.document.documentElement.getAttribute("style"), null);
  await stage.frame();
  await stage.letRun();
  assert.deepEqual(said, []);
});

test("in a comparison the effects of the bigger side are shown, and those of a draft never", async () => {
  const stage = await openStage();
  const old = piece("effects", `<script>said.push("old")</script>`), young = piece("effects", `<script>said.push("young")</script>`);
  await stage.send(stage.sheet({ pieces: [old], previews: [{ id: "x", name: "effects", box: [0, 0, 9, 9], html: "" }] }));
  await stage.letRun();
  assert.deepEqual(names(stage), []);
  assert.deepEqual(said.splice(0), ["old"]);
  await stage.send(stage.sheet({ past: true, pieces: [old], after: [young], changed: ["effects"], split: 60 }));
  for (const split of [55, 45, 40, 70]) { await stage.send({ split }); await stage.letRun(); }
  assert.deepEqual(said.splice(0), ["old", "young", "old"]);
});

test("a new version smashes the old one, whose code has stopped and is not in the pieces", async () => {
  const timers = [];
  const stage = await openStage({ setTimeout: (fn) => timers.push(fn), clearTimeout: (id) => { timers[id - 1] = () => {}; } });
  const old = piece("cat", `<b></b><canvas></canvas><iframe></iframe><script>said.push("old"); (function f() { said.push("old frame"); requestAnimationFrame(f); })();</script>`);
  const young = piece("cat", `<i></i><script>said.push("young")</script>`);
  await stage.send(stage.sheet({ pieces: [old] }));
  await stage.letRun();
  assert.deepEqual(said.splice(0), ["old", "old frame"]);
  await stage.send(stage.sheet({ pieces: [young] }));
  assert.equal(stage.wrecks().length, 0, "the old one stays until the new one can be seen");
  await stage.frame();
  assert.deepEqual(await stage.letRun(), ["job-cat", "job-cat"]);
  assert.deepEqual(said.splice(0), ["young"]);
  await stage.frame();
  const [wreck, ...more] = stage.wrecks();
  assert.equal(more.length, 0);
  assert.equal(wreck.inert, true);
  assert.ok(wreck.children.length > 1, "several shards");
  const copies = [...wreck.children].map((shard) => [...shard.children[0].shadowRoot.children].map((el) => el.tagName));
  assert.ok(copies.every((tags) => tags.join() === "b,canvas"), "what could run or load something is left out");
  assert.deepEqual(names(stage), ["cat"]);
  timers.forEach((fn) => fn());
  assert.equal(stage.wrecks().length, 0);
});

test("a copy of a piece brings none of its handlers along", async () => {
  const stage = await openStage();
  await stage.send(stage.sheet({ pieces: [piece("cat", `<img onerror="1" autofocus="" alt="x">`)] }));
  await stage.send(stage.sheet());
  const [img] = stage.wrecks()[0].children[0].children[0].shadowRoot.children;
  assert.deepEqual(img.getAttributeNames(), ["alt"]);
});

test("a wiped page falls in few pieces, and nothing is smashed in the past, on the way to another page or for those who want calm", async () => {
  const many = Array.from({ length: 24 }, (_, i) => piece(`p${i}`, "<b></b>"));
  const stage = await openStage();
  await stage.send(stage.sheet({ pieces: many }));
  await stage.send(stage.sheet());
  assert.deepEqual(stage.wrecks().map((w) => w.children.length), many.map(() => 1));
  for (const [first, then] of [[{}, { past: true }], [{ past: true }, {}], [{}, { page: "shop" }]]) {
    const other = await openStage();
    await other.send(other.sheet({ pieces: many.slice(0, 2), ...first }));
    await other.send(other.sheet(then));
    assert.equal(other.wrecks().length, 0);
  }
  const calm = await openStage(CALM);
  await calm.send(calm.sheet({ pieces: many.slice(0, 2) }));
  await calm.send(calm.sheet());
  assert.equal(calm.wrecks().length, 0);
});
