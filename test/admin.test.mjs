// The keeper's way in, with a server of its own around it, and the desk behind it.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createAdmin, SESSION_MS } from "../server/admin.mjs";
import { createDesk } from "../server/desk.mjs";
import { createKitchen } from "../server/kitchen.mjs";
import { createReactions } from "../server/reactions.mjs";
import { createReports, MOST_REPORTERS } from "../server/reports.mjs";
import { createShared } from "../server/shared.mjs";
import { createPack } from "../server/stickers.mjs";
import { createWorld } from "../server/world.mjs";

const KEY = "k".repeat(40), HOME = "https://site.example";

async function open(t, { key = KEY, origin = HOME } = {}) {
  const clock = { t: 1 }, asked = [];
  const desk = { list: () => ({ items: [] }), item: (kind, id) => (id === "one" ? { kind, id } : null), act: (...args) => { asked.push(args); return { one: "ok", two: "state" }[args[1]] ?? "unknown"; } };
  const admin = createAdmin({ key, desk, now: () => clock.t });
  const server = createServer((req, res) => admin(req, res, new URL(req.url, origin), { shell: origin }));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const ask = async (method, path, { body, cookie, from = origin } = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: { ...(from && { origin: from }), ...(cookie && { cookie }) }, body: body && (typeof body === "string" ? body : JSON.stringify(body)) });
    return { status: res.status, body: await res.json(), set: res.headers.get("set-cookie"), cache: res.headers.get("cache-control") };
  };
  return { clock, asked, ask, login: async () => (await ask("POST", "/admin/login", { body: { key: KEY } })).set.split(";")[0] };
}

test("only the whole key opens the desk, and nobody can lock the keeper out by trying", async (t) => {
  const { ask, login } = await open(t);
  for (const key of ["", KEY.slice(1), `${KEY}k`, KEY.toUpperCase(), 7, null, [KEY], { length: 40 }]) {
    const { status, body, set } = await ask("POST", "/admin/login", { body: { key } });
    assert.deepEqual([status, body, set], [401, { error: "key" }, null], String(key));
  }
  await Promise.all(Array.from({ length: 100 }, () => ask("POST", "/admin/login", { body: { key: "wrong" } })));
  assert.match(await login(), /^keeper=[\w-]{43}$/);
  assert.deepEqual((await ask("POST", "/admin/login", { body: "nonsense" })).status, 400);
  assert.deepEqual((await ask("POST", "/admin/login", { body: { key: KEY, more: "x".repeat(5000) } })).status, 400, "a body is small");
});

test("the cookie is for the desk alone, and only sent over https where the site has it", async (t) => {
  const secure = await open(t), plain = await open(t, { origin: "http://localhost:4747" });
  const { set } = await secure.ask("POST", "/admin/login", { body: { key: KEY } });
  assert.match(set, /; Path=\/admin; Max-Age=43200; HttpOnly; SameSite=Strict; Secure$/);
  assert.equal((await plain.ask("POST", "/admin/login", { body: { key: KEY } })).set.includes("Secure"), false);
});

test("without a session nothing is told or done; one ends after twelve hours or by logging out", async (t) => {
  const { ask, login, clock, asked } = await open(t);
  const doors = [["GET", "/admin/list"], ["GET", "/admin/item?kind=job&id=one"], ["POST", "/admin/act", { body: { kind: "job", id: "one", action: "takedown" } }]];
  for (const cookie of [undefined, "keeper=", "keeper=nonsense", "other=1"]) for (const [method, path, more] of doors) {
    const { status, body } = await ask(method, path, { ...more, cookie });
    assert.deepEqual([status, body], [401, { error: "login" }], `${path} ${cookie}`);
  }
  assert.deepEqual(asked, []);
  const cookie = await login(), other = await login();
  const { status, cache } = await ask("GET", "/admin/list", { cookie: `a=b; ${cookie}` });
  assert.deepEqual([status, cache], [200, "no-store"]);
  assert.match((await ask("POST", "/admin/logout", { cookie, body: {} })).set, /Max-Age=0/);
  assert.equal((await ask("GET", "/admin/list", { cookie })).status, 401);
  assert.equal((await ask("GET", "/admin/list", { cookie: other })).status, 200);
  clock.t += SESSION_MS;
  assert.equal((await ask("GET", "/admin/list", { cookie: other })).status, 401);
});

