// The real server and a browser that asks the model itself, request by request: who gets a question, what is in it, and what may come back.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import WebSocket from "ws";
import { loadSalt, publicId } from "../server/identity.mjs";
import { planText } from "./fake-model.mjs";
import { createSite, until } from "./site.mjs";

const KEY = `sk-${"0f1e2d3c4b5a69788796a5b4c3d2e1f0"}`, ADMIN_KEY = "keeper-0123456789-0123456789-0123456789";
const [ANN, BOB] = ["private-id-of-ann", "private-id-of-bob"], ADDRESS = "203.0.113.77";
const CHOICE = { provider: "deepseek", model: "deepseek-flash" };

// Nobody answers here but the test itself. No provider can be reached: the way out leads nowhere.
async function open(t, { events, ...env } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "remote-")), log = join(dir, "events.jsonl"), site = createSite();
  let news = { jobs: [] }, seen = null;
  t.after(() => rm(dir, { recursive: true }));
  t.after(() => seen?.close()); // Before the server stops.
  if (events) await writeFile(log, events(loadSalt(`${log}.salt`)).map((e) => `${JSON.stringify(e)}\n`).join(""));
  const run = await site.start(t, dir, { FAKE_MODEL: "http://127.0.0.1:1", EGRESS: "127.0.0.1:1", CALL_MS: "60000", ...env });
  seen = site.watch(t, ANN, "home", { tab: "one", onMine: (told) => { news = told; } });
  await until(() => seen.raw, "she is here");
  const send = async (path, body, me = ANN) => { const res = await site.post(me, path, body, { "x-client-ip": ADDRESS }); return [res.status, await res.json()]; };
  const jobOf = (id) => news.jobs.find((j) => j.id === id);
  const prompt = async (text) => { const [status, { id }] = await send("/prompt", { prompt: text, ...CHOICE }); assert.equal(status, 202); return id; };
  const question = async (id, step) => { await until(() => jobOf(id)?.ask?.step === step, `${step} of ${id}`); return jobOf(id).ask.n; };
  const take = async (id, step, tab = "one") => send("/take", { id, n: await question(id, step), tab });
  const plan = async (id, fields) => {
    const [status, { ticket, body }] = await take(id, "plan"), text = planText(fields);
    assert.equal(status, 200);
    assert.deepEqual(await send("/answer", { ticket, at: 0, text, end: { ok: true } }), [200, { at: text.length }]);
    return body;
  };
  const filesOf = async () => (await Promise.all((await readdir(dir)).map((name) => readFile(join(dir, name), "utf8")))).join();
  return { site, run, log, seen, send, jobOf, prompt, question, take, plan, filesOf, get news() { return news; } };
}

const knock = (site, ticket) => new Promise((resolve, reject) => {
  const ws = new WebSocket(`${site.base.replace("http", "ws")}/wire/deepseek?ticket=${ticket}`, { origin: site.base });
  ws.on("open", () => resolve(ws)).on("unexpected-response", (req, res) => { resolve(res.statusCode); req.destroy(); }).on("error", reject);
});

test("a page that still sends its key is told that it is old, and nothing comes of it", { timeout: 40_000 }, async (t) => {
  const all = await open(t);
  for (const apiKey of [KEY, "", null]) {
    for (const [path, body] of [["/prompt", { prompt: "a cat", ...CHOICE }], ["/prompt", { again: "x", ...CHOICE }], ["/take", { id: "x", n: 0, tab: "one" }], ["/answer", { ticket: "x", at: 0, text: "" }], ["/shared", { ops: [] }],
      ["/sticker", { prompt: "a cat", ...CHOICE }], ["/sticker/done", { ticket: "x", text: "" }], ["/translate", { rev: 1, lang: "de", ...CHOICE }], ["/key-ticket", { provider: "deepseek" }], ["/key", { provider: "deepseek" }], ["/vote", {}], ["/nowhere", {}]]) {
      assert.deepEqual(await all.send(path, { ...body, apiKey }), [400, { error: "old" }], path);
    }
  }
  await sleep(300); // Longer than the server takes to tell of a prompt.
  assert.deepEqual([all.news.jobs, all.seen.jobs, all.seen.pieces], [[], [], []]);
  const id = await all.prompt("a dog");
  await all.question(id, "plan");
  assert.deepEqual(all.news.jobs.map((j) => j.prompt), ["a dog"], "the first there is");
  all.seen.close();
  await all.run.stop();
  assert.equal(`${all.run.out}${await all.filesOf()}${all.seen.raw}`.includes(KEY.slice(0, 14)), false);
});

