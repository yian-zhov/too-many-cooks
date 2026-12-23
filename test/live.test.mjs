import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { BEAT_TICKS, BIG, createLive, RECENT, SITE_BYTES } from "../server/live.mjs";
import { randomBytes } from "node:crypto";
import { constants, createGunzip, inflateRawSync } from "node:zlib";
import { createReactions } from "../server/reactions.mjs";
import { createShared } from "../server/shared.mjs";
import { createWorld } from "../server/world.mjs";
import { createHistory } from "../server/history.mjs";
import { createKitchen } from "../server/kitchen.mjs";
import { createIncoming } from "../public/incoming.js";
import { applyFrame } from "../public/shared-hub.js";

function setup(viewers, pages = ["home"], kitchenOf = createKitchen, nameOf = (i) => `v${i}`) {
  const clock = { t: 0 };
  const history = createHistory();
  const world = createWorld({ onEvent: history.add });
  const kitchen = kitchenOf({ world });
  const data = createShared({ now: () => clock.t });
  const visits = [];
  const reactions = createReactions({ knows: () => true });
  const live = createLive({ world, kitchen, data, history, reactions, visit: (page, who) => { visits.push(`${who} in ${page}`); return () => visits.push(`${who} out ${page}`); } });
  const room = Array.from({ length: viewers }, (_, i) => {
    const res = Object.assign(new EventEmitter(), { full: false, got: [], sent: [], write(text) { this.sent.push(text); this.got.push(String(text)); return !this.full; } });
    live.join(res, nameOf(i), pages[i % pages.length]);
    return res;
  });
  const shared = (res) => res.got.filter((t) => t.startsWith("event: shared"));
  const rooms = (res) => shared(res).reduce((r, t) => applyFrame(r, JSON.parse(t.slice(t.indexOf("{")))).rooms, new Map());
  const state = (res) => res.got.filter((t) => t.startsWith("data:")).map((t) => JSON.parse(t.slice(5)));
  const told = (res) => res.got.filter((t) => t.startsWith("event: mine")).map((t) => JSON.parse(t.slice(t.indexOf("{"))));
  return { clock, world, state, told, data, live, room, shared, rooms, visits, reactions };
}

test("two hundred viewers of a flood stay within the site's budget, and still end on the newest values", () => {
  const { clock, data, live, room, shared, rooms } = setup(200);
  live.tick();
  room.forEach((r) => { r.got = []; });
  const TICKS = 100;
  for (let i = 0; i < TICKS; i++) {
    clock.t += 100;
    for (let w = 0; w < 200; w++) data.write(`v${w}`, ["home/p", "set", `k${(i + w) % 100}`, JSON.stringify(`${i} ${"x".repeat(900)}`)]);
    for (let w = 0; w < 200; w++) data.write(`v${w}`, ["home/p", "send", "", JSON.stringify("m".repeat(300))]);
    live.tick();
  }
  const bytes = room.flatMap(shared).reduce((n, t) => n + t.length, 0);
  assert.ok(bytes / TICKS < SITE_BYTES * 1.15, `${bytes / TICKS} bytes a tick`);
  assert.ok(bytes / TICKS > SITE_BYTES * 0.5, "the budget is there to be used");
  for (let i = 0; i < 2000; i++) live.tick();
  const newest = Object.fromEntries(data.save().entries.map(([, k, json]) => [k, JSON.parse(json)]));
  assert.deepEqual(Object.fromEntries(rooms(room[0]).get("home/p")), newest);
});

test("a slow viewer skips frames, then gets only the newest value", () => {
  const { clock, data, live, room, shared, rooms } = setup(2);
  const [slow, fast] = room;
  live.tick();
  slow.full = true;
  data.write("v0", ["home/p", "set", "k", "0"]);
  live.tick();
  slow.got = []; fast.got = [];
  for (let i = 1; i <= 20; i++) { clock.t += 1000; data.write("v0", ["home/p", "set", "k", String(i)]); live.tick(); }
  assert.equal(shared(slow).length, 0);
  assert.equal(shared(fast).length, 20);
  slow.full = false;
  slow.emit("drain");
  live.tick();
  assert.equal(shared(slow).length, 1);
  assert.equal(rooms(slow).get("home/p").get("k"), 20);
});

