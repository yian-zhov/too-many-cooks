import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { checkScript, createScope, given, runIn } from "../public/piece-scope.js";

function setup() {
  const document = Object.assign(new EventTarget(), { title: "t", find(x) { return this === document ? x : "wrong this"; } });
  const window = Object.assign(new EventTarget(), {
    document, setTimeout, clearTimeout, setInterval, clearInterval, Date, innerWidth: 390,
    requestAnimationFrame: (fn) => setTimeout(fn, 1), cancelAnimationFrame: clearTimeout,
  });
  const heard = [];
  const press = (on = document) => { const e = new Event("keydown", { cancelable: true }); on.dispatchEvent(e); return e; };
  const piece = (code) => { const s = createScope(window); runIn({ ...s.names, heard }, code); return s; };
  return { window, document, heard, press, piece };
}

test("listeners on document and window stop with their piece, and only with theirs", () => {
  const { window, heard, press, piece } = setup();
  const old = piece(`
    document.addEventListener("keydown", () => heard.push("document"));
    window.addEventListener("keydown", () => heard.push("window"), true);
    self.addEventListener("keydown", () => heard.push("self"), { passive: true });
    addEventListener("keydown", () => heard.push("bare"));
    window.document.addEventListener("keydown", () => heard.push("window.document"));`);
  piece(`document.addEventListener("keydown", () => heard.push("other piece"))`);
  press(); press(window);
  assert.deepEqual(heard.splice(0).sort(), ["bare", "document", "other piece", "self", "window", "window.document"]);
  old.stop();
  press(); press(window);
  assert.deepEqual(heard, ["other piece"]);
});

test("an onkeydown handler stops too, can be replaced, and can cancel the key", () => {
  const { heard, press, piece } = setup();
  const s = piece(`document.onkeydown = () => heard.push("first"); document.onkeydown = () => { heard.push("second"); return false; };
    heard.push(typeof document.onkeydown)`);
  assert.equal(press().defaultPrevented, true);
  assert.deepEqual(heard.splice(0), ["function", "second"]);
  s.stop();
  assert.equal(press().defaultPrevented, false);
  assert.deepEqual(heard, []);
});

test("a script can still remove its own listener or bring its own signal", () => {
  const { heard, press, piece } = setup();
  piece(`const f = () => heard.push("f"); document.addEventListener("keydown", f); document.removeEventListener("keydown", f);
    const c = new AbortController(); document.addEventListener("keydown", () => heard.push("g"), { signal: c.signal }); c.abort();`);
  press();
  assert.deepEqual(heard, []);
});

test("timers stop with the piece, also those reached through window or started afterwards", async () => {
  const { heard, piece } = setup();
  const s = piece(`setInterval(() => heard.push("interval"), 2); window.setInterval(() => heard.push("window interval"), 2);
    (function loop() { heard.push("frame"); requestAnimationFrame(loop); })();`);
  await sleep(20);
  for (const kind of ["interval", "window interval", "frame"]) assert.ok(heard.includes(kind), kind);
  s.stop();
  s.names.setTimeout(() => heard.push("after stop"), 1);
  s.names.window.setInterval(() => heard.push("after stop"), 1);
  heard.length = 0;
  await sleep(20);
  assert.deepEqual(heard, []);
});

test("document and window otherwise behave as before, and a script may reuse any given name", () => {
  const { document, heard, piece } = setup();
  piece(`heard.push(document.find("x"), window.innerWidth, new window.Date(0).getTime(), document instanceof EventTarget, window.window === window); document.title = "new"; window.mine = 1; heard.push(window.mine, "mine" in window);`);
  assert.deepEqual(heard.splice(0), ["x", 390, 0, true, true, 1, true]);
  assert.equal(document.title, "new");
  piece(`const self = 1, document = 2; heard.push(self + document); // the end`);
  assert.deepEqual(heard, [3]);
});

test("a script is checked with the very names it will be given", () => {
  const { window } = setup();
  const names = Object.keys(given(createScope(window), { root: 1, shared: 2 }));
  for (const name of ["root", "shared", "window", "self", "document", "requestAnimationFrame", "addEventListener"]) assert.ok(names.includes(name), name);
  assert.doesNotThrow(() => checkScript(names.map((n) => `const ${n} = 1;`).join("")));
  assert.throws(() => checkScript("let a; let a;"), SyntaxError);
  assert.doesNotThrow(() => checkScript("throw new Error('never run')"));
});