test("one tab of the author gets the question and a ticket, which opens one tunnel", { timeout: 40_000 }, async (t) => {
  const all = await open(t), id = await all.prompt("a cat"), n = await all.question(id, "plan");
  assert.equal(n, 1);
  assert.match(all.news.boot, /^[\w-]{36}$/);
  assert.deepEqual(await all.send("/take", { id, n, tab: "one" }, BOB), [410, { error: "gone" }]);
  assert.deepEqual(await all.send("/take", { id, n: 0, tab: "one" }), [410, { error: "gone" }], "nobody was away");
  assert.deepEqual(await all.send("/take", { id, n }), [400, { error: "bad" }]);
  const first = await all.send("/take", { id, n, tab: "one" }), [status, { ticket, provider, body, ...more }] = first;
  assert.deepEqual([status, provider, body.model, more], [200, "deepseek", "deepseek-flash", {}]);
  assert.deepEqual(await all.send("/take", { id, n, tab: "one" }), first, "the reply may have been lost");
  assert.deepEqual(await all.send("/take", { id, n, tab: "two" }), [409, { error: "taken" }]);
  assert.equal(all.seen.raw.includes(ticket), false, "a ticket is no news");

  const line = await knock(all.site, ticket);
  assert.equal(line.readyState, WebSocket.OPEN);
  assert.equal(await knock(all.site, ticket), 410, "one tunnel for each");
  line.close();
  await until(() => line.readyState === WebSocket.CLOSED, "the tunnel is closed");
  assert.deepEqual(await all.send("/take", { id, n, tab: "one" }), [410, { error: "gone" }], "a tunnel that broke needs a new ticket");
  await until(() => all.jobOf(id).ask?.n === 2, "so the question is put again");
});

test("an answer may look like a key and may be as long as an answer can be", { timeout: 40_000 }, async (t) => {
  const all = await open(t), cat = await all.prompt("a cat"), dog = await all.prompt("a dog");
  await all.plan(cat, { target: "cat" });
  await all.plan(dog, { target: "dog" });
  const [, { ticket }] = await all.take(cat, "write"), text = `{}\n<b>${KEY}</b>`;
  assert.deepEqual(await all.send("/answer", { ticket, at: 0, text }), [200, { at: text.length }]);
  assert.deepEqual(await all.send("/answer", { ticket, at: text.length + 1, text: "x" }), [409, { at: text.length }], "from where the server is");
  assert.deepEqual(await all.send("/answer", { ticket, at: 0, text: 5 }), [400, { at: text.length }]);
  assert.deepEqual(await all.send("/answer", { ticket, at: 0, text }, BOB), [410, {}]);

  const [, { ticket: long }] = await all.take(dog, "write"), MOST = 60_000;
  assert.deepEqual(await all.send("/answer", { ticket: long, at: 0, text: "\u0001".repeat(MOST) }), [200, { at: MOST }], "JSON writes each of these with six characters");
  assert.deepEqual(await all.send("/answer", { ticket: long, at: MOST, text: "x" }), [410, {}]);
  await until(() => all.jobOf(dog).stage === "failed", "too long");
});

test("only the number 0 from its author brings back a prompt whose player was away", { timeout: 60_000 }, async (t) => {
  const all = await open(t), id = await all.prompt("a cat"), n = await all.question(id, "plan");
  await until(() => all.jobOf(id).stage === "away", "nobody came for it");
  assert.equal(all.jobOf(id).ask, null);
  for (const [number, me] of [[n, ANN], [n + 1, ANN], [0, BOB]]) assert.deepEqual(await all.send("/take", { id, n: number, tab: "one" }, me), [410, { error: "gone" }]);
  await sleep(300);
  assert.equal(all.jobOf(id).stage, "away");
  assert.deepEqual(await all.send("/take", { id, n: 0, tab: "one" }), [202, {}]);
  assert.equal(await all.question(id, "plan"), n + 1);
  assert.equal(all.jobOf(id).stage, "aiming");
  assert.equal((await all.take(id, "plan"))[0], 200);
});

