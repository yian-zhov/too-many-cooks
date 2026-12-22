// A piece that changes: whoever holds the version before it is sent what is new of the text, everyone else the whole of it.
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createIncoming } from "../public/incoming.js";
import { createHistory } from "../server/history.mjs";
import { createLive } from "../server/live.mjs";
import { createReactions } from "../server/reactions.mjs";
import { createShared } from "../server/shared.mjs";
import { createWorld, DUEL_MS, shownPiece } from "../server/world.mjs";
import { rollsOf } from "./text-kit.mjs";

const TEXT = `<style>.a { color: red }</style>\n${Array.from({ length: 200 }, (_, i) => `<p class="row${i}">line ${i} 😀</p>`).join("\n")}\n<script>\nlet speed = 1;\n</script>`;

function setup() {
  const clock = { t: 0 }, history = createHistory(), world = createWorld({ now: () => clock.t, onEvent: history.add });
  const live = createLive({ world, kitchen: { jobs: [], tick() {} }, data: createShared(), history, visit: () => () => {}, reactions: createReactions({ knows: () => true }) });
  let jobs = 0;
  const put = (html, { page = "home", name = "it", author = "ann", code = "" } = {}) => world.land({ action: "put", page, target: name, box: [0, 0, 9, 9], html, code, notes: {}, author, prompt: "p", jobId: `j${++jobs}` });
  // One connection, read the way public/site.js reads it: every new one starts with nothing.
  function open(page = "home") {
    const read = createIncoming();
    const res = Object.assign(new EventEmitter(), {
      page, full: false, sent: [], lists: [], pieces: [],
      write(bytes) {
        this.sent.push(bytes);
        if (!String(bytes).startsWith("data:")) return !this.full;
        const news = JSON.parse(String(bytes).slice(5));
        if (news.pieces) this.lists.push(news.pieces);
        this.pieces = read(news).pieces;
        return !this.full;
      },
      drain() { this.full = false; this.emit("drain"); },
    });
    live.join(res, `v${Math.random()}`, page);
    return res;
  }
  const there = (page = "home") => Object.values(world.pieces).filter((p) => p.page === page).map(shownPiece);
  return { clock, world, live, put, open, there };
}
const wire = (res) => res.sent.map(String).join("");

test("whoever holds the old version is sent only what is new, a newcomer the whole text, and both end on the same", () => {
  const { live, put, open, there } = setup(), [ann, bob] = [open(), open()];
  put(TEXT);
  live.tick();
  assert.equal(ann.lists[0][0].html, TEXT);
  put(TEXT.replace("red", "tan").replace("speed = 1", "speed = 2"));
  const eve = open();
  live.tick();
  const [{ html, delta, ...rest }] = ann.lists[1];
  assert.equal(html, undefined);
  assert.deepEqual(delta.map(([, , put]) => put), ["tan", "2"]);
  assert.deepEqual([rest.rev, rest.from, rest.name, rest.jobId], [2, 1, "it", "j2"]);
  assert.equal(ann.sent.findLast((b) => String(b).startsWith("data:")), bob.sent.findLast((b) => String(b).startsWith("data:")), "the very same bytes");
  assert.equal(eve.lists[0][0].from, undefined);
  for (const res of [ann, bob, eve]) assert.deepEqual(res.pieces, there());
});

test("a text that has little in common with the old one is sent whole, because that is shorter", () => {
  const { live, put, open, there } = setup(), ann = open();
  put("a1 b2 c3 d4 ".repeat(20));
  live.tick();
  put("字 😀 zz\n".repeat(20));
  live.tick();
  assert.deepEqual([ann.lists[1][0].from, ann.lists[1][0].html], [undefined, "字 😀 zz\n".repeat(20)]);
  assert.deepEqual(ann.pieces, there());
});

test("server code is never in what is sent, also when it is all that has changed", () => {
  const { live, put, open, there } = setup(), ann = open();
  put(TEXT, { code: "let secret = 'first-secret';" });
  live.tick();
  put(TEXT.replace("red", "tan"), { code: "let secret = 'second-secret';" });
  live.tick();
  put(TEXT.replace("red", "tan"), { code: "let secret = 'third-secret';" });
  live.tick();
  assert.deepEqual(ann.lists.slice(1).map(([p]) => p.delta.map(([, , put]) => put)), [["tan"], []]);
  assert.equal(/secret|"code"|"notes"/.test(wire(ann)), false);
  assert.deepEqual(ann.pieces, there());
});

test("a slow viewer who has skipped versions gets the way from the one they hold", () => {
  const { live, put, open, there } = setup(), [slow, fast] = [open(), open()];
  put(TEXT);
  live.tick();
  slow.full = true;
  for (const speed of [2, 3, 4, 5]) { put(TEXT.replace("speed = 1", `speed = ${speed}`)); live.tick(); }
  assert.deepEqual(slow.lists.map(([p]) => [p.rev, p.from]), [[1, undefined], [2, 1]], "the frame that filled its buffer still arrives");
  slow.drain();
  live.tick();
  assert.deepEqual(slow.lists.slice(2).map(([p]) => [p.rev, p.from]), [[5, 2]]);
  assert.deepEqual(fast.lists.map(([p]) => [p.rev, p.from]), [[1, undefined], [2, 1], [3, 2], [4, 3], [5, 4]]);
  for (const res of [slow, fast]) assert.deepEqual(res.pieces, there());
});

