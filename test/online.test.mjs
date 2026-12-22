// The number of people on this page, and on the whole site beside it.
import test from "node:test";
import assert from "node:assert/strict";
import { createWords } from "../public/i18n.js";
import { createOnline } from "../public/online.js";
import { TABLES, wordsFor } from "../server/language.mjs";
import { El } from "./fake-dom.mjs";

// `tick(ms)` moves the clock and draws the frame that was asked for.
function setup({ calm = false, lang = "en" } = {}) {
  const box = new El("p"), moves = [];
  let now = 0, frame = null;
  box.hidden = true;
  globalThis.document = { createElement: (tag) => Object.assign(new El(tag), { animate: () => moves.push(tag) }) };
  globalThis.requestAnimationFrame = (fn) => { frame = fn; return 1; };
  globalThis.cancelAnimationFrame = () => { frame = null; };
  performance.now = () => now;
  const words = createWords(wordsFor(lang));
  const online = createOnline({ $: () => box, words, calm: () => calm });
  const tick = (ms) => { now += ms; const due = frame; frame = null; due?.(); };
  return { box, moves, words, online, tick, big: () => box.querySelector("b").textContent, site: () => box.querySelector("small").textContent };
}

test("the big number is this page's, and the whole site's is always beside it", () => {
  const { box, online, big, site } = setup();
  online.update({ people: 3, here: 3 });
  assert.equal(box.hidden, false);
  assert.deepEqual([big(), box.querySelector("span").textContent, site()], ["3", "3 on this page", "3 online in total"]);
});

test("the big number runs when this page's changes, and only then", () => {
  const { online, tick, moves, big, site } = setup();
  online.update({ people: 100, here: 10 });
  assert.deepEqual([big(), moves], ["10", []], "the first number is simply there");
  online.update({ people: 120, here: 10 });
  assert.deepEqual([big(), site(), moves], ["10", "120 online in total", []]);
  online.update({ people: 130, here: 20 });
  assert.deepEqual([big(), site(), moves], ["10", "130 online in total", ["span", "i"]]);
  tick(200);
  const midway = Number(big());
  assert.ok(midway > 10 && midway < 20, big());
  online.update({ people: 131, here: 20 });
  assert.deepEqual([Number(big()), site(), moves.length], [midway, "131 online in total", 2], "news of the site does not start the run again");
  tick(400);
  assert.equal(big(), "20");
});

test("with less motion the number is simply the new one", () => {
  const { online, moves, big } = setup({ calm: true });
  online.update({ people: 5, here: 1 });
  online.update({ people: 5, here: 4 });
  assert.deepEqual([big(), moves], ["4", []]);
});

test("the change of language keeps both numbers", () => {
  const { online, words, big, site } = setup();
  online.update({ people: 12, here: 4 });
  words.use(wordsFor("ar"));
  online.retell();
  assert.deepEqual([big(), site()], [words.number(4), words.t("online", { n: 12 })]);
});

test("in every language the two numbers are told apart by their words", () => {
  for (const lang of Object.keys(TABLES)) {
    const { online, words, box, big, site } = setup({ lang });
    online.update({ people: 7, here: 7 });
    assert.equal(big(), words.number(7), lang);
    assert.equal(box.querySelector("span").textContent, words.t("here", { n: 7 }), lang);
    assert.notEqual(site(), box.querySelector("span").textContent, lang);
  }
});