// A page with things of Bob's. What the keeper takes down later is marked "bad".
const put = (rev, name, jobId, author) => ({ t: "put", rev, at: rev, piece: { page: "home", name, box: [0, 0, 9, 9], html: `<b>text-${jobId}</b>`, code: "", author, prompt: `prompt-${jobId}`, jobId, rev, at: rev } });
const seeds = (salt) => [put(1, "cat", "job-good", publicId(salt, BOB)), put(2, "badhat", "job-bad", publicId(salt, BOB)), put(3, "tree", "job-ann", publicId(salt, ANN))];

test("a question says nothing of who anybody is, where they are and what was reported", { timeout: 40_000 }, async (t) => {
  const apart = await mkdtemp(join(tmpdir(), "marks-")), KEY_MARKS = join(apart, "marks");
  t.after(() => rm(apart, { recursive: true }));
  const all = await open(t, { events: seeds, KEY_MARKS, TRUST_CLIENT_IP: "1" }), salt = loadSalt(`${all.log}.salt`);
  assert.equal((await all.send("/report", { kind: "job", id: "job-good", reason: "illegal", note: "REPORTED words" }, BOB))[0], 200);
  const id = await all.prompt("a better cat"), planned = await all.plan(id, { target: "cat", kind: "bug", need: ["home/badhat"] }), [status, { body: written }] = await all.take(id, "write");
  assert.equal(status, 200);
  const marks = (await readFile(KEY_MARKS, "utf8")).trim().split("\n");
  assert.ok(marks.length > 0 && marks.every((mark) => mark.length > 10));
  for (const [step, body] of Object.entries({ planned, written })) {
    const text = JSON.stringify(body);
    assert.match(text, /a better cat/, step);
    assert.match(text, /badhat/, step);
    for (const secret of [ANN, BOB, publicId(salt, ANN), publicId(salt, BOB), "private-id", id, ADDRESS, ...marks, "REPORTED", "illegal"]) assert.equal(text.includes(secret), false, `${secret} in ${step}`);
    // The text and the prompt of a piece hold its job id here, and may be shown.
    assert.equal(/job-/.test(text.replaceAll(/(text|prompt)-job-\w+/g, "")), false, `a job id in ${step}`);
  }
});

test("what is taken down while a question waits is not in it any more, and a prompt that uses it stops", { timeout: 40_000 }, async (t) => {
  const all = await open(t, { events: seeds, ADMIN_KEY }), headers = { origin: all.site.base };
  const [cat, sun, hat] = [await all.prompt("a better cat"), await all.prompt("a sun"), await all.prompt("a better hat")];
  await all.plan(cat, { target: "cat" });
  await all.plan(sun, { target: "sun" });
  await all.plan(hat, { target: "badhat" });
  const [, before] = await all.take(cat, "write"), n = await all.question(sun, "write"), used = await all.question(hat, "write");
  assert.match(JSON.stringify(before.body), /bad/);

  const login = await fetch(`${all.site.base}/admin/login`, { method: "POST", headers, body: JSON.stringify({ key: ADMIN_KEY }) }), cookie = login.headers.get("set-cookie").split(";")[0];
  const down = await fetch(`${all.site.base}/admin/act`, { method: "POST", headers: { ...headers, cookie }, body: JSON.stringify({ kind: "job", id: "job-bad", action: "takedown" }) });
  assert.equal(down.status, 200);

  const [status, after] = await all.send("/take", { id: sun, n, tab: "one" });
  assert.equal(status, 200);
  assert.match(JSON.stringify(after.body), /a sun/);
  assert.doesNotMatch(JSON.stringify(after.body), /bad/);
  assert.doesNotMatch(JSON.stringify((await all.take(cat, "write"))[1].body), /bad/, "nor if the same tab asks once more");
  assert.deepEqual(await all.send("/take", { id: hat, n: used, tab: "one" }), [410, { error: "gone" }]);
  await until(() => all.jobOf(hat).stage === "gone", "its author is told");
});

test("with real models no answer is ever written beforehand", { timeout: 40_000 }, async (t) => {
  const all = await open(t), id = await all.prompt("a cat");
  await all.question(id, "plan");
  const { n } = all.news.jobs.find((j) => j.id === id).ask;
  const asked = [await all.send("/take", { id, n, tab: "one" }), await all.send("/sticker", { prompt: "a cat", ...CHOICE })];
  assert.deepEqual(asked.map(([status, said]) => [status, "body" in said, "ticket" in said, "canned" in said]), [[200, true, true, false], [200, true, true, false]]);
  all.seen.close();
  await all.run.stop();
});
