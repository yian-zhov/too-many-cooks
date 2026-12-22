// Which reports of a script that hung count, on the real server.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHung } from "../server/hung.mjs";
import { createTabs } from "../server/tabs.mjs";
import { createSite, until } from "./site.mjs";

test("a tab was there for as long as its stream was", () => {
  let at = 0;
  const tabs = createTabs({ now: () => at }), close = tabs.open("ann", "t1"), more = tabs.open("ann", "t1");
  at = 10_000;
  assert.equal(tabs.stoodFor("ann", "t1", 9000), 9000, "it is there still");
  close();
  assert.equal(tabs.stoodFor("ann", "t1", 9000), 9000);
  more();
  at = 30_000;
  assert.equal(tabs.stoodFor("ann", "t1", 29_000), 9000);
  assert.equal(tabs.stoodFor("ann", "t1", 20_010), 10, "a page that crashes takes its stream along at once");
  for (const [who, tab, ms] of [["bob", "t1", 9000], ["ann", "t2", 9000], ["ann", undefined, 9000], ["ann", "t1", "9000"], ["ann", "t1", NaN]]) assert.equal(tabs.stoodFor(who, tab, ms), 0);
  at = 3_600_000;
  tabs.open("cid", "t9");
  assert.equal(tabs.stoodFor("ann", "t1", 3_599_000), 0, "forgotten");
});

// A room in which `live` are the scripts on the site. `down` are those that were taken down.
function room(...live) {
  let at = 0;
  const down = [], it = createHung({ now: () => at, isLive: (run) => live.includes(run), takeDown(run) { down.push(run); live.splice(live.indexOf(run), 1); } });
  return { ...it, down, live, pass(ms) { at += ms; }, enter: (...people) => people.map((who) => it.open(who)) };
}
const PEOPLE = Array.from({ length: 10 }, (_, i) => `p${i}`), MADE_UP = Array.from({ length: 50 }, (_, i) => `x${i}`);

test("only the votes of people who are here count, and half of them are needed", () => {
  for (const size of [1, 2, 3, 10]) {
    const r = room("clock"), here = PEOPLE.slice(0, size);
    r.enter(...here);
    for (const who of MADE_UP) r.vote(who, "clock");
    assert.deepEqual(r.down, [], `${size} here, names that are made up`);
    for (let i = 0; i < 3; i++) r.vote(here[0], "clock");
    assert.equal(r.down.length, size <= 2 ? 1 : 0, `${size} here, one of them lies`);
    for (const who of here.slice(1, Math.ceil(size / 2))) r.vote(who, "clock");
    assert.deepEqual(r.down, ["clock"], `${size} here, half of them say so`);
  }
});

test("a page that hung votes before its stream is open, and that vote counts once it is", () => {
  const r = room("bomb"), [leaveA, leaveB] = r.enter("ann", "bob", "cid");
  leaveA(); leaveB();
  r.vote("ann", "bomb"); r.vote("bob", "bomb");
  assert.deepEqual(r.down, []);
  r.enter("ann");
  assert.deepEqual(r.down, ["bomb"], "one of the two who are here");
  const q = room("bomb"), leave = q.enter("ann", "bob", "cid", "dan");
  leave[0]();
  q.vote("ann", "bomb");
  q.enter("ann");
  assert.deepEqual(q.down, [], "one of four");
  leave[1]();
  q.vote("bob", "bomb");
  assert.deepEqual(q.down, []);
  q.enter("bob");
  assert.deepEqual(q.down, ["bomb"]);
});

test("somebody with many tabs is one person with one vote, until the last tab is closed", () => {
  const r = room("clock"), [first, second] = r.enter("ann", "ann", "ann", "bob", "cid");
  r.vote("ann", "clock"); r.vote("ann", "clock");
  assert.deepEqual(r.down, [], "one of three");
  first(); second();
  r.vote("bob", "clock");
  assert.deepEqual(r.down, ["clock"], "she is here still");
});

