import test from "node:test";
import assert from "node:assert/strict";
import { mergeNews, KEEP } from "../public/feed-list.js";
import { chooseTags } from "../public/spots.js";

const rows = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => ({ rev: from + i, t: "put", prompt: `p${from + i}`, box: [0, 0, 9, 9], job: `j${from + i}` }));

test("news joins the list once, newest first", () => {
  const first = mergeNews([], rows(1, 3));
  assert.deepEqual(first.map((r) => r.rev), [3, 2, 1]);
  assert.deepEqual(mergeNews(first, rows(3, 5)).map((r) => r.rev), [5, 4, 3, 2, 1]);
});

test("after a gap the list starts over instead of hiding the hole", () => {
  assert.deepEqual(mergeNews(mergeNews([], rows(1, 3)), rows(10, 11)).map((r) => r.rev), [11, 10]);
});

test("an evening of news does not grow the list without end", () => {
  let list = [];
  for (let i = 0; i < 2000; i += 10) list = mergeNews(list, rows(i + 1, i + 10));
  assert.equal(list.length, KEEP);
  assert.equal(list[0].rev, 2000);
  assert.equal(mergeNews(list, rows(2001, 2001), Infinity).length, KEEP + 1);
});

test("a rush of changes shows only a few prompts on the page, my own first", () => {
  const news = [...rows(1, 30), { rev: 31, t: "held", prompt: "lost", box: [0, 0, 9, 9] }, { rev: 32, t: "remove", why: "sunk", box: [0, 0, 9, 9] }];
  assert.deepEqual(chooseTags(news, 3, (r) => r.job === "j7").map((r) => r.rev), [7, 30, 29]);
  assert.deepEqual(chooseTags(news, 0, () => true), []);
});
