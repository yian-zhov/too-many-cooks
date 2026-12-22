// The real server: what visitors report and the site's keeper takes down, over HTTP and across a restart.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadSalt, publicId } from "../server/identity.mjs";
import { createSite, until } from "./site.mjs";

const KEY = "keeper-MARKED-0123456789-0123456789", ANN = "ann-private-MARKED", BOB = "bob-private-MARKED", CID = "cid-private-MARKED";
const site = createSite(), { start, post, watch } = site;
const get = async (path, headers = {}) => { const res = await fetch(site.base + path, { headers }); return { status: res.status, headers: res.headers, text: await res.text() }; };
const json = async (path, headers) => JSON.parse((await get(path, headers)).text);

async function seeded(t) {
  const dir = await mkdtemp(join(tmpdir(), "cooks-")), log = join(dir, "events.jsonl");
  t.after(() => rm(dir, { recursive: true }));
  const ann = publicId(loadSalt(`${log}.salt`), ANN);
  const put = (rev, name, id, code) => ({ t: "put", rev, at: rev, piece: { page: "home", name, box: [0, 0, 9, 9], html: `html-${id}`, code, author: ann, prompt: `prompt-${id}`, jobId: id, rev, at: rev } });
  const events = [put(1, "cat", "older", ""), put(2, "cat", "bad", `handle("hello", () => "says-bad");`), put(3, "hat", "good", "")];
  await writeFile(log, events.map((e) => `${JSON.stringify(e)}\n`).join(""));
  const sticker = (id) => ({ t: "add", id: `~${id}`, by: ann, name: `sticker-${id}`, at: 1, art: { loop: 1, body: `art-${id}` } });
  await writeFile(`${log}.stickers.jsonl`, ["bad", "good"].map((id) => `${JSON.stringify(sticker(id))}\n`).join(""));
  return { dir, log, ann };
}

async function login(key = KEY) {
  const res = await fetch(`${site.base}/admin/login`, { method: "POST", headers: { origin: site.base }, body: JSON.stringify({ key }) });
  return { res, cookie: res.headers.get("set-cookie")?.split(";")[0] };
}
const act = (cookie, body) => fetch(`${site.base}/admin/act`, { method: "POST", headers: { origin: site.base, cookie }, body: JSON.stringify(body) });

// Everything a visitor can ask for that could hold it, as one text.
async function exits() {
  const paths = ["/history", "/history?before=4", "/at?rev=1", "/at?rev=2", "/at?rev=3&from=2", "/s/1", "/s/2", `/mine?me=${ANN}`, "/stickers", "/sticker/~bad", `/draft?me=${ANN}&id=bad`];
  return Object.fromEntries(await Promise.all(paths.map(async (path) => [path, (await get(path)).text])));
}
const MARK = /(html|prompt|sticker|art|says|data)-bad/;

