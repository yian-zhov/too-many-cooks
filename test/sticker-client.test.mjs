// The pack in the tray, making a sticker, and the pictures that are drawn in the air. Runs in a stand-in for a browser.
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { DRAW_MS } from "../public/errand.js";
import { createWords } from "../public/i18n.js";
import { ModelError } from "../public/provider-stream.js";
import { FRAMES } from "../public/sticker-film.js";
import { wordsFor } from "../server/language.mjs";
import { readSticker } from "../server/sticker-check.mjs";
import { El, openBrowser } from "./fake-dom.mjs";

const art = readSticker(`<svg viewBox="0 0 9 9"><circle r="4"><animate attributeName="r" values="1;4;1" dur="1s"/></circle></svg>`);
const browser = await openBrowser({ words: wordsFor("en"), menu: {}, answer: () => new Response("{}") });
const { $ } = browser, words = createWords(wordsFor("en")), { t } = words;
const { createStickers } = await import("../public/stickers.js");
const { createSheets, COLUMNS, MOST_SHEETS, SIDE } = await import("../public/sticker-sheets.js");

const pack = { rev: 1, stickers: [{ id: "~a", by: "abc123", name: "a cat", uses: 1200 }, { id: "~b", by: "def456", name: "a hat", uses: 3 }] };
const reactions = { picked: null, chosen: [], dropped: [], choose(id, face, detail) { this.picked = id; this.chosen.push([id, face, detail]); }, drop(id) { this.dropped.push(id); } };
const my = new Set(["~b"]), asked = [], loads = [], posts = [];
const HOW = { provider: "p", model: "m" };
let order = () => HOW, reply = () => new Response("{}"), done = () => Response.json({ ok: true, usd: 0.002 }), model = async (provider, body, { onText }) => { onText("<svg"); return { usage: null, finish: "stop" }; }, calm = false, now = pack;
const stickers = createStickers({ $, words, calm: () => calm, reactions: () => reactions, order: () => order(), askKey: (how) => asked.push(how), mine: { has: (id) => my.has(id), add: (id) => my.add(id) },
  load: async (path) => { loads.push(path); if (path === "/stickers") return now; return art; }, post: async (path, body) => { posts.push([path, body]); return path === "/sticker" ? reply() : done(); }, ask: (...question) => model(...question) });
const cells = () => [...$("pack-list").children];
const settle = () => sleep(10);
const asked1 = (id) => () => Response.json({ id, ticket: `t${id}`, body: { model: "m" } });
const order1 = async (text) => { $("sticker-ask").value = text; await $("sticker-form").onsubmit(new Event("submit")); await settle(); };

test("the pack opens above the tray, with maker and uses, and what is mine is marked", async () => {
  assert.equal($("pack").hidden, true);
  assert.equal(loads.length, 0, "nothing is fetched before");
  $("pack-open").onclick({ detail: 1 });
  await settle();
  assert.equal($("pack").hidden, false);
  assert.equal($("pack-open").getAttribute("aria-expanded"), "true");
  assert.deepEqual(cells().map((c) => [...c.children].map((el) => el.textContent)), [["", "a cat", t("sticker-by", { name: "abc123" }), "×1,200"], ["", "a hat", t("mine"), "×3"]]);
  assert.deepEqual(cells().map((c) => c.tabIndex), [0, -1], "one stop for Tab");
});

test("a sticker is picked as a picture, never as part of the page", async () => {
  cells()[0].onclick({ detail: 1 });
  await settle();
  const [[id, face, detail]] = reactions.chosen;
  assert.deepEqual([id, detail], ["~a", 1]);
  assert.match(face, /^<svg [^>]*width="48"/);
  assert.match(cells()[0].children[0].src, /^data:image\/svg\+xml,.*animate/);
  assert.equal(cells().every((c) => c.find("svg").length === 0), true);
  stickers.drawPicked();
  assert.deepEqual(cells().map((c) => c.getAttribute("aria-pressed")), ["true", "false"]);
  calm = true;
  cells()[1].onclick({ detail: 0 });
  await settle();
  assert.equal(cells()[1].children[0].src.includes("animate"), false, "nothing moves for those who do not want it");
  calm = false;
});

