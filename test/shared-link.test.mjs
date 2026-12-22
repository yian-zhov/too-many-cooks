// The main page as someone sees it who has followed a link to one change.
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { menuFor, PROVIDERS } from "../server/cook-model.mjs";
import { wordsFor } from "../server/language.mjs";
import { openBrowser } from "./fake-dom.mjs";

const words = wordsFor("en"), t = (key) => words.words[key];
const cat = { page: "shop", name: "cat", box: [0, 0, 9, 9], html: "x", rev: 2, jobId: "j2" };
const rows = [{ rev: 1, t: "put", page: "home", name: "hat", at: 0, prompt: "hat" }, { rev: 2, t: "put", page: "shop", name: "cat", at: 0, prompt: "cat" }];
let works = [{ page: "home", name: "hat", live: null, versions: [{ rev: 3, prompt: "a red hat", at: 0 }, { rev: 1, prompt: "a hat", at: 0 }] }];
let answer = () => Response.json({});
const browser = await openBrowser({ words, menu: { demo: true, providers: menuFor(PROVIDERS) }, path: "/s/2", shared: { page: "shop", rev: 2 }, async answer(url) {
  if (url.startsWith("/history")) return Response.json(rows);
  if (url.startsWith("/at")) return Response.json(url.includes("rev=2") ? [cat] : []);
  if (url.startsWith("/mine")) return Response.json(works);
  return answer();
} });
const { $, sources, location, requests, copied } = browser;
await import("../public/shell.js");
const settle = () => sleep(5);
const restores = () => requests.filter((r) => r.url.startsWith("/restore")).map((r) => JSON.parse(r.body));

test("the link opens its page and that change, before and after", async () => {
  await settle();
  assert.match(sources[0].url, /page=shop$/);
  assert.equal($("time").hidden, false);
  assert.equal($("compare").getAttribute("aria-pressed"), "true");
  assert.ok($("what").textContent.includes("cat"));
  assert.equal(location.pathname, "/s/2", "the address can be sent on");
});

test("links to the change on screen and to the whole replay are copied", async () => {
  await $("share").onclick();
  await $("share-play").onclick();
  assert.deepEqual(copied, ["http://localhost/s/2", "http://localhost/play"]);
  assert.equal($("shared").textContent, t("copied"));
});

test("back to now, the address is that of the page", () => {
  $("replay").onclick();
  assert.equal($("time").hidden, true);
  assert.equal(location.pathname, "/p/shop");
});

test("my work puts a version back where it was, or here", async () => {
  $("my-work").onclick();
  await settle();
  assert.equal($("works").open, true);
  const buttons = () => [...$("works-list").querySelectorAll("button")];
  assert.deepEqual(buttons().map((b) => b.textContent), [t("put-back"), t("put-here"), t("put-back"), t("put-here")]);
  answer = () => Response.json({ error: "fast" }, { status: 429 });
  await buttons()[0].onclick();
  assert.equal($("works-say").textContent, t("too-fast"));
  answer = () => Response.json({});
  works = [{ ...works[0], live: 3 }];
  await buttons()[0].onclick();
  assert.ok($("works-list").textContent.includes(t("works-live")));
  assert.deepEqual(buttons().map((b) => b.textContent), [t("put-here"), t("put-back"), t("put-here")]);
  await buttons()[0].onclick();
  assert.deepEqual(restores(), [{ rev: 3 }, { rev: 3 }, { rev: 3, page: "shop" }]);
  works = [{ page: "shop", name: "*", live: null, versions: [{ rev: 4, prompt: "three columns", at: 0 }] }];
  $("my-work").onclick(); await settle();
  assert.deepEqual([buttons().map((b) => b.textContent), $("works-list").textContent.includes(t("piece-layout"))], [[t("put-back")], true], "a layout belongs to its page");
  works = [];
  $("my-work").onclick();
  await settle();
  assert.equal($("works-say").textContent, t("works-none"));
});
