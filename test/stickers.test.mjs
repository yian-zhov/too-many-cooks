// The pack, its budget and its files, and the studio where stickers are drawn. No network here.
import test from "node:test";
import assert from "node:assert/strict";
import { appendFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DRAW_MS } from "../public/errand.js";
import { TABLES } from "../server/language.mjs";
import { createReactions, SITE_BYTES, VIEWER_BYTES } from "../server/reactions.mjs";
import { readSticker, WHYS } from "../server/sticker-check.mjs";
import { openPack } from "../server/sticker-disk.mjs";
import { createStudio, MAX_ANSWER } from "../server/sticker-studio.mjs";
import { createTickets, WAY_MS } from "../server/tickets.mjs";
import { createPack, newId, NEWS_MS } from "../server/stickers.mjs";

const SVG = `<svg viewBox="0 0 9 9"><circle r="4"><animate attributeName="r" values="1;4;1" dur="1s"/></circle></svg>`;
const art = readSticker(SVG);
const read = (text) => JSON.parse(text.match(/^event: stickers\ndata: (.*)\n\n$/)[1]);
const ids = (pack) => pack.list().stickers.map((s) => s.id);

test("an id is short, plain ASCII, fits into an address and is no built-in reaction", () => {
  for (let i = 0; i < 100; i++) assert.match(newId(), /^~[\w-]{8}$/);
});

test("everyone sees who made what and how often it was thrown, but no whole id", () => {
  const pack = createPack({ start: 7 });
  pack.add({ id: "~a", by: "public-id-of-ann", name: "a cat", art });
  pack.used("~a"); pack.used("~a"); pack.used("~nobody");
  assert.deepEqual(pack.list(), { rev: 8, stickers: [{ id: "~a", by: "public", name: "a cat", uses: 2 }] });
  assert.deepEqual(JSON.parse(pack.art("~a").text), art);
});

test("a full pack loses what nobody has thrown for longest, and a person their own", () => {
  const clock = { t: 0 }, pack = createPack({ most: 4, each: 2, now: () => ++clock.t });
  const add = (id, by) => pack.add({ id, by, name: id, art });
  add("~a1", "ann"); add("~a2", "ann"); add("~b1", "bob"); add("~c1", "cid");
  pack.used("~a1");
  add("~a3", "ann");
  assert.deepEqual(ids(pack).toSorted(), ["~a1", "~a3", "~b1", "~c1"], "ann's older one went, though the pack had others");
  add("~d1", "dan");
  assert.deepEqual(ids(pack).toSorted(), ["~a1", "~a3", "~c1", "~d1"]);
  assert.equal(pack.has("~b1"), false);
});

test("throws are counted together before anyone is told, and only what is new is told", () => {
  const clock = { t: 0 }, pack = createPack({ now: () => clock.t, start: 1 });
  assert.equal(pack.news(1000), "");
  for (const id of ["~a", "~b"]) pack.add({ id, by: "ann", name: id, art });
  assert.deepEqual(read(pack.news(1000)), { rev: 3, uses: [] });
  clock.t += NEWS_MS;
  for (let i = 0; i < 500; i++) pack.used("~a");
  assert.deepEqual(read(pack.news(1000)), { rev: 3, uses: [["~a", 500]] });
  let told = 0;
  for (let i = 0; i < 49; i++) { clock.t += 100; pack.used("~b"); if (pack.news(1000)) told++; }
  assert.equal(told, 0);
  clock.t += 100;
  assert.deepEqual(read(pack.news(1000)).uses, [["~b", 49]]);
});

test("with a full pack flying, viewers and site stay within the bytes that reactions have, and every count gets through", () => {
  for (const [viewers, each] of [[1, VIEWER_BYTES], [2000, 2500], [10_000, 500]]) {
    const clock = { t: 0 }, now = () => clock.t, pack = createPack({ now });
    for (let i = 0; i < 200; i++) pack.add({ id: `~${String(i).padStart(8, "0")}`, by: `p${i}`, name: "x", art });
    const all = ids(pack), box = createReactions({ knows: pack.has, used: pack.used, news: pack.news, now });
    const counts = new Map();
    let bytes = 0;
    for (let tick = 0; tick < 1200; tick++) {
      clock.t += 100;
      if (tick < 300) for (let i = 0; i < 20; i++) box.add(`${tick} ${i}`, { page: "home", hits: all.slice(i * 10, i * 10 + 10).map((id) => [id, 10.1, 20.2]) });
      const sent = box.take(viewers), home = sent("home"), other = sent("shop");
      if (other) assert.match(other.toString(), /^event: stickers\n/, "no reaction of another page");
      if (!home) continue;
      bytes += home.length;
      assert.equal(home.length, Buffer.byteLength(home.toString("latin1")));
      for (const block of home.toString().split("\n\n")) if (block.startsWith("event: stickers")) for (const [id, n] of read(`${block}\n\n`).uses) counts.set(id, n);
      if (tick < 300) assert.ok(bytes <= (each * (clock.t + 1000)) / 1000, `${viewers} viewers: ${bytes} bytes after ${clock.t} ms`);
    }
    assert.ok(each * viewers <= SITE_BYTES);
    if (viewers <= 2000) assert.deepEqual([...counts].toSorted(), pack.list().stickers.map((s) => [s.id, s.uses]).toSorted());
  }
});