test("new counts are put in place, and another pack is not fetched at once", async () => {
  stickers.onNews({ rev: 1, uses: [["~a", 1300], ["~unknown", 5]] });
  assert.equal(cells()[0].children[3].textContent, "×1,300");
  const before = loads.length;
  stickers.onNews({ rev: 2, uses: [] });
  await settle();
  assert.equal(loads.length, before);
});

test("the arrow keys walk the pack, the other way round from right to left", () => {
  const press = (key, target) => { $("pack-list").onkeydown({ key, target, preventDefault() {} }); return cells().indexOf(El.focused); };
  assert.equal(press("ArrowRight", cells()[0]), 1);
  assert.equal(press("ArrowRight", cells()[1]), 1, "it ends there");
  assert.equal(press("Home", cells()[1]), 0);
  document.documentElement.dir = "rtl";
  assert.equal(press("ArrowLeft", cells()[0]), 1);
  document.documentElement.dir = "ltr";
});

test("without a key the panel is opened, and the order goes out by itself afterwards", async () => {
  order = () => null;
  await order1("a dancing cat");
  assert.equal(posts.length, 0);
  assert.equal(asked.length, 1);
  order = () => HOW;
  reactions.picked = null;
  reply = asked1("~c");
  now = { rev: 3, stickers: [{ id: "~c", by: "zzz", name: "a dancing cat", uses: 0 }, ...pack.stickers] };
  await asked[0].ready();
  await settle();
  assert.deepEqual(posts, [["/sticker", { prompt: "a dancing cat", ...HOW }], ["/sticker/done", { ticket: "t~c", text: "<svg", usage: null }]]);
  assert.equal($("sticker-say").textContent, t("sticker-done"));
  assert.match($("sticker-more").textContent, /\$0\.002/);
  assert.equal($("sticker-ask").value, "");
  assert.equal(cells()[0].children[2].textContent, t("mine"));
  assert.equal(reactions.picked, "~c", "mine is in my hand");
});

test("while it is drawn the steps are shown, and there is only one at a time", async () => {
  let say, end;
  reply = asked1("~d");
  model = (provider, body, { onText }) => new Promise((resolve) => { say = onText; end = () => resolve({ usage: null, finish: "stop" }); });
  $("sticker-ask").value = "a frog";
  const over = $("sticker-form").onsubmit(new Event("submit"));
  await settle();
  assert.equal($("sticker-say").textContent, t("stage-thinking"));
  assert.deepEqual([$("sticker-bar").hidden, $("sticker-make").disabled], [false, true]);
  say("<circle");
  assert.equal($("sticker-say").textContent, t("sticker-drawing"));
  assert.match($("sticker-more").textContent, /0.*<circle/);
  const before = posts.length;
  await $("sticker-form").onsubmit(new Event("submit"));
  assert.equal(posts.length, before);
  done = () => { throw new Error("offline"); };
  end();
  await over;
  assert.equal($("sticker-say").textContent, t("sticker-lost"), "nobody here knows what became of it");
  assert.equal($("sticker-ask").value, "a frog", "nothing typed is lost");
});

test("every refusal and failure says why, and trouble with the key leads to the panel", async () => {
  const no = (error, status) => () => new Response(JSON.stringify({ error }), { status }), brings = (said) => [asked1("~e"), undefined, () => Response.json(said)];
  const fails = (err) => [asked1("~e"), async () => { throw err; }, () => Response.json({ why: "declined" })];
  const ends = [[[no("fast", 429)], t("too-fast")], [[no("network-busy", 429)], t("why-network-busy")], [[no("full", 503)], t("full")], [[no(undefined, 500)], t("retry")], [[() => { throw new Error("offline"); }], t("retry")],
    [brings({ why: "not-allowed", what: "<script>" }), t("sticker-not-allowed", { what: "<script>" })], [brings({ why: "still" }), t("sticker-still")],
    [[asked1("~e"), async () => ({ usage: null, finish: "length" }), () => Response.json({ why: "unreadable" })], t("sticker-too-big")], [fails(new Error("SECRET")), t("why-broken")], [fails(new ModelError("unreachable")), t("why-model-unreachable")],
    [fails(new ModelError("key")), t("why-model-key"), true], [fails(new ModelError("balance")), t("why-model-balance"), true]];
  for (const [[asks, thinks = async () => ({ usage: null, finish: "stop" }), hears], text, key = false] of ends) {
    [reply, model, done] = [asks, thinks, hears];
    await order1("a frog");
    assert.deepEqual([$("sticker-say").textContent, $("sticker-say").dataset.kind, $("sticker-key").hidden, $("sticker-ask").value], [text, "wrong", !key, "a frog"]);
  }
  assert.deepEqual(posts.at(-1), ["/sticker/done", { ticket: "t~e", text: "", usage: null }], "its place is free again");
  $("sticker-key").onclick();
  assert.equal(asked.at(-1).word, "key-empty");
});

