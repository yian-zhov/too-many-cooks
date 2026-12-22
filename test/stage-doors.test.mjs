// The ways out of the stage that are closed: what the policy leaves open, and scripts that are not the site's own.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { originsFor } from "../server/origins.mjs";
import { createSite } from "./site.mjs";

const doors = async () => (await import("../public/stage-doors.js")).closeDoors;

function openWindow() {
  class Element { attachShadow(init) { this.init = init; return init; } setHTMLUnsafe() {} setHTML() {} streamHTMLUnsafe() {} getHTML() { return "x"; } insertAdjacentHTML() { return "in"; } get innerHTML() { return "inner"; } }
  class ShadowRoot { setHTMLUnsafe() {} setHTML() {} get innerHTML() { return "inner"; } }
  class Document { static parseHTMLUnsafe() {} static parseHTML() {} open() {} write() {} writeln() {} createElement() { return "made"; } }
  return { Element, ShadowRoot, Document, Clipboard: class { read() {} readText() {} writeText() { return "copied"; } }, RTCPeerConnection: class {}, webkitRTCPeerConnection: class {}, EditContext: class {} };
}

test("WebRTC, a rewritten document, the clipboard and hidden fields are closed for good", async () => {
  const win = openWindow(), { Element, ShadowRoot, Document, Clipboard } = win;
  (await doors())(win);
  const closed = [[win, "RTCPeerConnection"], [win, "webkitRTCPeerConnection"], [win, "EditContext"], [Document.prototype, "open"], [Document.prototype, "write"], [Document.prototype, "writeln"], [Clipboard.prototype, "read"], [Clipboard.prototype, "readText"],
    [Document, "parseHTMLUnsafe"], [Document, "parseHTML"], [Element.prototype, "setHTMLUnsafe"], [Element.prototype, "setHTML"], [Element.prototype, "streamHTMLUnsafe"], [ShadowRoot.prototype, "setHTMLUnsafe"], [ShadowRoot.prototype, "setHTML"]];
  for (const [home, name] of closed) {
    assert.equal(name in home, false, `${name} is not even there, so a piece that asks for it first does without`);
  }
  const el = new Element();
  assert.deepEqual([el.attachShadow({ mode: "closed", delegatesFocus: true }), el.innerHTML, el.getHTML(), el.insertAdjacentHTML(), new Clipboard().writeText(), new Document().createElement()], [{ mode: "open", delegatesFocus: true }, "inner", "x", "in", "copied", "made"]);
  assert.throws(() => { Element.prototype.attachShadow = () => {}; }, TypeError);
});

test("a door that does not close stops the stage before any piece runs", async () => {
  const win = openWindow(), close = await doors();
  Object.defineProperty(win, "RTCPeerConnection", { value: class {}, configurable: false });
  assert.throws(() => close(win), TypeError);
});

test("a browser that has none of these is left alone", async () => {
  const win = {};
  (await doors())(win);
  assert.deepEqual(win, {});
});

test("the policy names the scripts it is given and allows no other", () => {
  const { stagePolicy } = originsFor({}, 1, ["AAA=", "BBB="]), scripts = /script-src ([^;]*)/.exec(stagePolicy)[1];
  assert.equal(scripts, "'sha256-AAA=' 'sha256-BBB=' 'unsafe-eval' blob:");
});

test("the stage and the trial are sent with the hash of each script in them, and a changed one would not run", { timeout: 20_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "cooks-")), site = createSite();
  t.after(() => rm(dir, { recursive: true }));
  await site.start(t, dir, { DEMO: "1" });
  const hashOf = (code) => `'sha256-${createHash("sha256").update(code).digest("base64")}'`;
  for (const path of ["/stage", "/trial"]) {
    const res = await fetch(`${site.base}${path}`), html = await res.text(), policy = res.headers.get("content-security-policy");
    const allowed = /script-src ([^;]*)/.exec(policy)[1].split(" "), codes = [...html.matchAll(/<script[^>]*>([^]*?)<\/script>/g)].map(([, code]) => code);
    assert.ok(codes.length > 0);
    for (const code of codes) {
      assert.ok(allowed.includes(hashOf(code)), `${path}: its own script runs`);
      assert.equal(allowed.includes(hashOf(`${code} `)), false, "one more space, and it is another script");
    }
    assert.equal(allowed.includes("'unsafe-inline'"), false);
  }
});