test("votes of people who are not here are forgotten, and scripts that are not on the site are not kept", () => {
  const r = room("clock", "dog"), [, , leave] = r.enter("ann", "bob", "cid");
  r.vote("cid", "clock");
  leave();
  r.pass(601_000);
  r.enter("cid");
  r.vote("ann", "clock");
  assert.deepEqual(r.down, [], "ten minutes later it no longer counts");
  for (let i = 0; i < 9000; i++) { r.vote(`x${i}`, "dog"); r.vote("ann", `nothing${i}`); r.vote(`y${i}`, `nothing${i}`); }
  for (const odd of [undefined, null, 5, {}, ["dog"]]) r.vote("ann", odd);
  assert.ok(r.size <= 5001, `${r.size} are kept`);
  r.vote("bob", "dog");
  r.live.splice(0, 9, "cat");
  r.vote("bob", "cat");
  r.live.push("dog");
  r.vote("cid", "dog");
  assert.deepEqual(r.down, [], "what people said about a script that has gone went with it");
});

test("a script that was taken down and is brought back starts without votes", () => {
  const r = room("bomb");
  r.enter("ann", "bob", "cid", "dan");
  r.vote("ann", "bomb"); r.vote("bob", "bomb");
  r.live.push("bomb");
  r.vote("cid", "bomb");
  assert.deepEqual(r.down, ["bomb"]);
});

async function openSite(t) {
  const site = createSite(), dir = await mkdtemp(join(tmpdir(), "cooks-"));
  t.after(() => rm(dir, { recursive: true }));
  const put = (name, i) => JSON.stringify({ t: "put", rev: i, at: i, piece: { page: "home", name, box: [0, 0, 9, 9], html: `<script>${name}</script>`, code: "", notes: { is: "", keep: "", open: "" }, author: "x", prompt: "x", jobId: name, rev: i, at: i } });
  await writeFile(join(dir, "events.jsonl"), `${put("bomb", 1)}\n${put("clock", 2)}\n`);
  await site.start(t, dir, { DEMO: "1" });
  const down = async (name) => (await (await fetch(`${site.base}/history`)).json()).some((e) => e.why === "quarantine" && e.name === name);
  const crash = (me, body) => site.post(me, "/crash", body);
  return { site, down, crash };
}

test("a page that was loaded again reports for the one before it, and one liar is not half the room", async (t) => {
  const { site, down, crash } = await openSite(t);
  const people = ["ann", "bob", "cid"].map((me) => site.watch(t, me, `home&tab=${me}-1`));
  await until(() => people.every((p) => p.raw), "all are here");
  for (const me of ["cid", "cid", ...MADE_UP]) await crash(me, { run: "clock" });
  assert.equal(await down("clock"), false, "one liar");
  await crash("ann", { run: "bomb", tab: "ann-1", ms: 4000 });
  await crash("bob", { run: "bomb", tab: "ann-1", ms: 20_000 });
  await crash("bob", { run: "bomb", tab: "nobody", ms: 20_000 });
  await crash("bob", { run: "bomb", tab: "bob-1", ms: 20_000 });
  assert.equal(await down("bomb"), false, "only the last one counts");
  await crash("ann", { run: "bomb", tab: "ann-1", ms: 20_000 });
  assert.equal(await down("bomb"), true);
  people.forEach((p) => p.close());
});

test("two pages that hung and were loaded again and one that did not are enough, on the real server", async (t) => {
  const { site, down, crash } = await openSite(t), cid = site.watch(t, "cid", "home&tab=cid-1");
  let people = ["ann", "bob"].map((me) => site.watch(t, me, `home&tab=${me}-1`));
  await until(() => cid.raw && people.every((p) => p.raw), "all are here");
  people.forEach((p) => p.close());
  await until(() => cid.people === 1, "two have left");
  for (const me of ["ann", "bob"]) await crash(me, { run: "bomb" });
  assert.equal(await down("bomb"), false, "nobody who is here has said so");
  people = ["ann", "bob"].map((me) => site.watch(t, me, `home&tab=${me}-2`));
  await until(() => people.every((p) => p.raw), "they are back");
  assert.equal(await down("bomb"), true);
  [cid, ...people].forEach((p) => p.close());
});
