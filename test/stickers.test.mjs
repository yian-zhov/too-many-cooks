// The pack, its budget and its files, and the studio where stickers are drawn. No network here.
import test from "node:test";
import assert from "node:assert/strict";
import { appendFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { TABLES } from "../server/language.mjs";
import { createReactions, SITE_BYTES, VIEWER_BYTES } from "../server/reactions.mjs";
import { readSticker, WHYS } from "../server/sticker-check.mjs";
import { openPack } from "../server/sticker-disk.mjs";
import { createStudio, MAX_ANSWER } from "../server/sticker-studio.mjs";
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

function studio(options = {}) {
  const added = [], pack = createStudio({ add: (one) => added.push(one), ...options });
  const make = (author, draw) => { const lines = []; return { lines, end: pack.make({ author, prompt: `for ${author}`, cook: { draw }, tell: (line) => lines.push(line) }) }; };
  return { added, make };
}
const answer = (text) => async function* ({ onUsage }) { for (let i = 0; i < text.length; i += 9) yield text.slice(i, i + 9); onUsage({ usd: 0.001 }); };
const fails = (error) => async function* () { yield "<svg"; throw error; };
const quiet = (t) => t.mock.method(console, "warn", () => {});

test("its maker hears every step, and the id before anything else", async () => {
  const { added, make } = studio();
  const slow = async function* (order) { yield "<svg "; await sleep(600); yield* answer(SVG.slice(5))(order); };
  const { lines, end } = make("ann", slow);
  await end;
  assert.match(lines[0].id, /^~/);
  assert.deepEqual([...new Set(lines.slice(1).map((l) => l.stage))], ["thinking", "drawing", "live"]);
  assert.deepEqual(lines.at(-1), { stage: "live", usd: 0.001 });
  assert.deepEqual(added, [{ id: lines[0].id, by: "ann", name: "for ann", art }]);
});

test("each way to fail has its own reason, and nothing gets into the pack", async (t) => {
  quiet(t);
  const { added, make } = studio({ limitMs: 200 });
  const never = async function* ({ signal }) { await sleep(5000, undefined, { signal }); yield ""; };
  const cases = [
    [answer("No."), "declined"], [answer("<svg>"), "unreadable"], [answer(SVG.replaceAll("circle", "script")), "not-allowed"], [answer(`<svg viewBox="0 0 9 9"><circle r="4"/></svg>`), "still"],
    [answer("x".repeat(MAX_ANSWER + 9)), "too-big"], [fails(Object.assign(new Error(), { kind: "other", detail: "stream ended with length" })), "too-big"],
    [fails(Object.assign(new Error(), { kind: "key" })), "model-key"], [fails(Object.assign(new Error(), { kind: "balance" })), "model-balance"], [fails(Object.assign(new Error(), { kind: "rate" })), "model-rate"],
    [fails(new Error("sk-secret")), "broken"], [never, "timeout"],
  ];
  for (const [draw, why] of cases) {
    const { lines, end } = make("ann", draw);
    await end;
    assert.deepEqual([lines.at(-1).stage, lines.at(-1).why], ["failed", why]);
    assert.equal(JSON.stringify(lines).includes("sk-secret"), false);
    for (const words of Object.values(TABLES)) assert.ok(words[`sticker-${why}`] ?? words[`why-${why}`], why);
  }
  assert.equal(added.length, 0);
  for (const why of WHYS) assert.ok(cases.some(([, w]) => w === why), why);
});

test("one for each person, a fixed number at once, and the others know how many are ahead", async () => {
  const { added, make } = studio({ most: 1 });
  let go;
  const gate = new Promise((r) => { go = r; });
  const wait = async function* (order) { await gate; yield* answer(SVG)(order); };
  const [ann, bob, cid] = ["ann", "bob", "cid"].map((who) => make(who, wait));
  assert.equal(make("ann", wait).end, "busy");
  assert.equal(make("bob", wait).end, "busy");
  assert.deepEqual([bob.lines.at(-1), cid.lines.at(-1)], [{ stage: "queued", ahead: 0 }, { stage: "queued", ahead: 1 }]);
  for (let i = 0; i < 98; i++) assert.notEqual(make(`p${i}`, wait).end, "full");
  assert.equal(make("one too many", wait).end, "full");
  go();
  await Promise.all([ann.end, bob.end, cid.end]);
  assert.deepEqual(added.slice(0, 3).map((one) => one.by), ["ann", "bob", "cid"]);
  assert.ok(cid.lines.some((l) => l.stage === "queued" && l.ahead === 0));
});