test("everyone hears that the line is alive, and a slow viewer as soon as there is room", () => {
  const { live, room: [slow, fast] } = setup(2), beats = (res) => res.got.filter((text) => text.startsWith("event: beat\n")).length;
  const pass = (ticks) => { for (let i = 0; i < ticks; i++) live.tick(); };
  pass(BEAT_TICKS - 1);
  assert.deepEqual([beats(slow), beats(fast)], [0, 0]);
  slow.full = true;
  pass(1);
  assert.deepEqual([beats(slow), beats(fast)], [1, 1]);
  pass(BEAT_TICKS * 3);
  assert.deepEqual([beats(slow), beats(fast)], [1, 4]);
  slow.full = false;
  slow.emit("drain");
  pass(2);
  assert.deepEqual([beats(slow), beats(fast)], [2, 4], "one, not all that it missed");
});

test("the size of a big message on the line is told before it, and that of a small one is not", () => {
  const { world, live, data } = setup(0), plain = [], small = [];
  const res = (got) => Object.assign(new EventEmitter(), { write: (bytes) => got.push(Buffer.from(bytes)) });
  live.join(res(plain), "a", "home");
  live.join(res(small), "b", "home", true);
  live.tick();
  for (const got of [plain, small]) got.length = 0;
  const html = randomBytes(BIG).toString("base64");
  world.land({ action: "put", page: "home", target: "cat", prop: "all", box: [0, 0, 9, 9], html, author: "a", prompt: "p", jobId: "j" });
  live.tick();
  const told = (bytes) => Number(/^event: beat\ndata: (\d+)\n\n$/.exec(bytes)?.[1]);
  assert.equal(told(plain[0]), plain[1].length);
  assert.equal(told(inflateRawSync(small[0], { finishFlush: constants.Z_SYNC_FLUSH })), small[1].length);
  assert.ok(small[1].length > BIG && small[1].length < plain[1].length);
  data.write("a", ["home/cat", "set", "k", "1"]);
  plain.length = 0;
  live.tick();
  assert.deepEqual(plain.filter((bytes) => !Number.isNaN(told(bytes))), []);
});

test("the list of changes is sent once and then only added to", () => {
  const { world, state, live, room: [one] } = setup(1);
  const land = (i) => world.land({ action: "put", page: "home", target: "cat", prop: "all", box: [0, 0, 9, 9], html: `h${i}`, author: "a", prompt: `p${i}`, jobId: `j${i}` });
  for (let i = 1; i <= 100; i++) land(i);
  live.tick();
  const first = state(one).at(-1).news;
  assert.deepEqual([first.length, first[0].rev, first.at(-1).rev], [RECENT, 101 - RECENT, 100]);
  land(101); land(102);
  live.tick(); live.tick();
  const later = state(one).slice(1);
  assert.deepEqual(later.filter((s) => s.news).map((s) => s.news.map((r) => r.rev)), [[101, 102]]);
});

test("a viewer gets the pieces of their page, each one once, and who is on which page", () => {
  const { world, state, live, room: [home, shop] } = setup(2, ["home", "shop"]);
  const land = (page, target, n) => world.land({ action: "put", page, target, prop: "all", box: [0, 0, 9, 9], html: `${target}${n}`, author: "a", prompt: "p", jobId: `${target}${n}` });
  land("home", "cat", 1); land("shop", "sign", 1);
  live.tick();
  land("home", "dog", 1); land("shop", "sign", 2);
  live.tick();
  const pieces = (res) => state(res).filter((s) => s.pieces).map((s) => s.pieces.map((p) => p.html ?? p.rev));
  assert.deepEqual(pieces(home), [["cat1"], [1, "dog1"]]);
  assert.deepEqual(pieces(shop), [["sign1"], ["sign2"]]);
  assert.deepEqual(state(home)[0].pages, [["home", 1], ["shop", 1]]);
  assert.equal(state(home)[0].page, "home");
  assert.deepEqual(state(shop).at(-1).news.map((r) => r.page), ["home", "shop"], "the list tells of every page");
});

