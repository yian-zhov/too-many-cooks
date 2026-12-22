// Reporting a piece, a prompt or a sticker, in a stand-in for a browser.
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { createWords } from "../public/i18n.js";
import { REASONS } from "../server/reports.mjs";
import { NOTE_CHARS } from "../server/reports.mjs";
import { wordsFor } from "../server/language.mjs";
import { El, openBrowser } from "./fake-dom.mjs";

const browser = await openBrowser({ words: wordsFor("en"), menu: {}, answer: () => Response.json({}) });
const { $ } = browser, words = createWords(wordsFor("en")), { t } = words;
const { createReport } = await import("../public/report.js");

const posts = [], pointed = [];
let answer = () => Response.json({}), screen = [];
const report = createReport({ $, words, things: () => screen, point: (box) => pointed.push(box), post: async (body) => { posts.push(body); return answer(); } });
const job = (id, more) => ({ kind: "job", id, text: `text ${id}`, ...more });
const radios = (box) => $(box).find("input");
const pick = (box, value) => { for (const i of radios(box)) i.checked = i.value === value; radios(box).find((i) => i.value === value).onchange?.(); };
const send = async () => { await $("report-form").requestSubmit(); await sleep(1); };

test("one thing, one reason and a few words go to the server, and what became of it is said", async () => {
  report.flag(job("j1"), Object.assign(new El("q"), { id: "p1" })).onclick();
  assert.equal($("report").open, true);
  assert.ok($("report-what").textContent.includes("text j1"));
  assert.equal($("report-which").hidden, true, "there is nothing to choose");
  assert.deepEqual(radios("report-reasons").map((i) => i.value), REASONS, "the reasons the server knows");
  assert.equal(radios("report-reasons").every((i) => i.required && i.name === "report-reason" && !i.checked), true, "the browser asks for one");
  pick("report-reasons", "scam");
  $("report-note").value = " look ";
  await send();
  assert.deepEqual(posts, [{ kind: "job", id: "j1", reason: "scam", note: "look" }]);
  assert.equal($("report-say").textContent, t("report-sent"));
  assert.equal($("report-fields").hidden, true);
  assert.equal(El.focused, $("report-close"), "the button that was pressed has gone");
  await send();
  assert.equal(posts.length, 1);
  $("report").close();
});

test("every refusal is told as it is, and what may work later can be tried again", async () => {
  const no = (error, status) => () => Response.json({ error }, { status });
  for (const [reply, word, over] of [[no("fast", 429), "too-fast", false], [no("unknown", 404), "report-unknown", true], [no("down", 410), "report-down", true], [no("report", 400), "retry", false], [() => { throw new Error("offline"); }, "retry", false], [() => new Response("<html>", { status: 502 }), "retry", false]]) {
    report.open([job("j2")]);
    assert.deepEqual([$("report-say").textContent, $("report-note").value, $("report-fields").hidden], ["", "", false], "each time a fresh form");
    answer = reply;
    pick("report-reasons", "other");
    $("report-note").value = "why";
    await send();
    assert.deepEqual([$("report-say").textContent, $("report-say").dataset.kind, $("report-fields").hidden, $("report-note").value], [t(word), "wrong", over, "why"], word);
    $("report").close();
  }
  answer = () => Response.json({});
});

test("two clicks send one report", async () => {
  let go;
  answer = () => new Promise((r) => { go = () => r(Response.json({})); });
  report.open([job("j3")]);
  pick("report-reasons", "illegal");
  const before = posts.length, first = send();
  await sleep(1);
  await send();
  assert.equal(posts.length, before + 1);
  assert.equal($("report-send").getAttribute("aria-disabled"), "true");
  go(); await first;
  answer = () => Response.json({});
  $("report").close();
});

test("an answer about one thing is not told about the next", async () => {
  let go;
  answer = () => new Promise((r) => { go = () => r(Response.json({ error: "down" }, { status: 410 })); });
  report.open([job("j4")]);
  pick("report-reasons", "illegal");
  const late = send();
  await sleep(1);
  $("report").close();
  report.open([job("j5")]);
  go(); await late;
  assert.deepEqual([$("report-say").textContent, $("report-fields").hidden], ["", false]);
  answer = () => Response.json({});
  $("report").close();
});

test("the flag above the page offers what is on it, each prompt once, and points at the chosen one", async () => {
  screen = [job("a", { name: "title", box: [0, 0, 50, 9] }), job("b", { name: "cat", box: [5, 5, 9, 9] }), job("a", { name: "hat", box: [1, 1, 1, 1] })];
  $("flag").onclick();
  assert.equal($("report-which").hidden, false);
  assert.deepEqual(radios("report-things").map((i) => i.value), ["a", "b"]);
  assert.ok($("report-things").textContent.includes(t("piece-title")) && $("report-things").textContent.includes("text b"));
  pick("report-things", "b");
  assert.deepEqual(pointed.at(-1), [5, 5, 9, 9]);
  pick("report-reasons", "privacy");
  await send();
  assert.equal(posts.at(-1).id, "b");
  $("report").close();
  assert.equal(pointed.at(-1), null);
});

test("on an empty page there is nothing to report, and that is said", () => {
  screen = [];
  $("flag").onclick();
  assert.deepEqual([$("report").open, $("report-say").textContent, $("report-fields").hidden], [true, t("report-none"), true]);
  $("report").close();
});

test("what is taken down leaves the open form", () => {
  screen = [job("a"), job("b")];
  $("flag").onclick();
  report.drop(["a"]);
  assert.deepEqual(radios("report-things").map((i) => i.value), ["b"]);
  report.drop(["b"]);
  assert.deepEqual([$("report-say").textContent, $("report-what").textContent + $("report-things").textContent], [t("report-down"), ""]);
  $("report").close();
});

test("the words of the crowd stay text, and another language keeps what was chosen", () => {
  report.open([job("x", { text: "<img src=x>" })]);
  assert.equal($("report-what").find("img").length, 0);
  assert.ok($("report-what").textContent.includes("<img src=x>"));
  pick("report-reasons", "scam");
  words.use(wordsFor("de"));
  report.retell();
  assert.ok($("report-reasons").textContent.includes(wordsFor("de").words["report-scam"]));
  assert.equal(radios("report-reasons").find((i) => i.checked).value, "scam");
  words.use(wordsFor("en"));
  $("report").close();
});

test("the button beside a prompt says which prompt it is about", () => {
  const button = report.flag(job("j9"), Object.assign(new El("q"), { id: "p9" }));
  assert.deepEqual([button.type, button.textContent, button.getAttribute("aria-describedby")], ["button", t("report"), "p9"]);
  assert.equal(Number($("report-note").getAttribute("maxlength") ?? NOTE_CHARS), NOTE_CHARS);
});
