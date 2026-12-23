// How much may be added to the history in one day.
import test from "node:test";
import assert from "node:assert/strict";
import { TABLES } from "../server/language.mjs";
import { createDaily, DAY_MS, MOST_DAILY } from "../server/daily.mjs";
import { createKitchen } from "../server/kitchen.mjs";
import { createWorld } from "../server/world.mjs";
import { planText } from "./fake-model.mjs";

const NOON = Date.UTC(2026, 11, 22, 12), KB = 1000;
let n = 0;
function setup({ most, history, at = NOON } = {}) {
  const clock = { t: at }, now = () => clock.t, world = createWorld({ now, history, daily: createDaily({ now, ...(most && { most }) }) });
  const put = (author, address = null, size = KB, more) => world.land({ action: "put", page: "home", target: `n${++n % 9}`, box: [0, 0, 9, 9], html: "x".repeat(size), author, prompt: "p", jobId: `j${n}`, address, ...more });
  const why = (author, address = null, page = "home") => world.refusal({ author, address }, page);
  return { clock, world, put, why };
}
const SMALL = { author: 10 * KB, address: 20 * KB, site: 50 * KB };

test("the numbers are those of the design", () => assert.deepEqual(MOST_DAILY, { author: 2_000_000, address: 20_000_000, site: 200_000_000 }));

test("a browser, an address and the site each have their own limit, and what lies on the page does not matter", () => {
  const { put, why } = setup({ most: SMALL });
  for (let i = 0; i < 9; i++) put("ann", "A1");
  assert.equal(why("ann", "A1"), "day-full", "nine times 1,000 characters and what the log says around them");
  assert.equal(why("ann", "A2"), "day-full");
  assert.equal(why("bob", "A1"), null, "she has not used up what the people around her have");
  for (let i = 0; i < 9; i++) put(`b${i}`, "A1");
  assert.equal(why("new", "A1"), "day-full", "a new browser does not help");
  assert.equal(why("new", "A2"), null);
  assert.equal(why("new"), null);
  for (let i = 0; i < 30; i++) put(`c${i}`, `B${i}`);
  assert.equal(why("new", "A2"), "day-full");
});

test("bytes are counted, not characters, and server code as well", () => {
  const { put, why } = setup({ most: SMALL });
  put("ann", null, 1, { html: "锅".repeat(3400) });
  put("bob", null, 1, { code: "x".repeat(10 * KB) });
  assert.deepEqual([why("ann"), why("bob")], ["day-full", "day-full"]);
});

test("the day ends at midnight UTC", () => {
  const { clock, put, why } = setup({ most: SMALL, at: Date.UTC(2026, 11, 22, 23, 59, 59, 999) });
  put("ann", "A1", 30 * KB);
  assert.deepEqual([why("ann", "A2"), why("bob", "A1")], ["day-full", "day-full"]);
  clock.t++;
  assert.equal(new Date(clock.t).toISOString(), "2026-12-23T00:00:00.000Z");
  assert.deepEqual([why("ann", "A2"), why("bob", "A1")], [null, null]);
  put("ann", "A1", 9 * KB); put("ann", "A1", KB);
  assert.equal(why("ann", "A1"), "day-full", "and the new day counts for itself");
  clock.t += DAY_MS;
  assert.equal(why("ann", "A1"), null);
});

test("a restart keeps what browsers and the site have used today, from the log; addresses begin anew", () => {
  const first = setup({ most: SMALL, at: NOON - DAY_MS });
  for (let i = 0; i < 6; i++) first.put(`old${i}`, "A1", 9.9 * KB);
  first.clock.t = NOON;
  first.put("ann", "A1", 10 * KB); first.put("bob", "A1", 9 * KB); first.put("bob", "A1", KB);
  const log = () => JSON.parse(JSON.stringify(first.world.events));
  const second = setup({ most: SMALL, history: log() });
  assert.deepEqual(["ann", "bob", "old0", "new"].map((who) => second.why(who, "A1")), ["day-full", "day-full", null, null]);
  for (let i = 0; i < 3; i++) first.put(`c${i}`, "A2", 9.9 * KB);
  assert.equal(setup({ most: SMALL, history: log() }).why("new"), "day-full");
  assert.equal(setup({ most: SMALL, history: log(), at: NOON + DAY_MS }).why("ann"), null);
});

test("bringing a version back writes it once more, so it counts for whoever asks and where; moving things back does, too", () => {
  const { world, put, why } = setup({ most: SMALL });
  put("ann", "A1", 4 * KB, { target: "cat" }); put("ann", "A1", 4 * KB, { target: "cat" });
  assert.equal(world.restore("ann", 1, undefined, world.refusal, "A2"), "ok");
  assert.equal(why("ann", "A1"), "day-full");
  assert.equal(world.restore("ann", 2, undefined, world.refusal, "A2"), "day-full");
  put("bob", "A2", 9.9 * KB, { target: "dog" });
  assert.equal(why("new", "A1"), null);
  put("cat", "A2", 9 * KB, { target: "hat" });
  assert.equal(why("new", "A2"), "day-full", "her 4 KB, his and those of a third");
  const other = setup({ most: SMALL });
  other.put("eve", null, KB, { target: "cat" });
  other.world.land({ action: "move", page: "home", boxes: { cat: [9, 9, 9, 9] }, seen: { cat: [0, 0, 9, 9] }, author: "bob", prompt: "p", jobId: "m" });
  other.put("eve", null, 10 * KB, { target: "dog" });
  assert.equal(other.world.restore("eve", 2, undefined, other.world.refusal), "day-full");
  assert.equal(other.world.restore("bob", 2, undefined, other.world.refusal), "live");
});

test("what the site and its owner do is nobody's, and always possible", () => {
  const { world, put, why } = setup({ most: SMALL });
  put("ann", null, 4 * KB, { target: "cat", jobId: "good" }); put("bob", null, KB, { target: "cat", jobId: "bad" });
  for (let i = 0; i < 6; i++) { assert.ok(world.takedown("good", "home")); world.allow("good"); }
  assert.equal(why("ann"), null);
  world.quarantine("bad");
  assert.equal(world.pieces["home/cat"].jobId, "good");
  assert.equal(why("ann"), null);
});

test("a prompt that waited is refused before anything is paid for, and one that is being written still lands", async () => {
  const daily = createDaily({ most: SMALL }), world = createWorld({ daily }), k = createKitchen({ world, burners: 1 }), gate = Promise.withResolvers(), steps = [];
  const cook = { async triage({ prompt }) { steps.push(prompt); return planText({ target: prompt }); }, async* write() { await gate.promise; yield `{}\n${"x".repeat(11 * KB)}`; } };
  k.submit("first", "ann", cook); k.submit("second", "ann", cook);
  gate.resolve();
  for (let i = 0; i < 400 && k.jobs.some((j) => !["live", "failed"].includes(j.stage)); i++) await new Promise((r) => { setTimeout(r, 5); });
  assert.deepEqual(k.jobs.map((j) => [j.prompt, j.stage, j.why]), [["first", "live", undefined], ["second", "failed", "day-full"]]);
  assert.deepEqual(steps, ["first"]);
});

test("the words say when it starts again", () => {
  for (const [lang, words] of Object.entries(TABLES)) assert.ok(words["why-day-full"]?.includes("UTC"), lang);
});