test("pieces are told who opens and leaves a page, but nothing of someone without an id", () => {
  const { live, room, visits } = setup(1, ["shop"]);
  const nobody = Object.assign(new EventEmitter(), { write: () => true });
  live.join(nobody, "", "shop");
  nobody.emit("close");
  room[0].emit("close");
  assert.deepEqual(visits, ["v0 in shop", "v0 out shop"]);
  assert.equal(live.count, 0);
});

// Half a page of code, written a little further on every tick.
function writing(jobs) {
  const { live, world, state, room, ...rest } = setup(3, ["home"], () => ({ tick() {}, get jobs() { return jobs; } }));
  const read = room.map(createIncoming), seen = room.map(() => []);
  const tick = () => { live.tick(); room.forEach((res, i) => { seen[i].push(...state(res).map(read[i])); res.got = []; }); };
  room.forEach((res) => { res.got = []; });
  return { ...rest, live, world, state, room, tick, seen };
}
const job = (html, change = {}) => ({ id: "j1", seq: 1, prompt: "p", author: "v0", stage: "writing", page: "home", target: "big", box: [0, 0, 9, 9], html, chars: html.length, tail: html.slice(-90), redo: false, ...change });

test("every letter of a preview is sent once, and each viewer has the whole of it", () => {
  const jobs = [], { room, tick, seen } = writing(jobs);
  const whole = Array.from({ length: 16_000 }, (_, i) => String.fromCharCode(97 + (i * 7) % 26)).join("");
  let bytes = 0;
  for (const res of room) { const { write } = res; res.write = (text) => { bytes += text.length; return write.call(res, text); }; }
  for (let n = 40; n <= 16_000; n += 40) { jobs[0] = job(whole.slice(0, n)); tick(); }
  for (let i = 0; i < 4; i++) tick();
  for (const states of seen) assert.equal(states.at(-1).previews[0].html, whole);
  assert.ok(bytes / 3 < 16_000 + 200 * 300, `${bytes / 3} bytes for each viewer`);
  assert.ok(seen[0].length > 190 && seen[0].length < 210, `${seen[0].length} updates in 400 ticks`);
  const steps = new Set(seen[0].map((s) => s.previews[0].html.length)).size;
  assert.ok(steps > 90 && steps < 110, `${steps} steps of the preview: each one is drawn anew`);
});

test("a preview that starts over, a slow viewer and one who comes late all end on the right text", () => {
  const jobs = [], { room: [slow, fast], tick, seen } = writing(jobs);
  const show = (html) => { jobs[0] = job(html); for (let i = 0; i < 4; i++) tick(); };
  show("<b>one");
  slow.full = true;
  show("<b>one two");
  show("<b>one two three");
  slow.full = false;
  slow.emit("drain");
  show("<b>one two three four");
  assert.deepEqual(seen.map((s) => s.at(-1).previews[0].html), Array(3).fill("<b>one two three four"));
  jobs[0] = job("", { stage: "aiming", redo: true }); tick();
  assert.deepEqual(seen[1].at(-1).previews, []);
  show("<i>again");
  assert.equal(seen[1].at(-1).previews[0].html, "<i>again");
  assert.ok(fast);
});

test("an edit in the middle shows its own code beside the prompt, and only what follows its place is sent again", () => {
  const old = `${"a".repeat(9000)}<i>one</i>${"z".repeat(500)}`, jobs = [job(old, { tail: "" })], { room: [one], live, state } = writing(jobs), read = createIncoming();
  for (let i = 0; i < 4; i++) live.tick();
  state(one).forEach(read);
  one.got = [];
  jobs[0] = job(old.replace("one", "two"), { tail: "<i>two</i>" });
  for (let i = 0; i < 4; i++) live.tick();
  const news = state(one);
  assert.deepEqual(news.flatMap((s) => s.jobs ?? []).map((j) => j.tail).filter(Boolean), ["<i>two</i>"]);
  assert.deepEqual(news.flatMap((s) => s.drafts ?? []).map(([, keep, more]) => [keep, more.length]), [[9003, 507]]);
  assert.equal(news.map(read).at(-1).previews[0].html, jobs[0].html);
});

