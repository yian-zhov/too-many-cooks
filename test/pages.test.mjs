// Going from page to page in the real main page script.
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { menuFor, PROVIDERS } from "../server/cook-model.mjs";
import { wordsFor } from "../server/language.mjs";
import { toName } from "../public/places.js";
import { openBrowser } from "./fake-dom.mjs";

const words = wordsFor("en"), t = (key) => words.words[key];
const rows = [{ rev: 1, t: "put", page: "home", name: "cat", box: [0, 0, 9, 9], prompt: "cat", job: "j1", at: 0, fresh: true }, { rev: 2, t: "put", page: "shop", name: "sign", box: [10, 10, 9, 9], prompt: "shop", job: "j2", at: 0, fresh: true }];
const at = { home: [{ page: "home", name: "cat", box: [0, 0, 9, 9], html: "x", rev: 1 }], shop: [{ page: "shop", name: "sign", box: [0, 0, 9, 9], html: "y", rev: 2 }] };
const browser = await openBrowser({ words, menu: { demo: true, providers: menuFor(PROVIDERS) }, async answer(url) {
  const q = new URL(url, "http://x").searchParams;
  return Response.json(url.startsWith("/history") ? rows : url.startsWith("/at") ? at[q.get("page")].filter((p) => p.rev <= q.get("rev")) : {});
} });
const { $, sources, location } = browser;
await import("../public/shell.js");

const stage = $("stage").children[0].contentWindow, sheets = () => stage.heard.filter((m) => m.pieces);
const fromStage = (data) => browser.page.dispatchEvent(Object.assign(new Event("message"), { source: stage, data }));
const job = (id, page) => ({ id, page, prompt: id, stage: "writing", box: [0, 0, 9, 9], tail: "", chars: 1 });
const server = (state, source = sources.at(-1)) => source.onmessage({ data: JSON.stringify({ people: 1, here: 1, queued: 0, duels: [], jobs: [], order: (state.jobs ?? []).map((j) => j.id), previews: [], ...state }) });
const shared = (frame, source = sources.at(-1)) => source.dispatchEvent(Object.assign(new Event("shared"), { data: JSON.stringify(frame) }));
const click = { clientX: 144, clientY: 90, preventDefault() {} };
const links = () => [...$("place-list").querySelectorAll("a")];

test("the entry lists the pages and shows where something is cooking", () => {
  fromStage({ ready: true });
  assert.equal(sheets().length, 0, "nothing is known yet");
  shared({ rooms: [], set: [["home/cat", "k", 1]] });
  server({ page: "home", pages: [["home", 2], ["shop", 1]], pieces: at.home, news: rows, rev: 2, jobs: [job("j3", "shop")] });
  assert.equal($("pages").textContent, `${t("page-home")}2`);
  assert.deepEqual(links().map((a) => [a.href, a.textContent]), [["/", `${t("page-home")}2 people`], ["/p/shop", "shop1 person"]]);
  assert.equal($("pages").classList.contains("busy"), true);
  assert.deepEqual(sheets()[0].shared.set, [["home/cat", "k", 1]]);
  assert.equal(sheets()[0].enter, null);
  assert.ok($("log").textContent.includes("shop"), "the list says which page");
  assert.equal($("spots").querySelectorAll("p").length, 0);
});

test("every page says how many people are on it, and nobody is a number too", () => {
  const counts = () => links().map((a) => [a.querySelector("span").textContent, a.querySelector("span").classList.contains("none")]);
  server({ page: "home", pages: [["home", 2], ["shop", 0]], pieces: at.home, news: rows, rev: 2 });
  assert.deepEqual(counts(), [["2 people", false], ["0 people", true]]);
  server({ page: "home", pages: [["home", 2], ["shop", 1]], pieces: at.home, news: rows, rev: 2 });
  assert.deepEqual(counts(), [["2 people", false], ["1 person", false]]);
});

test("a page with nothing on it yet is in the list with everyone who is there", () => {
  server({ page: "home", here: 3, pages: [["home", null], ["shop", 1]], pieces: [], news: rows, rev: 2 });
  assert.deepEqual(links().map((a) => a.querySelector("span").textContent).sort(), ["1 person", "3 people"]);
});

