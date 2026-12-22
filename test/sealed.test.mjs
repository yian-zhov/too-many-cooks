// The data of a piece that has left its page is kept, and comes back with the version it belonged to.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createShared, LIMITS } from "../server/shared.mjs";
import { MOST_SEALED } from "../server/sealed.mjs";
import { applyFrame } from "../public/shared-hub.js";
import { createSite, until } from "./site.mjs";

const j = JSON.stringify;
const setup = (saved) => {
  const data = createShared({ now: () => 0, saved });
  const put = (jobId, name = "game", page = "p") => data.apply({ t: "put", piece: { page, name, jobId } });
  const remove = (name = "game", page = "p") => data.apply({ t: "remove", page, name });
  const set = (key, value, piece = "p/game") => assert.deepEqual(data.serverWrite(piece, [["set", key, j(value)]]), [true]);
  return { data, put, remove, set, has: (piece = "p/game") => Object.fromEntries(data.read(piece).map(([k, json]) => [k, JSON.parse(json)])) };
};
const frame = (news) => JSON.parse(`{${news.text}}`);
const plain = (rooms) => Object.fromEntries([...rooms].filter(([, r]) => r.size).map(([p, r]) => [p, Object.fromEntries([...r].sort())]));

test("a piece that comes back has its data again, whatever stood in its place, and that is kept too", () => {
  const { data, put, remove, set, has } = setup();
  put("a1"); set("score", 7); put("a2"); set("round", 2);
  remove();
  assert.deepEqual(has(), {});
  put("b1"); set("score", 1);
  put("a1");
  assert.deepEqual(has(), { score: 7, round: 2 }, "any version from before it left will do");
  set("score", 8); put("a2");
  assert.deepEqual(has(), { score: 8, round: 2 }, "a version of the same time changes nothing");
  put("b1");
  assert.deepEqual(has(), { score: 1 });
  put("a2");
  assert.deepEqual(has(), { score: 8, round: 2 });
  data.apply({ t: "wipe", page: "p" });
  assert.deepEqual(has(), {});
  put("b1");
  assert.deepEqual(has(), { score: 1 });
});

test("a piece that had no data comes back without any, and a copy on another page starts empty", () => {
  const { put, remove, set, has } = setup();
  put("a1"); remove(); put("b1"); set("k", 1);
  put("a1");
  assert.deepEqual(has(), {}, "it does not take over what was somebody else's");
  put("b1", "game", "q");
  assert.deepEqual(has("q/game"), {});
  put("b1");
  assert.deepEqual(has(), { k: 1 });
});

test("a viewer never sees two times of a piece mixed, however small the helpings", () => {
  const { data, put, remove, set } = setup();
  const fill = (n) => { for (let i = 0; i < 30; i++) set(`k${i}`, `${n}${"x".repeat(50)}`); };
  put("o", "other"); put("a1"); fill(1); remove(); put("b1"); fill(2);
  let rooms = applyFrame(new Map(), frame(data.since(-1, "p"))).rooms, v = data.rev;
  for (let i = 0; i < 5; i++) set(`o${i}`, "y".repeat(100), "p/other");
  put("a1");
  let helpings = 0;
  for (let news; (news = data.since(v, "p", 200)); helpings++) {
    rooms = applyFrame(rooms, frame(news)).rooms;
    v = news.v;
    assert.ok([...rooms.get("p/game")?.values() ?? []].every((text) => text[0] === "1"), `helping ${helpings}`);
  }
  assert.ok(helpings > 5);
  assert.deepEqual(plain(rooms), plain(applyFrame(new Map(), frame(data.since(-1, "p"))).rooms));
  assert.equal(rooms.get("p/game").size, 30);
});

test("what comes back fits even when the site is full: nothing is lost, and nothing grows until there is room", () => {
  const { data, put, remove, set, has } = setup();
  const big = "x".repeat(LIMITS.value - 100);
  put("a1"); for (let i = 0; i < 7; i++) set(`k${i}`, big);
  remove();
  for (let p = 0; p < 9; p++) { put(`f${p}`, "fill", `q${p}`); data.serverWrite(`q${p}/fill`, Array.from({ length: 8 }, (_, i) => ["set", `k${i}`, j(big)])); }
  put("a1");
  assert.equal(Object.keys(has()).length, 7);
  assert.deepEqual(data.serverWrite("p/game", [["set", "more", j(big)], ["set", "k0", "1"]]), ["site is full", true]);
  const again = setup(JSON.parse(j(data.save())));
  assert.deepEqual(again.data.save(), data.save(), "a restart loses none of it either");
});