test("another site can neither log in nor act, even with the cookie", async (t) => {
  const { ask, login, asked } = await open(t), cookie = await login();
  for (const from of ["https://elsewhere.example", "null", null]) for (const path of ["/admin/login", "/admin/act", "/admin/logout"]) {
    assert.equal((await ask("POST", path, { from, cookie, body: { key: KEY, kind: "job", id: "one", action: "takedown" } })).status, 403, `${path} ${from}`);
  }
  assert.deepEqual(asked, []);
  assert.equal((await ask("GET", "/admin/list", { cookie })).status, 200);
});

test("what the desk says becomes a status, and any other door is not there", async (t) => {
  const { ask, login, asked } = await open(t), cookie = await login();
  const act = async (id) => { const { status, body } = await ask("POST", "/admin/act", { cookie, body: { kind: "job", id, action: "takedown" } }); return [status, body]; };
  assert.deepEqual([await act("one"), await act("two"), await act("three")], [[200, {}], [409, { error: "state" }], [404, { error: "unknown" }]]);
  assert.deepEqual(asked[0], ["job", "one", "takedown"]);
  assert.deepEqual((await ask("GET", "/admin/item?kind=job&id=one", { cookie })).body, { kind: "job", id: "one" });
  assert.equal((await ask("GET", "/admin/item?kind=job&id=none", { cookie })).status, 404);
  for (const [method, path] of [["GET", "/admin/act"], ["GET", "/admin/login"], ["POST", "/admin/list"], ["GET", "/admin/none"], ["DELETE", "/admin/list"]]) assert.equal((await ask(method, path, { cookie })).status, 404, `${method} ${path}`);
});

function deskOf() {
  const clock = { t: 1 }, lines = [], now = () => ++clock.t;
  const data = createShared({ now }), world = createWorld({ now, onEvent: data.apply }), kitchen = createKitchen({ world, now });
  const pack = createPack({ now }), reactions = createReactions({ knows: pack.has, now });
  const reports = createReports({ now, write: (line) => lines.push(line) });
  let changed = 0;
  const desk = createDesk({ world, kitchen, pack, data, reactions, reports, packChanged: () => { changed++; } });
  const put = (author, jobId, target = "cat") => world.land({ action: "put", page: "home", target, box: [0, 0, 9, 9], html: `html-${jobId}`, code: `code-${jobId}`, author, prompt: `prompt-${jobId}`, jobId });
  return { lines, data, world, kitchen, pack, reactions, reports, desk, put, changed: () => changed, report: (who, id, more) => desk.report(who, { kind: id.startsWith("~") ? "sticker" : "job", id, reason: "illegal", ...more }) };
}

test("the most reported comes first, one person counts once, and nobody learns who it was", () => {
  const { desk, put, report, pack } = deskOf();
  put("ann", "a"); put("ann", "b"); pack.add({ id: "~s", by: "maker-of-it", name: "a sticker", art: { loop: 1 } });
  assert.deepEqual([report("reporter-1", "a"), report("reporter-1", "b"), report("reporter-1", "b"), report("reporter-2", "b", { reason: "scam", note: `  ${"n".repeat(400)}` }), report("reporter-1", "~s")], ["ok", "ok", "ok", "ok", "ok"]);
  const { items } = desk.list();
  assert.deepEqual(items.map((i) => [i.id, i.count, i.reasons, i.state, i.text]), [
    ["b", 2, { illegal: 1, scam: 1 }, "open", "prompt-b"], ["~s", 1, { illegal: 1 }, "open", "a sticker"], ["a", 1, { illegal: 1 }, "open", "prompt-a"]]);
  const item = desk.item("job", "b");
  assert.deepEqual(item.notes.map((n) => [n.reason, n.note.length]), [["scam", 300]]);
  assert.equal(/reporter|maker-of-it/.test(JSON.stringify([items, item, desk.item("sticker", "~s")])), false);
});