test("exits 1, 2, 7 to 11, 14, 19, 20 and 22: down for everyone at once, still down after a restart, and back after an undo", { timeout: 40_000 }, async (t) => {
  const { dir, log, ann } = await seeded(t), env = { DEMO: "1", ADMIN_KEY: KEY };
  const first = await start(t, dir, env), seen = watch(t, BOB);
  await until(() => seen.pieces.length === 2, "the page");
  const before = await exits();
  for (const path of ["/history", "/at?rev=2", "/s/2", "/stickers", "/sticker/~bad"]) assert.match(before[path], MARK, path);
  assert.deepEqual(await (await post(BOB, "/call", { piece: "home/cat", name: "hello", args: "[]" })).json(), { ok: true, value: "says-bad" });

  assert.deepEqual(await (await post(BOB, "/shared", { ops: [["home/cat", "set", "k", `"data-bad"`]] })).json(), { answers: [true] });
  await until(() => seen.raw.includes("data-bad"), "the shared data");

  // A copy may be kept by a browser alone, and only if it asks each time.
  const art = await get("/sticker/~bad"), etag = art.headers.get("etag");
  assert.equal(art.headers.get("cache-control"), "private, no-cache");
  assert.deepEqual([(await get("/sticker/~bad", { "if-none-match": etag })).status, (await get("/sticker/~bad", { "if-none-match": `W/${etag}` })).status, (await get("/sticker/~good", { "if-none-match": etag })).status], [304, 304, 200]);

  assert.equal((await post(BOB, "/report", { kind: "job", id: "bad", reason: "illegal", note: "look at this" })).status, 200);
  assert.equal((await post(BOB, "/report", { kind: "sticker", id: "~bad", reason: "other" })).status, 200);
  const { cookie } = await login(), auth = { cookie };
  const { items } = await json("/admin/list", auth);
  assert.deepEqual(items.map((i) => [i.kind, i.id, i.count, i.state]).toSorted(), [["job", "bad", 1, "open"], ["sticker", "~bad", 1, "open"]]);
  for (const [kind, id] of [["job", "bad"], ["sticker", "~bad"]]) assert.equal((await act(cookie, { kind, id, action: "takedown" })).status, 200);

  const check = async (when) => {
    for (const [path, text] of Object.entries(await exits())) assert.equal(MARK.test(text), false, `${path} ${when}`);
    assert.equal((await get("/sticker/~bad", { "if-none-match": etag })).status, 404, when);
    const back = await post(ANN, "/restore", { rev: 2 });
    assert.deepEqual([back.status, await back.json()], [410, { error: "down" }]);
    assert.deepEqual(await (await post(BOB, "/call", { piece: "home/cat", name: "hello", args: "[]" })).json().then((a) => Object.keys(a)), ["error"]);
    assert.equal((await post(BOB, "/react", { page: "home", hits: [["~bad", 1, 1]] })).status, 400);
    assert.equal((await post(CID, "/report", { kind: "job", id: "bad", reason: "illegal" })).status, 410);
    const late = watch(t, CID);
    await until(() => late.pieces.length === 1, "a newcomer's page");
    assert.equal(MARK.test(late.raw), false, when);
    assert.ok(late.raw.includes(`"gone":["~bad"]`));
    late.close();
  };
  await until(() => seen.pieces.length === 1 && seen.raw.includes(`"t":"takedown"`) && seen.raw.includes(`"gone":["~bad"]`), "everyone on the page is told");
  await check("at once");
  seen.close();
  await first.stop();
  const kept = await readFile(log, "utf8");
  assert.equal(kept.trim().split("\n").length, 4, "one line was added");

  const second = await start(t, dir, env);
  await check("after a restart");
  assert.equal((await get("/admin/list", auth)).status, 401, "a session ends with the server");
  assert.equal((await post(ANN, "/restore", { rev: 1 })).status, 200, "the version before, which shared its data with it");
  const older = watch(t, CID);
  await until(() => older.pieces.length === 2, "the older version");
  assert.equal(MARK.test(older.raw), false);
  older.close();
  const again = await login();
  assert.deepEqual((await json("/admin/list", { cookie: again.cookie })).items.map((i) => i.state), ["down", "down"]);
  for (const [kind, id] of [["job", "bad"], ["sticker", "~bad"]]) assert.equal((await act(again.cookie, { kind, id, action: "allow" })).status, 200);
  const after = await exits();
  for (const path of ["/history", "/at?rev=2", "/stickers", "/sticker/~bad"]) assert.match(after[path], MARK, path);
  await second.stop();
  assert.ok((await readFile(log, "utf8")).startsWith(kept), "no line was changed");

  const files = await Promise.all((await readdir(dir)).map(async (name) => [name, await readFile(join(dir, name), "utf8")]));
  const bob = publicId(loadSalt(`${log}.salt`), BOB);
  assert.deepEqual(files.filter(([, text]) => text.includes(bob)).map(([name]) => name), ["events.jsonl.reports.jsonl"]);
  for (const secret of ["MARKED", cookie.split("=")[1], again.cookie.split("=")[1]]) {
    for (const [place, text] of [...files, ["output", first.out + second.out], ["broadcast", seen.raw]]) assert.equal(text.includes(secret), false, `${secret} in ${place}`);
  }
  assert.equal((first.out + second.out + seen.raw).includes(bob), false);
  assert.ok(ann);
});

test("without a key of the keeper there is no admin page at all, and reports are still taken", { timeout: 20_000 }, async (t) => {
  const { dir } = await seeded(t), server = await start(t, dir, { DEMO: "1" });
  for (const path of ["/admin", "/admin/", "/admin/list", "/admin/item?kind=job&id=bad", "/admin/admin.js"]) assert.deepEqual([(await get(path)).status, (await get(path)).text], [404, "{}"], path);
  for (const [path, method] of [["/admin/login", "POST"], ["/admin/act", "POST"], ["/admin/list", "PUT"]]) {
    const res = await fetch(site.base + path, { method, headers: { origin: "http://elsewhere" }, body: "{}" });
    assert.deepEqual([res.status, await res.text()], [404, "{}"], path);
  }
  assert.equal((await post(BOB, "/report", { kind: "job", id: "bad", reason: "scam" })).status, 200);
  await server.stop();
});

test("a key of the keeper that could be guessed stops the server from starting, and is not printed", { timeout: 20_000 }, async (t) => {
  const { dir } = await seeded(t);
  for (const key of ["", "x".repeat(20) + "MARKED-1234"]) {
    await assert.rejects(start(t, dir, { DEMO: "1", ADMIN_KEY: key }), (err) => /ADMIN_KEY needs at least 32 characters/.test(err.message) && !err.message.includes("MARKED"));
  }
});

test("reports over HTTP: what is refused, and why", { timeout: 20_000 }, async (t) => {
  const { dir } = await seeded(t), server = await start(t, dir, { DEMO: "1" });
  const ask = async (me, body) => { const res = await post(me, "/report", body); return [res.status, (await res.json()).error]; };
  const fine = { kind: "job", id: "bad", reason: "illegal" };
  assert.deepEqual(await ask("v1", { ...fine, id: "nothing" }), [404, "unknown"]);
  assert.deepEqual(await ask("v1", { ...fine, kind: "sticker" }), [404, "unknown"]);
  for (const wrong of [{ reason: "boring" }, { reason: "constructor" }, { kind: "page" }, { id: 7 }, { note: 7 }]) assert.deepEqual(await ask("v2", { ...fine, ...wrong }), [400, "report"], JSON.stringify(wrong));
  assert.deepEqual([await ask("v1", fine), await ask("v1", fine)], [[200, undefined], [200, undefined]]);
  const flood = await Promise.all(Array.from({ length: 6 }, () => ask("v3", fine)));
  assert.deepEqual(flood.filter(([status]) => status === 429), [[429, "fast"]]);
  const foreign = await fetch(`${site.base}/report?me=v4`, { method: "POST", headers: { origin: "http://elsewhere" }, body: JSON.stringify(fine) });
  assert.equal(foreign.status, 403);
  await server.stop();
});
