// The site comes back with newer files: a page that is open loads itself again, once, and what was being typed is still there.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { menuFor, PROVIDERS } from "../server/cook-model.mjs";
import { wordsFor } from "../server/language.mjs";
import { El, openBrowser } from "./fake-dom.mjs";
import { createSite } from "./site.mjs";

const KEY = "sk-not-a-real-key";
let pages = 0;
// Every page runs scripts of its own, as after a real load.
async function openPage(more = {}) {
  El.focused = undefined;
  const browser = await openBrowser({ words: wordsFor("en"), menu: { demo: false, providers: menuFor(PROVIDERS) }, answer: async () => Response.json({ id: "x" }), ...more });
  browser.storage["key.deepseek"] = KEY;
  await import(`../public/shell.js?page=${++pages}`);
  const source = () => browser.sources.at(-1), send = (event, data) => source().dispatchEvent(new MessageEvent(event, { data }));
  const news = () => source().onmessage({ data: JSON.stringify({ page: "home", people: 1, here: 1, queued: 0, duels: [], gone: [], jobs: [], order: [], previews: [], pieces: [], pages: [["home", 1]], news: [] }) });
  return { ...browser, get reloads() { return browser.reloads; }, source, send, news, cut: () => { source().dispatchEvent(new Event("error")); browser.page.dispatchEvent(new Event("online")); } };
}

// Before any page is opened: that puts a fetch of its own in place.
test("the page and its stream name the same version, the stream before anything else, and no cache may keep the page", async (t) => {
  const site = createSite(), dir = await mkdtemp(join(tmpdir(), "cooks-"));
  t.after(() => rm(dir, { recursive: true }));
  await site.start(t, dir, { DEMO: "1" });
  const versions = [];
  for (const path of ["/", "/p/shop"]) {
    const res = await fetch(site.base + path);
    assert.equal(res.headers.get("cache-control"), "no-store", path);
    versions.push(/<meta id="version" name="version" content="([0-9a-f]{16})">/.exec(await res.text())?.[1]);
  }
  const stop = new AbortController(), { body } = await fetch(`${site.base}/events?me=ann`, { signal: stop.signal });
  let text = "";
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) { text += chunk; if (text.includes("\n\n")) break; }
  stop.abort();
  assert.ok(versions[0] && versions[0] === versions[1], String(versions));
  assert.equal(text.slice(0, text.indexOf("\n\n")), `event: version\ndata: ${versions[0]}`);
});

test("the same version changes nothing, however often the page connects", async () => {
  const p = await openPage();
  for (let i = 0; i < 3; i++) { p.send("version", "v1"); p.news(); p.cut(); }
  p.send("version", "v1"); p.news();
  assert.deepEqual([p.reloads, p.$("cut-off").hidden, p.source().closed], [0, true, undefined]);
});

test("another version loads the page again, once, and nothing more is read from it", async () => {
  const p = await openPage();
  p.send("version", "v1"); p.news(); p.cut();
  p.send("version", "v2");
  assert.deepEqual([p.reloads, p.source().closed, p.$("cut-off").hidden], [1, true, false]);
  const { length } = p.sources;
  p.page.dispatchEvent(new Event("online"));
  document.dispatchEvent(new Event("visibilitychange"));
  document.dispatchEvent(new Event("compositionend"));
  assert.deepEqual([p.reloads, p.sources.length], [1, length]);
});

test("it waits for the end of a word that is being composed", async () => {
  const p = await openPage();
  document.dispatchEvent(new Event("compositionstart"));
  p.send("version", "v2");
  assert.equal(p.reloads, 0);
  document.dispatchEvent(new Event("compositionend"));
  assert.equal(p.reloads, 1);
});

test("it waits until an open dialog is closed", async () => {
  for (const id of ["panel", "report", "works"]) {
    const p = await openPage();
    p.$(id).showModal();
    p.send("version", "v2");
    assert.equal(p.reloads, 0, id);
    p.$(id).close();
    assert.equal(p.reloads, 1, id);
  }
});

test("it waits for a prompt that is on its way, and one that was refused is not lost", async () => {
  const answer = Promise.withResolvers(), p = await openPage({ answer: () => answer.promise });
  p.$("prompt").value = "a red cat";
  const sent = p.$("ask").onsubmit(new Event("submit"));
  p.send("version", "v2");
  assert.deepEqual([p.reloads, p.$("prompt").value], [0, ""]);
  answer.resolve(new Response("{}", { status: 502 }));
  await sent;
  assert.deepEqual([p.reloads, p.$("prompt").value], [1, "a red cat"]);
});

test("what is typed up to the last moment, the cursor and the page are there again, and no key is written down", async () => {
  const p = await openPage({ path: "/p/shop" });
  p.$("apikey").value = "sk-half-pasted";
  p.$("prompt").value = "half a sent";
  p.$("prompt").focus();
  p.send("version", "v2");
  p.$("prompt").value = "half a sentence"; // The old page is there until the new one arrives.
  p.$("prompt").setSelectionRange(5, 6);
  p.$("place-name").value = "att";
  p.page.dispatchEvent(new Event("pagehide"));
  const kept = JSON.stringify(p.session);
  assert.ok(kept.includes("half a sentence") && !kept.includes("sk-"), kept);

  const next = await openPage({ path: location.pathname, version: "v2", session: p.session });
  const { value, selectionStart, selectionEnd } = next.$("prompt");
  assert.deepEqual([value, selectionStart, selectionEnd, document.activeElement === next.$("prompt")], ["half a sentence", 5, 6, true]);
  assert.equal(next.$("place-name").value, "att");
  assert.match(next.source().url, /page=shop$/);
  assert.equal(next.session.getItem("typed"), null, "used once");
  next.send("version", "v2"); next.news();
  assert.equal(next.reloads, 0);
});

test("a page that is left for another reason writes nothing down", async () => {
  const p = await openPage();
  p.$("prompt").value = "half";
  p.page.dispatchEvent(new Event("pagehide"));
  assert.equal(p.session.getItem("typed"), null);
});

test("the version stands for what browsers are sent: any file, its name, and the menu", async (t) => {
  const { buildOf } = await import("../server/build.mjs");
  const dir = await mkdtemp(join(tmpdir(), "cooks-"));
  t.after(() => rm(dir, { recursive: true }));
  await mkdir(join(dir, "i18n"));
  await writeFile(join(dir, "a.js"), "one"); await writeFile(join(dir, "i18n", "en.json"), "{}");
  const first = buildOf(dir, "menu");
  assert.match(first, /^[0-9a-f]{16}$/);
  assert.equal(buildOf(dir, "menu"), first);
  assert.notEqual(buildOf(dir, "other menu"), first);
  await writeFile(join(dir, "i18n", "en.json"), "{ }");
  const second = buildOf(dir, "menu");
  assert.notEqual(second, first);
  await rm(join(dir, "a.js")); await writeFile(join(dir, "b.js"), "one");
  assert.notEqual(buildOf(dir, "menu"), second);
});