test("the keeper sees code, data and the other versions of the same piece, also once it is down", () => {
  const { desk, put, data } = deskOf();
  put("ann", "a"); put("bob", "b");
  data.write("v", ["home/cat", "set", "k", "1"]);
  const look = () => { const { html, code, data: kept, pieces, versions, state } = desk.item("job", "b"); return { html, code, kept, live: pieces.map((p) => [p.page, p.name, p.live]), versions: versions.map((v) => [v.id, v.prompt, v.state, v.live]), state }; };
  const open = { html: "html-b", code: "code-b", kept: [["home/cat", "k", "1"]], live: [["home", "cat", true]], versions: [["a", "prompt-a", "open", false]], state: "open" };
  assert.deepEqual(look(), open);
  assert.equal(desk.act("job", "b", "takedown"), "ok");
  assert.deepEqual(look(), { ...open, live: [["home", "cat", false]], state: "down" });
  assert.deepEqual(desk.list().items.map((i) => [i.id, i.count, i.state]), [["b", 0, "down"]], "what is down can always be found and undone");
  assert.deepEqual([desk.item("job", "none"), desk.item("sticker", "~none"), desk.item("page", "home")], [null, null, null]);
});

test("take down, undo and ignore, and what makes no sense", () => {
  const { desk, put, report, world, pack, reactions, changed } = deskOf();
  put("ann", "a"); pack.add({ id: "~s", by: "ann", name: "s", art: { loop: 1 } });
  reactions.add("v", { page: "home", hits: [["~s", 1, 1]] });
  assert.deepEqual([desk.act("job", "a", "allow"), desk.act("job", "a", "ignore"), desk.act("job", "a", "toString"), desk.act("job", "z", "takedown"), desk.act("sticker", "~z", "takedown")], ["state", "state", "unknown", "unknown", "unknown"]);
  assert.deepEqual([desk.act("sticker", "~s", "takedown"), desk.act("sticker", "~s", "takedown"), report("v", "~s")], ["ok", "state", "down"]);
  assert.deepEqual([changed(), reactions.take(1)("home")], [1, null]);
  assert.deepEqual([desk.act("sticker", "~s", "allow"), pack.has("~s"), changed()], ["ok", true, 2]);

  report("one", "a"); desk.act("job", "a", "ignore");
  assert.equal(desk.list().items[0].state, "ignored");
  report("one", "a");
  assert.equal(desk.list().items[0].state, "ignored", "the same person has nothing new to say");
  report("two", "a");
  assert.deepEqual([desk.list().items[0].state, desk.list().items[0].count], ["open", 2]);
  assert.deepEqual([desk.act("job", "a", "takedown"), report("three", "a"), desk.act("job", "a", "allow"), world.pieces["home/cat"].jobId], ["ok", "down", "ok", "a"]);
});

test("a running prompt can be reported and taken down before there is anything of it", () => {
  const { desk, kitchen, report, world } = deskOf(), id = kitchen.submit("prompt-running", "ann", { triage: () => new Promise(() => {}) });
  assert.equal(report("v", id), "ok");
  assert.deepEqual([desk.list().items[0].text, desk.item("job", id).html], ["prompt-running", null]);
  assert.equal(desk.act("job", id, "takedown"), "ok");
  assert.deepEqual([kitchen.jobs, world.events.at(-1).t, world.events.at(-1).places], [[], "takedown", []]);
  assert.equal(desk.act("job", id, "allow"), "ok");
});

test("reports are the same after a restart, and one thing cannot fill the file", () => {
  const { lines, report, desk, reports, put } = deskOf();
  put("ann", "a");
  for (let i = 0; i < MOST_REPORTERS + 50; i++) assert.equal(report(`r${i}`, "a"), "ok");
  assert.equal(lines.length, MOST_REPORTERS);
  desk.act("job", "a", "ignore"); report("someone new", "a");
  assert.equal(desk.list().items[0].state, "open", "a full list still opens again");
  const next = createReports({ saved: JSON.parse(JSON.stringify(lines)), write() {} });
  assert.deepEqual(next.all(), reports.all());
});