test("a new connection and another page start with the whole text", () => {
  const { live, put, open, there } = setup(), ann = open();
  put(TEXT); put(TEXT, { page: "shop" });
  live.tick();
  ann.emit("close");
  put(TEXT.replace("red", "tan"));
  const [again, shop] = [open(), open("shop")];
  live.tick();
  assert.deepEqual([again, shop].map((res) => [res.lists.length, res.lists[0][0].from, res.lists[0][0].html.length]), [[1, undefined, TEXT.length], [1, undefined, TEXT.length]]);
  assert.deepEqual([again.pieces, shop.pieces], [there(), there("shop")]);
});

test("brought back, taken down and allowed again: the way leads from what is held, and what is gone is no base", () => {
  const { world, live, put, open, there } = setup(), [slow, fast] = [open(), open()];
  put(TEXT);
  put(TEXT.replace("red", "tan"), { author: "bob" });
  live.tick();
  assert.equal(world.restore("ann", 1), "ok");
  live.tick();
  assert.deepEqual(fast.lists.at(-1)[0].delta.map(([, , put]) => put), ["red"]);
  slow.full = true;
  put(TEXT.replace("red", "tan")); // j3
  live.tick();
  world.takedown("j3", "home");
  live.tick();
  assert.deepEqual([fast.lists.at(-1), fast.pieces], [[], []]);
  world.allow("j3");
  live.tick();
  slow.drain();
  live.tick();
  assert.equal(fast.lists.at(-1)[0].from, undefined, "it had let go of it");
  assert.deepEqual([slow.lists.at(-1)[0].from, slow.lists.at(-1)[0].delta], [4, []], "it has never heard that it was gone");
  for (const res of [slow, fast]) assert.deepEqual(res.pieces, there());
});

test("a delta for a version the browser does not hold is an error, not a page that is slightly wrong", () => {
  const read = createIncoming();
  read({ pieces: [{ name: "it", rev: 1, html: "abc" }] });
  assert.throws(() => read({ pieces: [{ name: "it", rev: 3, from: 2, delta: [[0, 1, "x"]] }] }));
});

test("whatever happens to a site, and however slow its viewers are, everyone puts together exactly what is there", () => {
  const { clock, world, live, put, open, there } = setup(), { roll, text, change } = rollsOf(11);
  const PAGES = ["home", "shop"], NAMES = ["a", "b", "c"], AUTHORS = ["ann", "bob"], any = (list) => list[roll(list.length)];
  const room = Array.from({ length: 6 }, () => open(any(PAGES))), told = { ways: 0, whole: 0, compared: 0, skipped: 0 };
  const long = () => Array.from({ length: 30 }, () => text()).join("");
  const count = (res) => { for (const p of res.lists.flat()) if (p.delta) told.ways++; else if (p.html !== undefined) told.whole++; };
  const downs = [];
  const acts = {
    edit() { const p = any(Object.values(world.pieces)); if (p) put(change(p.html), { page: p.page, name: p.name, author: any(AUTHORS), code: roll(2) ? `secret ${roll(9)}` : "" }); },
    write() { put(long(), { page: any(PAGES), name: any(NAMES), author: any(AUTHORS) }); },
    remove() { world.land({ action: "remove", page: any(PAGES), target: any(NAMES), author: "ann", prompt: "p", jobId: `r${world.rev}` }); },
    wipe() { world.land({ action: "wipe", page: any(PAGES), target: "*", box: [0, 0, 100, 100], author: "ann", prompt: "p", jobId: `w${world.rev}` }); clock.t += DUEL_MS + 1; world.tick(); },
    back() { world.restore(any(AUTHORS), 1 + roll(world.rev)); },
    down() { const p = any(Object.values(world.pieces)); if (p && world.takedown(p.jobId, p.page)) downs.push(p.jobId); },
    allow() { if (downs.length) world.allow(downs.pop()); },
    broken() { const p = any(Object.values(world.pieces)); if (p) world.quarantine(p.jobId); },
    slow() { any(room).full = true; },
    drain() { any(room).drain(); },
    again() { const i = roll(room.length); count(room[i]); room[i].emit("close"); room[i] = open(roll(2) ? room[i].page : any(PAGES)); },
  };
  const deck = Object.entries({ edit: 40, write: 6, remove: 2, wipe: 1, back: 6, down: 2, allow: 2, broken: 1, slow: 8, drain: 10, again: 4 }).flatMap(([act, n]) => Array(n).fill(act));
  for (let step = 0; step < 4000; step++) {
    for (let n = 1 + roll(3); n > 0; n--) acts[any(deck)]();
    clock.t += 100;
    const waiting = room.map((res) => res.full && res.sent.length);
    live.tick();
    room.forEach((res, i) => {
      if (waiting[i] === res.sent.length) { told.skipped++; return; } // Its buffer was full already.
      told.compared++;
      assert.deepEqual(res.pieces, there(res.page), `step ${step}`);
      assert.equal(/secret/.test(String(res.sent.at(-1))), false);
      res.sent = [];
    });
  }
  room.forEach(count);
  assert.ok(told.ways > 3000 && told.whole > 300 && told.compared > 10_000 && told.skipped > 1000, JSON.stringify(told));
});