test("a model that takes too long is stopped, the player is told so, and the place is free again", async (test) => {
  const clock = new AbortController(), limits = [];
  test.mock.method(AbortSignal, "timeout", (ms) => { limits.push(ms); return clock.signal; });
  [reply, done] = [asked1("~f"), () => Response.json({ why: "unreadable" })];
  model = (provider, body, { signal, onText }) => new Promise((resolve, reject) => { onText("<svg"); signal.onabort = () => reject(signal.reason); });
  $("sticker-ask").value = "a frog";
  const over = $("sticker-form").onsubmit(new Event("submit"));
  await settle();
  assert.deepEqual([limits, $("sticker-say").textContent], [[DRAW_MS], t("sticker-drawing")]);
  clock.abort();
  await over;
  assert.deepEqual([$("sticker-say").textContent, $("sticker-say").dataset.kind, $("sticker-ask").value, $("sticker-make").disabled], [t("why-timeout"), "wrong", "a frog", false]);
  assert.deepEqual(posts.at(-1), ["/sticker/done", { ticket: "t~f", text: "", usage: null }]);
});

test("a sticker that has left the pack leaves the hand", async () => {
  now = { rev: 9, stickers: pack.stickers };
  stickers.hide();
  $("pack-open").onclick({ detail: 1 });
  await settle();
  assert.ok(reactions.dropped.includes("~c"));
  assert.equal(cells().length, 2);
});

test("in the air a sticker goes through all its pictures, one round after the other", async () => {
  const drawn = [], sheets = createSheets({ load: async () => art, draw: async (pictures) => { drawn.push(pictures); return "sheet"; } });
  assert.equal(sheets.at("~a", 0, 0), null, "nothing until it is drawn");
  await settle();
  assert.equal(drawn.length, 1);
  assert.equal(new Set(drawn[0]).size > FRAMES / 2 - 1, true);
  const places = Array.from({ length: FRAMES * 2 }, (_, i) => sheets.at("~a", ((i + 0.5) * 1000) / FRAMES, 0).slice(1, 3).join());
  assert.equal(new Set(places).size, FRAMES);
  assert.deepEqual(places.slice(0, FRAMES), places.slice(FRAMES));
  assert.deepEqual(sheets.at("~a", 0, 0), ["sheet", 0, 0, SIDE]);
  assert.deepEqual(sheets.at("~a", ((COLUMNS + 1.5) * 1000) / FRAMES, 0), ["sheet", SIDE, SIDE, SIDE]);
});

test("however many stickers fly, only so many are kept, and those in the air keep theirs", async () => {
  const loaded = [], sheets = createSheets({ load: async (id) => { loaded.push(id); if (id === "bad") throw new Error("gone"); return art; }, draw: async () => "sheet" });
  for (let round = 0; round < 5; round++) { for (let i = 0; i < 200; i++) sheets.at(`~${i}`, 0, round * 16); await settle(); }
  assert.equal(loaded.length, MOST_SHEETS);
  assert.ok(sheets.at("~0", 0, 100));
  assert.equal(sheets.at("~100", 0, 5000), null);
  await settle();
  assert.ok(sheets.at("~100", 0, 5000), "a later one takes the place of one that has gone");
  assert.equal(loaded.length, MOST_SHEETS + 1);
  sheets.at("bad", 0, 9000); await settle();
  for (let i = 0; i < 60; i++) assert.equal(sheets.at("bad", 0, 9000 + i), null);
  assert.equal(loaded.filter((id) => id === "bad").length, 1, "one that is gone is not asked for in every frame");
  sheets.ready("bad", 9100); await settle();
  assert.equal(loaded.filter((id) => id === "bad").length, 2, "but again when someone picks it");
});