test("what a prompt cost, how long it has thought and whether it can be asked again is told to its player alone", () => {
  const bill = { calls: [{ step: "plan", usd: 0.01 }], usd: 0.0125 };
  const jobs = [job("", { stage: "thinking", secs: 12, bill, again: true, author: "v1" })], { live, told, room: [other, me] } = writing(jobs);
  live.tick();
  const [mine] = told(me)[0].jobs;
  assert.deepEqual([mine.secs, mine.usd, mine.again], [12, 0.0125, true]);
  assert.deepEqual(Object.keys(mine).filter((k) => k === "bill" || k === "author"), [], "the sum is enough");
  assert.equal(/0\.0125|"usd"|"secs"|"again"|"bill"/.test(other.got.join()), false);
  assert.equal(/0\.0125/.test(me.got.filter((m) => m.startsWith("data:")).join()), false, "nor is it in what the page is sent");
});

test("a vote on a wipe is told to that page alone, with the count", () => {
  const { world, state, live, room: [home, shop] } = setup(2, ["home", "shop"]);
  world.land({ action: "put", page: "home", target: "cat", box: [0, 0, 9, 9], html: "x", author: "ann", prompt: "cat", jobId: "j1" });
  world.land({ action: "wipe", page: "home", target: "*", box: [0, 0, 100, 100], author: "bob", prompt: "wipe it", jobId: "j2" });
  world.vote("home", "w1", "a");
  live.tick();
  const [duel] = state(home).at(-1).duels;
  assert.deepEqual([duel.page, duel.prompt, duel.tally], ["home", "wipe it", { a: 1, b: 0 }]);
  assert.deepEqual(state(shop)[0].duels, []);
  assert.ok(state(shop).slice(1).every((s) => !s.duels));
});

test("reactions go to their page as one buffer, behind the news, and a slow viewer simply misses them", () => {
  const { live, reactions, data, room: [ann, bob, shop, slow] } = setup(4, ["home", "home", "shop", "home"]);
  live.tick();
  for (const res of [ann, bob, shop, slow]) res.got = [];
  slow.full = true;
  data.write("v0", ["home/p", "set", "k", "1"]);
  reactions.add("v0", { page: "home", hits: [["fire", 5, 5]] });
  live.tick();
  const flying = (res) => res.sent.filter((b) => String(b).startsWith("event: react"));
  assert.equal(flying(ann).length, 1);
  assert.equal(flying(ann)[0], flying(bob)[0], "the very same bytes");
  assert.equal(ann.sent.at(-1), flying(ann)[0], "everything else goes first");
  assert.deepEqual([flying(shop).length, flying(slow).length], [0, 0]);
  slow.full = false;
  slow.emit("drain");
  live.tick();
  assert.equal(flying(slow).length, 0);
});

test("everyone on a page who is equally far along is sent the very same bytes, written once", () => {
  const jobs = [job("<b>one")], { room, tick, live, data } = writing(jobs);
  tick();
  room.forEach((res) => { res.sent = []; });
  jobs[0] = job("<b>one two", { author: "nobody" });
  data.write("v0", ["home/p", "set", "k", "1"]);
  for (let i = 0; i < 4; i++) live.tick();
  const [a, b, c] = room.map(({ sent }) => sent.filter((x) => !String(x).startsWith("event: mine")));
  assert.ok(a.length >= 2);
  a.forEach((bytes, i) => assert.ok(Buffer.isBuffer(bytes) && bytes === b[i] && bytes === c[i], String(bytes)));
});

test("what has not changed is not sent again: a job is its id and its news", () => {
  const jobs = [job("<b>one", { author: "x" }), job("", { id: "j2", seq: 2, stage: "aiming", author: "y", prompt: "a long story" })];
  const { live, state, room: [one] } = writing(jobs);
  live.tick();
  one.got = [];
  jobs[0] = job("<b>one two", { author: "x" });
  live.tick(); live.tick();
  const [update, ...more] = state(one);
  assert.deepEqual([update, more], [{ jobs: [{ id: "j1", chars: 10, tail: "<b>one two" }] }, []]);
  one.got = [];
  for (let i = 0; i < 20; i++) live.tick();
  assert.deepEqual(state(one).map((s) => Object.keys(s)), [["drafts"]], "then silence");
});

