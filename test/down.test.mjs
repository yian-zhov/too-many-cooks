// What a browser learns of takedowns from the rows it is sent, also of those it has missed.
import test from "node:test";
import assert from "node:assert/strict";
import { createDown } from "../public/down.js";
import { createHistory } from "../server/history.mjs";
import { createWorld } from "../server/world.mjs";

const put = (rev, job, more) => ({ rev, t: "put", page: "home", name: "cat", box: [0, 0, 9, 9], prompt: `prompt-${job}`, job, at: rev, ...more });
const mark = (rev, t, job) => ({ rev, t, page: "home", job, at: rev });

function setup(whole = []) {
  const told = [], asked = [];
  const down = createDown({ load: async () => { asked.push(1); return whole; }, onChange: ({ went, came }) => told.push([[...went], [...came]]) });
  return { down, told, asked };
}

test("a takedown and its undo are told once, however often the rows are sent", async () => {
  const { down, told, asked } = setup();
  await down.read([put(1, "a"), mark(2, "takedown", "old")]);
  assert.deepEqual([told, down.has("old")], [[], true], "nobody holds anything yet when the page opens");
  await down.read([mark(3, "takedown", "a")]);
  await down.read([mark(2, "takedown", "old"), mark(3, "takedown", "a")]);
  assert.deepEqual([told, down.has("a")], [[[["a"], []]], true]);
  await down.read([mark(4, "allow", "a"), put(5, undefined, { why: "allowed" })]);
  await down.read([mark(3, "takedown", "a"), mark(4, "allow", "a")]);
  assert.deepEqual([told.at(-1), told.length, down.has("a")], [[[], ["a"]], 2, false], "older rows undo nothing");
  assert.equal(asked.length, 0);
});

test("a browser that was away asks for what it has missed", async () => {
  const rows = [put(1, "a"), put(2, "b"), mark(3, "takedown", "a"), mark(4, "takedown", "b"), put(5, "c"), mark(6, "allow", "b")];
  const { down, told, asked } = setup(rows);
  await down.read(rows.slice(0, 2));
  await down.read(rows.slice(5));
  assert.equal(asked.length, 1);
  assert.deepEqual([told, down.has("a"), down.has("b")], [[[["a"], []]], true, false]);
});

test("a row is blanked here just as the server does it", () => {
  const history = createHistory(), world = createWorld({ onEvent: history.add });
  world.land({ action: "put", page: "home", target: "cat", box: [0, 0, 9, 9], html: "x", author: "ann", prompt: "p", jobId: "bad" });
  const { down } = setup(), [before] = history.rows;
  down.read(history.rows.slice());
  assert.equal(down.clean(before), before);
  world.takedown("bad", "home");
  down.read(history.rows.slice(1));
  assert.deepEqual(down.clean(before), history.rows[0]);
  assert.deepEqual(down.clean(history.rows[1]), history.rows[1], "the takedown itself stays what it is");
});