test("sealed data has a limit, and what was sealed longest ago goes first", () => {
  const { data, put, remove, set, has } = setup();
  const lots = Math.ceil(MOST_SEALED / (7 * LIMITS.value)) + 2;
  for (let n = 0; n < lots; n++) { put(`g${n}`); for (let i = 0; i < 7; i++) set(`k${i}`, `${n} ${"x".repeat(LIMITS.value - 50)}`); remove(); }
  assert.ok(j(data.save().lots).length < MOST_SEALED * 1.1);
  put("g0");
  assert.deepEqual(has(), {}, "the first one is gone");
  remove();
  put(`g${lots - 1}`);
  assert.match(has().k0, new RegExp(`^${lots - 1} `));
});

test("sealed data is not pushed out by that of a page that has more of it, and home's only by its own", () => {
  const { data, put, remove, set, has } = setup();
  const seal = (page, job) => { put(job, "game", page); for (let i = 0; i < 7; i++) set(`k${i}`, `${job} ${"x".repeat(LIMITS.value - 50)}`, `${page}/game`); remove("game", page); };
  seal("home", "h0"); seal("quiet", "q0");
  for (let n = 0; n < 2 * Math.ceil(MOST_SEALED / (7 * LIMITS.value)); n++) seal("busy", `b${n}`);
  assert.ok(j(data.save().lots).length < MOST_SEALED * 1.1);
  for (const [page, job] of [["home", "h0"], ["quiet", "q0"]]) { put(job, "game", page); assert.match(has(`${page}/game`).k0, new RegExp(`^${job} `)); }
  put("b0", "game", "busy");
  assert.deepEqual(has("busy/game"), {}, "it has lost its own oldest");
});

test("the server keeps it through a restart, and refuses data written in the old way", { timeout: 60_000 }, async (t) => {
  const site = createSite(), { start, post, watch } = site;
  const dir = await mkdtemp(join(tmpdir(), "cooks-")), file = join(dir, "events.jsonl.shared.json");
  t.after(() => rm(dir, { recursive: true }));
  const DEMO = { DEMO: "1", DEMO_PACE: "0.01" };
  let server = await start(t, dir, DEMO), ann = watch(t, "ann");
  const names = () => ann.pieces.map((p) => p.name).join(), k = () => ann.rooms.get("home/background")?.get("k");
  const ask = async (prompt, ok) => { assert.equal((await post("ann", "/prompt", { prompt })).status, 202); await until(ok, prompt); };
  const write = async (value) => (await (await post("ann", "/shared", { ops: [["home/background", "set", "k", j(value)]] })).json()).answers;
  await ask("background red", () => names() === "background");
  assert.deepEqual(await write("mine"), [true]);
  await until(() => k() === "mine", "it is shared");
  await ask("remove background", () => names() === "" && k() === undefined);
  ann.close();
  await server.stop();

  server = await start(t, dir, DEMO); ann = watch(t, "ann");
  await ask("background blue", () => names() === "background");
  assert.deepEqual(await write("the next one's"), [true]);
  await until(() => k() === "the next one's", "the next one has its own");
  assert.equal((await post("ann", "/restore", { rev: 1 })).status, 200);
  await until(() => k() === "mine", "it is back");
  ann.close();
  await server.stop();
  const saved = JSON.parse(await readFile(file, "utf8"));
  assert.deepEqual([saved.rev, saved.entries], [4, [["home/background", "k", `"mine"`]]]);

  for (const [text, why] of [["[]", /before shared data came back/], [j({ ...saved, rev: 5 }), /belongs to another event log/]]) {
    await writeFile(file, text);
    await assert.rejects(start(t, dir, DEMO), (err) => why.test(err.message), text.slice(0, 20));
    assert.equal(await readFile(file, "utf8"), text, "it is left as it is");
  }
});