test("what is only for me goes only to me, and only when it changes", () => {
  const jobs = [job("", { stage: "queued", author: "v1" })], { live, told, room: [other, me] } = writing(jobs);
  live.tick(); live.tick(); live.tick();
  assert.deepEqual(told(me).map((m) => m.jobs.map((j) => [j.prompt, j.ahead])), [[["p", 0]]]);
  assert.deepEqual(told(other), [{ jobs: [] }]);
  jobs.length = 0;
  live.tick(); live.tick();
  assert.deepEqual(told(me).slice(1), [{ jobs: [] }]);
});

test("a slow viewer hears of what was taken from them, and only once", () => {
  const { world, live, told, room: [ann] } = setup(2);
  const land = (author, html) => world.land({ action: "put", page: "home", target: "cat", box: [0, 0, 9, 9], html, author, prompt: html, jobId: html });
  land("v0", "mine");
  live.tick();
  ann.full = true;
  land("x", "one");
  live.tick();
  land("v0", "again"); land("x", "two");
  live.tick();
  ann.full = false; ann.emit("drain");
  live.tick(); live.tick();
  assert.deepEqual(told(ann).flatMap((m) => m.taken ?? []).map((l) => l.prompt), ["one", "two"]);
});

test("people are counted, not tabs: on each page and on the whole site", () => {
  const { live, world, state, room } = setup(4, ["home", "home", "shop", "shop"], createKitchen, (i) => ["ann", "ann", "ann", "bob"][i]);
  world.land({ action: "put", page: "shop", target: "cat", box: [0, 0, 9, 9], html: "x", author: "a", prompt: "p", jobId: "j" });
  live.tick();
  const [seen] = state(room[0]);
  assert.deepEqual([seen.people, seen.here, seen.pages], [2, 1, [["home", 1], ["shop", 2]]]);
  assert.equal(state(room[3])[0].here, 2);
});

test("a crowd that comes and goes is told at most once a second, and only what is new of it", () => {
  const { live, world, state, room: [one] } = setup(1);
  live.tick();
  const guests = [];
  for (let i = 0; i < 100; i++) {
    if (guests.length && i % 3 === 0) guests.pop().emit("close");
    else { const res = Object.assign(new EventEmitter(), { write: () => true }); live.join(res, `g${i}`, i % 2 ? "home" : "shop"); guests.push(res); }
    live.tick();
  }
  const news = state(one).slice(1);
  assert.ok(news.length >= 9 && news.length <= 11, `${news.length} times in ten seconds`);
  world.land({ action: "put", page: "shop", target: "cat", box: [0, 0, 9, 9], html: "x", author: "a", prompt: "p", jobId: "j" });
  guests.forEach((g) => g.emit("close"));
  for (let i = 0; i < 12; i++) live.tick();
  world.land({ action: "remove", page: "shop", target: "cat", author: "a", prompt: "q", jobId: "k" });
  one.got = [];
  for (let i = 0; i < 12; i++) live.tick();
  assert.deepEqual(state(one).flatMap((s) => s.pages ?? []), [["shop", null]], "the page is gone");
});

test("a compressed stream reads the same, message by message, and what is shared is compressed once", async () => {
  const { live, world, data, room: [plain] } = setup(1);
  const two = Array.from({ length: 2 }, (_, i) => {
    const res = Object.assign(new EventEmitter(), { sent: [], write(bytes) { this.sent.push(bytes); return true; } });
    live.join(res, `z${i}`, "home", true);
    return res;
  });
  for (let i = 0; i < 12; i++) {
    world.land({ action: "put", page: "home", target: "cat", box: [0, 0, 9, 9], html: `貓 ${i}`, author: "a", prompt: "p", jobId: `j${i}` });
    data.write("a", ["home/cat", "set", "k", String(i)]);
    live.tick();
  }
  const gunzip = createGunzip();
  let text = "";
  gunzip.setEncoding("utf8").on("data", (part) => { text += part; });
  let whole = 0;
  for (const bytes of two[0].sent) { // Each message can be read as soon as it is here.
    await new Promise((r) => gunzip.write(bytes, r));
    await new Promise((r) => setImmediate(r));
    whole += text.endsWith("\n\n") ? 1 : 0;
  }
  assert.equal(whole, two[0].sent.length - 1, "all but the header end a message");
  assert.equal(text, plain.got.join(""));
  assert.equal(two[0].sent.at(-1), two[1].sent.at(-1));
});