test("a visit changes the address, keeps the old page until the new one is here, and brings its own data", () => {
  links()[1].onclick(click);
  assert.equal(location.pathname, "/p/shop");
  assert.equal(sources[0].closed, true);
  assert.match(sources[1].url, /page=shop$/);
  const before = sheets().length;
  shared({ rooms: [], set: [["shop/sign", "n", 7]] });
  assert.equal(sheets().length, before);
  assert.equal(stage.heard.some((m) => !m.pieces && m.shared), false, "the old page never sees the new data");
  server({ page: "shop", pages: [["home", 1], ["shop", 2]], pieces: at.shop, news: rows, rev: 2 });
  const sheet = sheets().at(-1);
  assert.deepEqual([sheet.page, sheet.enter, sheet.pieces[0].name, sheet.shared.set], ["shop", [10, 10], "sign", [["shop/sign", "n", 7]]]);
  server({ page: "shop" });
  assert.equal(sheets().at(-1).enter, null);
  assert.equal(sheets().at(-1).shared, undefined);
  shared({ set: [["shop/sign", "n", 8]] });
  assert.deepEqual(stage.heard.at(-1), { shared: { set: [["shop/sign", "n", 8]] } });
});

test("back goes back, and an empty page says so", () => {
  location.pathname = "/";
  browser.page.dispatchEvent(new Event("popstate"));
  assert.match(sources.at(-1).url, /page=home$/);
  server({ page: "home", pieces: [], news: rows, rev: 2 });
  $("place-name").value = "Pet Shop";
  $("place-new").onsubmit({ preventDefault() {} });
  assert.equal(location.pathname, "/p/pet-shop");
  server({ page: "pet-shop", pages: [["home", 0]], pieces: [], news: rows, rev: 2 });
  assert.equal($("hello").hidden, false);
  assert.equal($("hello").textContent, t("page-empty"));
  assert.deepEqual(links().map((a) => a.href), ["/", "/p/pet-shop"], "the page you are on is listed before it exists");
  $("place-name").value = "宠物";
  $("place-new").onsubmit({ preventDefault() {} });
  assert.equal($("place-rule").hidden, false);
  assert.deepEqual(["  Café №1!", "9 lives", "home", "x".repeat(50), "--"].map(toName), ["cafe-no1", "lives", "home", "x".repeat(32), null]);
});

test("the crowd's code moves a visitor only right after a click", () => {
  fromStage({ visit: "shop", at: [1, 2] });
  assert.equal(location.pathname, "/p/pet-shop");
  browser.gesture.isActive = true;
  for (const visit of ["../x", "Shop", { a: 1 }]) fromStage({ visit, at: [1, 2] });
  assert.equal(location.pathname, "/p/pet-shop");
  fromStage({ visit: "shop", at: ["x", 2] });
  assert.equal(location.pathname, "/p/shop");
  server({ page: "shop", pieces: at.shop, news: rows, rev: 2 });
  assert.deepEqual(sheets().at(-1).enter, [50, 50]);
});

test("comparing a change of another page goes there first, and the story follows the pages", async () => {
  const cat = [...$("log").querySelectorAll("li")].find((li) => li.textContent.includes("cat"));
  cat.querySelector("button").onclick();
  await sleep(5);
  assert.equal(location.pathname, "/");
  let sheet = sheets().at(-1);
  assert.deepEqual([sheet.past, sheet.page, sheet.changed], [true, "home", ["cat"]]);
  $("compare").onclick();
  $("next").onclick();
  await sleep(5);
  sheet = sheets().at(-1);
  assert.deepEqual([sheet.page, sheet.pieces.map((p) => p.name)], ["shop", ["sign"]]);
  fromStage({ visit: "shop", at: [1, 2] });
  assert.equal(location.pathname, "/", "nothing on a replayed page leads anywhere");
  server({ page: "home", pieces: at.home, news: rows, rev: 2 });
  $("replay").onclick();
  sheet = sheets().at(-1);
  assert.deepEqual([sheet.past, sheet.page, sheet.enter], [false, "home", null]);
  assert.ok(sheet.shared);
});
