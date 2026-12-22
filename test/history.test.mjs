import test from "node:test";
import assert from "node:assert/strict";
import { createHistory } from "../server/history.mjs";
import { applyEvent, createWorld, DUEL_MS } from "../server/world.mjs";

const put = (rev, name, html = `h${rev}`, extra = {}) => ({ t: "put", rev, at: rev * 1000, piece: { page: "home", name, box: [0, 0, 1, 1], html, author: "secret-id", prompt: `p${rev}`, jobId: `j${rev}`, rev, at: rev * 1000 }, ...extra });
const story = (n) => Array.from({ length: n }, (_, i) => {
  const rev = i + 1;
  if (rev % 97 === 0) return { t: "wipe", page: "home", rev, at: rev, prompt: "wipe" };
  if (rev % 11 === 0) return { t: "remove", page: "home", rev, at: rev, name: `n${rev % 7}`, prompt: "gone" };
  if (rev % 13 === 0) return { t: "held", page: "home", rev, at: rev, prompt: "lost", duel: { votes: { a: 1, b: 0 }, won: "a" } };
  return put(rev, `n${rev % 7}`);
});

test("any moment equals a replay from the very start", () => {
  const events = story(400);
  const history = createHistory(events.slice(0, 130));
  events.slice(130).forEach(history.add);
  for (let n = 0; n <= 400; n++) {
    const slow = Object.values(events.slice(0, n).reduce(applyEvent, {})).map((p) => p.html);
    assert.deepEqual(history.page(n, "home").map((p) => p.html), slow, `moment ${n}`);
  }
  for (const bad of [-1, 401, 1.5, NaN]) assert.equal(history.page(bad, "home"), null);
});

test("jumping never replays more than a short stretch", () => {
  let reads = 0;
  const events = story(2000).map((e) => new Proxy(e, { get: (o, k) => { if (k === "t") reads++; return o[k]; } }));
  const history = createHistory(events);
  reads = 0;
  history.page(1999, "home");
  assert.ok(reads < 200, `${reads} reads`);
});

test("the list is light: no code and no viewer ids", () => {
  const { rows } = createHistory([put(1, "title"), { t: "remove", page: "home", rev: 2, at: 5, name: "title", why: "sunk" }]);
  assert.deepEqual(rows, [
    { rev: 1, t: "put", page: "home", name: "title", box: [0, 0, 1, 1], prompt: "p1", job: "j1", at: 1000, fresh: true, big: true },
    { rev: 2, t: "remove", page: "home", name: "title", box: [0, 0, 1, 1], at: 5, why: "sunk" }]);
});

test("a rollback is nobody's prompt, and every prompt can be traced to its sender", () => {
  const { rows } = createHistory([put(1, "cat"), put(2, "cat", "old", { why: "quarantine", bad: "j1" }), { t: "wipe", page: "home", rev: 3, at: 3, prompt: "w", jobId: "j3" }]);
  assert.deepEqual(rows.map((r) => [r.prompt, r.job, r.fresh]), [["p1", "j1", true], [undefined, undefined, undefined], ["w", "j3", undefined]]);
  assert.deepEqual(rows[2].box, [0, 0, 100, 100]);
});

test("a changed title or background is a big moment, a repeat or a rollback is not", () => {
  const { rows } = createHistory([put(1, "background", "a"), put(2, "background", "a"), put(3, "background", "b"), put(4, "cat"), put(5, "title", "c", { why: "quarantine", bad: "j9" })]);
  assert.deepEqual(rows.map((r) => Boolean(r.big)), [true, false, true, false, false]);
});

test("a piece that was taken down later comes back without its code", () => {
  const history = createHistory([put(1, "cat"), put(2, "trap", "<script>while(true){}</script>")]);
  history.add({ t: "remove", page: "home", rev: 3, at: 3, name: "trap", why: "quarantine", bad: "j2" });
  assert.deepEqual(history.page(2, "home")[1], { page: "home", name: "trap", box: [0, 0, 1, 1], rev: 2, down: true });
  assert.deepEqual(history.page(3, "home").map((p) => p.name), ["cat"]);
});

test("a page can be sent as the difference from one the viewer holds", () => {
  const history = createHistory([put(1, "cat"), put(2, "dog"), put(3, "cat", "new")]);
  assert.deepEqual(history.page(3, "home", 2), [{ ...history.page(3, "home")[0] }, { rev: 2 }]);
  assert.equal(history.page(3, "home", 99), null);
  assert.equal("author" in history.page(3, "home")[0], false);
});

test("a vote to wipe a page is on record, and a lost one leaves the page alone", () => {
  const clock = { t: 0 };
  const world = createWorld({ now: () => clock.t });
  world.land({ action: "put", page: "home", target: "cat", box: [0, 0, 1, 1], html: "x", author: "ann", prompt: "cat", jobId: "j1" });
  world.land({ action: "wipe", page: "home", target: "*", box: [0, 0, 100, 100], author: "bob", prompt: "wipe it", jobId: "j2" });
  world.vote("home", "v", "a");
  clock.t += DUEL_MS;
  world.tick();
  const row = createHistory(world.events).rows.at(-1);
  assert.deepEqual([row.t, row.page, row.box, row.prompt, row.job, row.duel], ["held", "home", [0, 0, 100, 100], "wipe it", "j2", { votes: { a: 1, b: 0 }, won: "a" }]);
  assert.deepEqual(Object.keys(createHistory(world.events).page(2, "home")).length, 1);
});

test("a moment is one page's pieces, and the list says which page each change was on", () => {
  const away = put(2, "cat", "far");
  const history = createHistory([put(1, "cat"), { ...away, piece: { ...away.piece, page: "shop" } }, { t: "wipe", page: "home", rev: 3, at: 3 }]);
  assert.deepEqual(history.rows.map((r) => [r.page, r.fresh]), [["home", true], ["shop", true], ["home", undefined]]);
  assert.deepEqual([history.page(2, "home"), history.page(3, "home"), history.page(3, "shop")].map((l) => l.map((p) => p.html)), [["h1"], [], ["far"]]);
  assert.deepEqual(history.page(2, "nowhere"), []);
});
