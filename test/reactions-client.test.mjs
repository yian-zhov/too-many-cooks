// Runs the button, the tray and the layer that takes the clicks, in a stand-in for a browser.
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { REACTIONS } from "../public/reaction-set.js";
import { wordsFor } from "../server/language.mjs";
import { El, openBrowser } from "./fake-dom.mjs";

const browser = await openBrowser({ words: wordsFor("en"), menu: {}, answer: () => new Response("{}") });
const { $, page, storage } = browser;
const { createReactions } = await import("../public/reactions.js");

const sent = [], tossed = [], shown = [], calls = [];
const sky = { ready() {}, toss: (...a) => tossed.push(a), show: (...a) => shown.push(a), dropOthers: () => calls.push("dropOthers"), clear: () => calls.push("clear") };
let answer = async () => ({ wait: 200 }), here = "home";
const make = () => createReactions({ $, storage, sky, onDraw() {}, page: () => here, post: (body) => { sent.push(body); return answer(); }, random: () => 0.5 });
const reactions = make();
$("aim").setPointerCapture = () => {};
$("aim").getBoundingClientRect = () => ({ left: 14, top: 100, width: 1000, height: 500 }); // The page beside the open list.

const faces = () => [...$("faces").children];
const face = (kind) => faces().find((b) => b.dataset.kind === kind);
const pointer = (type, x, y, more = {}) => $("aim").dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { pointerId: 1, button: 0, clientX: x, clientY: y, ...more }));
const key = (target, name, more = {}) => target.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key: name, ...more }));
const click = (el, detail = 1) => el.onclick({ detail });
const rest = () => sleep(300);

test("clicks reach the crowd's page until a reaction is picked, and again after the button or Esc", () => {
  assert.deepEqual([$("aim").hidden, $("tray").hidden, $("react").getAttribute("aria-expanded")], [true, true, "false"]);
  click($("react"));
  assert.deepEqual([$("aim").hidden, $("tray").hidden, $("react").getAttribute("aria-expanded")], [true, false, "true"]);
  assert.equal(faces().length, REACTIONS.size);
  click(face("tomato"));
  assert.equal($("aim").hidden, false);
  assert.deepEqual(faces().filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.dataset.kind), ["tomato"]);
  assert.equal(tossed.length, 0, "picking with a pointer throws nothing yet");
  click($("react"));
  assert.deepEqual([$("aim").hidden, $("tray").hidden], [true, true]);

  click($("react")); click(face("fire"));
  key(page, "Escape", { isComposing: true });
  assert.equal($("aim").hidden, false);
  key(page, "Escape");
  assert.deepEqual([$("aim").hidden, $("tray").hidden, El.focused], [true, true, $("react")]);
  assert.ok(faces().every((b) => b.getAttribute("aria-pressed") === "false"));
});

test("a click is shown at once and sent as percent of the page, whatever its scale", async () => {
  click($("react")); click(face("fire"));
  pointer("pointerdown", 264, 225);
  pointer("lostpointercapture", 264, 225);
  assert.deepEqual(tossed, [["fire", 25, 25]]);
  assert.equal(sent.length, 1, "the first one does not wait");
  assert.deepEqual(sent[0], { page: "home", hits: [["fire", 25, 25]] });
  pointer("pointerdown", 264, 225, { button: 2 });
  assert.equal(tossed.length, 1);
  await rest();
});

test("holding keeps throwing where the pointer is, in a few requests, and stops with it", async () => {
  sent.length = tossed.length = 0;
  pointer("pointerdown", 514, 350);
  pointer("pointermove", 714, 350);
  await sleep(700);
  pointer("lostpointercapture", 714, 350);
  const thrown = tossed.length;
  assert.ok(thrown >= 4 && thrown <= 8, `${thrown} in 0.7 s`);
  assert.ok(Math.abs(tossed.at(-1)[1] - 70) < 4);
  assert.ok(sent.length <= 4, `${sent.length} requests`);
  await rest();
  assert.equal(tossed.length, thrown);
  assert.deepEqual(sent.flatMap((s) => s.hits), tossed);
});

test("the server says how long to collect", async () => {
  sent.length = tossed.length = 0;
  answer = async () => ({ wait: 500 });
  const tap = () => { pointer("pointerdown", 514, 350); pointer("lostpointercapture", 514, 350); };
  tap(); await sleep(20); tap(); tap();
  await sleep(400);
  assert.equal(sent.length, 1);
  await sleep(200);
  assert.deepEqual(sent.map((s) => s.hits.length), [1, 2]);
  answer = async () => ({ wait: 200 });
  await sleep(600);
});

test("a slow line gets one request at a time, and a lost one is not sent again", async () => {
  sent.length = tossed.length = 0;
  let fail;
  answer = () => new Promise((_, no) => { fail = no; });
  const tap = () => { pointer("pointerdown", 514, 350); pointer("lostpointercapture", 514, 350); };
  for (let i = 0; i < 50; i++) tap();
  await rest();
  assert.equal(sent.length, 1);
  answer = async () => ({ wait: 200 });
  fail(new Error("offline"));
  await rest();
  assert.deepEqual(sent.map((s) => s.hits.length), [1, 20], "what waits is cut to what one request may hold");
  assert.equal(tossed.length, 50);
  await rest();
});

test("the keyboard reaches every reaction and throws without a pointer", async () => {
  sent.length = tossed.length = 0;
  click(face("heart"), 0);
  assert.equal(tossed.length, 1);
  const [kind, x, y] = tossed[0];
  assert.ok(kind === "heart" && x > 20 && x < 80 && y > 20 && y < 80);
  const all = [...faces(), $("pack-open"), $("react-mute")];
  assert.deepEqual(all.filter((b) => b.tabIndex === 0).length, 1, "one stop for Tab");
  const press = (from, name) => { $("tray").onkeydown({ target: from, key: name, preventDefault() {} }); return El.focused; };
  assert.equal(press(all[0], "ArrowRight"), all[1]);
  assert.equal(press(all[0], "ArrowLeft"), all.at(-1));
  document.documentElement.dir = "rtl";
  assert.equal(press(all[0], "ArrowLeft"), all[1]);
  document.documentElement.dir = "ltr";
  await rest();
});

test("the others can be turned off with one switch, which the browser remembers", () => {
  const news = [["fire", 1, 5, 5]];
  reactions.show(news);
  assert.deepEqual(shown, [[[{ kind: "fire", count: 1, spots: [[5, 5]], unplaced: 0 }]]]);
  click($("react-mute"));
  assert.equal($("react-mute").getAttribute("aria-pressed"), "true");
  assert.ok(calls.includes("dropOthers"));
  reactions.show(news);
  assert.equal(shown.length, 1);
  make().show(news);
  assert.equal(shown.length, 1, "still off after a reload");
  click($("react-mute"));
  make().show(news);
  assert.equal(shown.length, 2);
});

test("replay and another page end the mode and take the flyers along", () => {
  $("react").onclick({ detail: 1 });
  if ($("tray").hidden) click($("react"));
  click(face("fire"));
  calls.length = 0;
  reactions.rest(true);
  assert.deepEqual([$("aim").hidden, $("tray").hidden, calls], [true, true, ["clear"]]);
  reactions.rest(true);
  assert.deepEqual(calls, ["clear"], "once, though the page is painted often");
  shown.length = 0;
  reactions.show([["fire", 1, 5, 5]]);
  assert.equal(shown.length, 0);
  reactions.rest(false);
  reactions.leave();
  assert.deepEqual(calls, ["clear", "clear"]);
});