test("pack, makers and counts are there after a restart, and what has left is forgotten", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "pack-")), log = join(dir, "events.jsonl");
  t.after(() => rm(dir, { recursive: true }));
  const first = openPack(log, { most: 2 });
  for (const id of ["~a", "~b", "~c"]) first.pack.add({ id, by: `by-${id}`, name: `the ${id}`, art });
  first.pack.used("~b"); first.pack.used("~b");
  first.save();
  const second = openPack(log, { most: 2 });
  assert.deepEqual(second.pack.list().stickers, first.pack.list().stickers);
  assert.equal(second.pack.list().stickers.find((s) => s.id === "~b").uses, 2);
  assert.equal(second.pack.art("~b").text, first.pack.art("~b").text);
  assert.equal((await readFile(`${log}.stickers.jsonl`, "utf8")).includes("~a"), false);
  first.pack.used("~c"); // Thrown after the counts were saved last, then a crash.
  assert.equal(openPack(log).pack.has("~c"), true);
  await appendFile(`${log}.stickers.jsonl`, "{");
  assert.throws(() => openPack(log), SyntaxError, "a damaged file is not taken for an empty pack");
});

function studio({ now, ...options } = {}) {
  const added = [], tickets = createTickets({ now }), pack = createStudio({ add: (one) => added.push(one), tickets, ...options });
  return { added, tickets, pack, order: (author) => pack.order({ author, prompt: `for ${author}`, provider: "deepseek", model: "deepseek-flash" }) };
}
const USAGE = { inputTokens: 1000, cachedTokens: 0, outputTokens: 2000 };

test("the maker gets a question and a ticket, and what it brings is in the pack under its id", () => {
  const { added, tickets, pack, order } = studio(), { id, ticket, body, ...more } = order("ann");
  assert.deepEqual(more, {}, "nothing is written beforehand");
  assert.match(id, /^~/);
  assert.equal(body.model, "deepseek-flash");
  assert.ok(JSON.stringify(body.messages).includes("for ann"));
  assert.equal(tickets.open(ticket, "gemini"), null);
  assert.equal(tickets.open(ticket, "deepseek").size, "write", "it is good for a tunnel to the provider that was chosen");
  const { ok, usd } = pack.done("ann", { ticket, text: SVG, usage: USAGE });
  assert.equal(ok, true);
  assert.ok(usd > 0);
  assert.deepEqual(added, [{ id, by: "ann", name: "for ann", art }]);
});

test("a ticket is good for one drawing, of its maker alone, and not for ever", () => {
  let time = 0;
  const { added, tickets, pack, order } = studio({ now: () => time }), { ticket } = order("ann");
  assert.equal(pack.done("bob", { ticket, text: SVG }), "gone");
  for (const wrong of [{ text: 1 }, {}, { text: SVG, usage: { inputTokens: -1, cachedTokens: 0, outputTokens: 0 } }]) assert.equal(pack.done("ann", { ticket, ...wrong }), "bad");
  assert.equal(pack.done("ann", { ticket, text: SVG }).ok, true);
  for (let i = 0; i < 3; i++) assert.equal(pack.done("ann", { ticket, text: SVG }), "gone");
  assert.equal(added.length, 1);
  for (const none of [undefined, null, "x", "constructor"]) assert.equal(pack.done("ann", { ticket: none, text: SVG }), "gone");
  const other = tickets.give({ author: "ann", tab: null, job: "j", step: "write", size: "write", provider: "deepseek", limitMs: 1000 });
  assert.equal(pack.done("ann", { ticket: other, text: SVG }), "gone", "a ticket for something else draws nothing");
  const late = order("ann");
  time = DRAW_MS + WAY_MS;
  assert.equal(pack.done("ann", { ticket: late.ticket, text: SVG }), "gone");
  assert.equal(added.length, 1);
});

test("whatever a browser brings is looked through, and each way to fail has its own reason", (t) => {
  t.mock.method(console, "warn", () => {});
  const { added, pack, order } = studio();
  const cases = [["No.", "declined"], ["<svg>", "unreadable"], [SVG.replaceAll("circle", "script"), "not-allowed"], [SVG.replace("<circle", "<circle onclick='alert(1)'"), "not-allowed"], [`<svg viewBox="0 0 9 9"><circle r="4"/></svg>`, "still"],
    [SVG + "x".repeat(MAX_ANSWER), "too-big"], ["", "declined"]];
  for (const [text, why] of cases) {
    const said = pack.done("ann", { ticket: order("ann").ticket, text, usage: USAGE });
    if (text.includes("onclick") && said.ok) { assert.equal(JSON.stringify(added.pop()).includes("alert"), false); continue; } // It is left out.
    assert.equal(said.why, why);
    assert.ok(said.usd > 0);
    for (const words of Object.values(TABLES)) assert.ok(words[`sticker-${why}`] ?? words[`why-${why}`], why);
  }
  assert.equal(added.length, 0);
  for (const why of WHYS) assert.ok(cases.some(([, w]) => w === why), why);
});

test("a fixed number is drawn at once, and a place is free again once it is brought, given up or late", (t) => {
  t.mock.method(console, "warn", () => {});
  let time = 0;
  const { tickets, pack, order } = studio({ most: 2, now: () => time }), [a] = [order("ann"), order("bob")];
  assert.equal(pack.isFull, true);
  pack.done("ann", { ticket: a.ticket, text: "" });
  assert.equal(pack.isFull, false);
  order("cid");
  assert.equal(pack.isFull, true);
  time = DRAW_MS + WAY_MS;
  tickets.tick();
  assert.equal(pack.isFull, false);
});
