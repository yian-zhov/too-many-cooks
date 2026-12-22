// What people need who do not see the page or do not use a mouse.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { createEntered } from "../public/entered.js";
import { SYSTEM } from "../server/instructions.mjs";
import { tokensOf } from "../server/tokens.mjs";
import { NOTE_CHARS } from "../server/reports.mjs";

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
const EMPTY = new Set(["meta", "link", "input", "br", "path", "circle"]);

// The tags around each element with an id.
function parents() {
  const open = [], found = new Map();
  for (const [, closes, name, rest] of html.replace(/<!--.*?-->|<script.*?<\/script>/gs, "").matchAll(/<(\/?)(\w+)([^>]*)>/g)) {
    if (closes) { while (open.length && open.pop().name !== name); continue; }
    const id = / id="([\w-]+)"/.exec(rest)?.[1];
    if (id) found.set(id, [...open, { name, rest }]);
    if (!EMPTY.has(name)) open.push({ name, rest });
  }
  return found;
}
const isLandmark = ({ name, rest }) => ["main", "header", "nav", "aside"].includes(name) || (["section", "form"].includes(name) && /data-t-label=/.test(rest)) || name === "dialog";

test("everything on the page is in a landmark, there is one main, and one heading above all", () => {
  const all = parents();
  for (const id of ["prompt", "tray", "hello", "fx", "stage", "duels", "skip", "feed", "time", "pack", "online", "flag", "place-list", "report-note"]) assert.ok(all.get(id)?.some(isLandmark), id);
  assert.equal(html.match(/<main\b/g).length, 1);
  const outside = html.replace(/<dialog.*?<\/dialog>/gs, "");
  assert.equal(outside.match(/<h1\b/g).length, 1);
  assert.match(outside, /<main>\s*<button id="skip"[^>]*><\/button>\s*<h1[^>]* data-t="title"/);
  assert.match(html, new RegExp(`<textarea id="report-note"[^>]*maxlength="${NOTE_CHARS}"`));
  assert.match(html, /<label for="report-note"/);
});

test("the ring around the crowd's page comes with the Tab key, and not with a click", async () => {
  const page = new EventTarget(), frame = {}, shown = [];
  const at = { activeElement: null };
  const entered = createEntered({ page, document: at, frame: () => frame, show: (on) => shown.push(on) });
  const key = (type, name) => page.dispatchEvent(Object.assign(new Event(type), { key: name }));
  const leave = async (to) => { page.dispatchEvent(new Event("blur")); at.activeElement = to; await sleep(2); };
  await leave(frame);
  assert.equal(shown.at(-1) ?? false, false, "a click");
  key("keydown", "Tab");
  await leave(frame);
  assert.equal(shown.at(-1), true);
  page.dispatchEvent(new Event("focus"));
  assert.equal(shown.at(-1), false);
  key("keydown", "Tab"); key("keyup", "Tab");
  await leave(frame);
  assert.equal(shown.at(-1), false, "Tab went to a button of ours, and a click came later");
  key("keydown", "Tab");
  await leave({});
  assert.equal(shown.at(-1), false, "to another window");
  key("keydown", "Tab");
  await leave(frame);
  entered.clear();
  assert.equal(shown.at(-1), false, "a new stage has no focus in it");
});

test("the model is asked for things everyone can use, in few words", () => {
  const [, asked] = /^(- Everyone[^\n]*)$/m.exec(SYSTEM);
  for (const word of [/keyboard/, /aria-label/, /focus/, /contrast/, /prefers-reduced-motion/]) assert.match(asked, word);
  assert.ok(tokensOf(asked) < 110, `${tokensOf(asked)} tokens, which every prompt pays for`);
});
