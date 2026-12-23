// Runs the real server as a process and talks to it the way browsers do.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { LIBS } from "../public/libs.js";
import { createIncoming } from "../public/incoming.js";
import { applyFrame } from "../public/shared-hub.js";
import { createSite } from "./site.mjs";

const site = createSite(), viewers = new Set();
const leave = () => { for (const v of viewers) v.close(); viewers.clear(); };
let base = null; // Where the server is now. It gets a free port from the system each time.

async function start(dir) {
  const child = spawn(process.execPath, ["server/index.mjs"], { env: { ...process.env, PORT: 0, EVENT_LOG: join(dir, "events.jsonl"), DEMO_PACE: "0.01", DEMO: "1" }, stdio: ["ignore", "pipe", "inherit"] });
  const said = await new Promise((ok, no) => { child.stdout.once("data", ok); child.once("exit", () => no(new Error("server died"))); });
  [base] = String(said).match(/^http:\/\/localhost:[1-9]\d*(?= )/) ?? assert.fail(`no address in: ${said}`);
  site.base = base;
  const gone = new Promise((r) => child.once("exit", r));
  return { stop: () => { child.kill("SIGTERM"); return gone; } };
}
const post = async (me, path, body) => (await fetch(`${base}${path}?me=${me}`, { method: "POST", headers: { origin: base }, body: JSON.stringify(body) })).json();
// Sends a prompt from a browser that stays and answers for it.
async function order(t, me, body) {
  const player = site.browse(t, me);
  viewers.add(player);
  assert.equal((await player.ask(body)).status, 202);
}
const until = async (ok) => { for (let i = 0; i < 400 && !ok(); i++) await sleep(10); assert.ok(ok(), "timed out"); };

function watch(me, page = "home") {
  const stop = new AbortController();
  const seen = { state: {}, pieces: [], rooms: new Map(), says: [], order: [], close: () => stop.abort() };
  viewers.add(seen);
  (async () => {
    const res = await fetch(`${base}/events?me=${me}&page=${page}`, { signal: stop.signal });
    const read = createIncoming();
    let text = "";
    for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
      const blocks = (text + chunk).split("\n\n");
      text = blocks.pop();
      for (const block of blocks) {
        if (/^event: (mine|version)/.test(block)) continue;
        const data = JSON.parse(block.slice(block.indexOf("data: ") + 6));
        const shared = block.startsWith("event: shared");
        seen.order.push(shared ? "shared" : "main");
        if (shared) { seen.rooms = applyFrame(seen.rooms, data).rooms; seen.says.push(...(data.say ?? [])); }
        else { seen.state = read(data); seen.pieces = seen.state.pieces; }
      }
    }
  })().catch((e) => { if (e.name !== "AbortError") throw e; });
  return seen;
}

test("the page and its words come in the viewer's language", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "cooks-"));
  const server = await start(dir);
  t.after(async () => { await server.stop(); await rm(dir, { recursive: true }); });
  const get = (path, lang) => fetch(`${base}${path}`, { headers: { "accept-language": lang } });
  const page = await get("/", "he-IL,he;q=0.9,en;q=0.8");
  assert.match(page.headers.get("vary"), /accept-language/i);
  const html = await page.text();
  assert.match(html, /<html lang="he" dir="rtl">/);
  assert.ok(html.includes("מה לשנות?") && html.includes(`content="http://s{n}.localhost:${new URL(base).port}"`));
  assert.equal(html.includes("What should change?"), false);
  const words = await get("/words", "pt-PT");
  assert.match(words.headers.get("vary"), /accept-language/i);
  assert.equal((await words.json()).lang, "pt-BR");
});

test("every script the main page asks for is there, with all that it imports", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "cooks-")), server = await start(dir);
  t.after(async () => { await server.stop(); await rm(dir, { recursive: true }); });
  const seen = new Set(["shell.js"]);
  for (const file of seen) { // Grows while it is read.
    const res = await fetch(`${base}/${file}`);
    assert.equal(res.status, 200, file);
    for (const [, next] of (await res.text()).matchAll(/^(?:import|export)[^;]*? from "\.\/([^"]+)";$/gm)) seen.add(next);
  }
  assert.ok(seen.has("incoming.js") && seen.has("text-delta.js"), [...seen].join());
});

test("two browsers share a guestbook and a score, a flood stays out of the way, and a restart keeps the data", { timeout: 40_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "cooks-"));
  let server = await start(dir);
  let flooding = true;
  t.after(async () => { flooding = false; leave(); await server.stop(); await rm(dir, { recursive: true }); });
  const [ann, bob] = [watch("ann"), watch("bob")];
  await order(t, "ann", { prompt: "来个留言板" });
  await order(t, "ann", { prompt: "抢分小游戏" });
  await until(() => bob.pieces.length === 2);

  const answers = await post("ann", "/shared", { ops: [
    ["home/guestbook", "push", "notes", JSON.stringify("你好")], ["home/score", "add", "fox", "2"], ["home/score", "send", "", `{"x":1}`], ["home/nowhere", "set", "k", "1"], ["constructor", "set", "k", "1"]] });
  assert.deepEqual(answers, { answers: [true, true, true, "no such piece", "no such piece"] });
  await until(() => bob.says.length);
  assert.deepEqual(bob.rooms.get("home/guestbook").get("notes"), ["你好"]);
  assert.equal(bob.rooms.get("home/score").get("fox"), 2);
  assert.deepEqual(bob.says, [["home/score", { x: 1 }]]);

  const late = watch("late");
  await until(() => late.pieces.length === 2);
  assert.equal(late.order[0], "shared", "a script must find its data there when it starts");
  assert.equal(late.rooms.get("home/score").get("fox"), 2);

  const floods = Array.from({ length: 20 }, async (_, i) => { while (flooding) await post(`f${i}`, "/shared", { ops: Array.from({ length: 40 }, (_, k) => ["home/score", "set", `k${k}`, JSON.stringify("x".repeat(500) + Math.random())]) }); });
  const began = performance.now();
  await order(t, "bob", { prompt: "来一只猫" });
  await until(() => bob.pieces.some((p) => p.name === "cat"));
  assert.ok(performance.now() - began < 3000);
  flooding = false;
  await Promise.all(floods);

  await post("ann", "/shared", { ops: [["home/score", "add", "fox", "1"]] });
  leave(); // A stream that breaks off would count as an error.
  await server.stop();
  server = await start(dir);
  const back = watch("back");
  await until(() => back.pieces.length === 3);
  assert.equal(back.rooms.get("home/score").get("fox"), 3);
  assert.deepEqual(back.rooms.get("home/guestbook").get("notes"), ["你好"]);

  const rows = await (await fetch(`${base}/history`)).json();
  assert.deepEqual(rows.map((r) => r.name).sort(), ["cat", "guestbook", "score"]);
  assert.equal(JSON.stringify(rows).includes("<style"), false);
  assert.deepEqual((await (await fetch(`${base}/history?before=3`)).json()).map((r) => r.rev), [1, 2]);
  assert.equal((await fetch(`${base}/history?before=x`)).status, 400);
  const page = await (await fetch(`${base}/at?rev=3&from=2`)).json();
  assert.deepEqual([page.length, page.filter((p) => p.html).length], [3, 1]);
  assert.equal((await fetch(`${base}/at?rev=99`)).status, 400);
  const stage = await (await fetch(`${base}/stage`)).text();
  assert.equal(stage.includes("__PARTS__"), false);
  assert.ok(stage.includes("function createHub") && stage.includes("function createScope"));
  const { headers } = await fetch(`${base}/stage`);
  assert.equal(/script-src[^;]*(http|self|\*)/.test(headers.get("content-security-policy")), false, "the stage loads nothing from any address");
  for (const file of Object.values(LIBS).flat()) {
    const get = async (encoding) => { const res = await fetch(`${base}/lib/${file}`, { headers: { "accept-encoding": encoding } }); return [res.headers, await res.text()]; };
    const [[small, text], [plain, whole]] = [await get("gzip"), await get("identity")];
    assert.deepEqual([small, plain].map((h) => h.get("content-encoding")), ["gzip", null], file);
    for (const h of [small, plain]) assert.deepEqual([h.get("cache-control"), h.get("vary")], ["public, max-age=31536000, immutable", "accept-encoding"], file);
    assert.ok(text === whole && whole === await readFile(new URL(`../public/lib/${file}`, import.meta.url), "utf8"), file);
  }
  assert.equal((await fetch(`${base}/shell.js`)).headers.get("cache-control"), "no-cache", "its name stays when it changes");

  await order(t, "ann", { prompt: "去掉留言板" });
  await until(() => back.pieces.length === 2 && !back.rooms.has("home/guestbook"));
});

test("every page has its own address and its own pieces, and a prompt goes to the page it came from", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "cooks-"));
  const server = await start(dir);
  t.after(async () => { leave(); await server.stop(); await rm(dir, { recursive: true }); });
  for (const [path, status] of [["/", 200], ["/p/shop", 200], ["/p/Shop", 404], ["/p/", 404], ["/p/a/b", 404], ["/events?me=x&page=..", 400], ["/at?rev=0&page=..", 400]])
    assert.equal((await fetch(base + path)).status, status, path);
  assert.deepEqual(await post("ann", "/prompt", { prompt: "cat", page: "../x" }), { error: "page" });
  const [home, attic] = [watch("ann"), watch("bob", "attic")];
  await order(t, "ann", { prompt: "来一只猫", page: "attic" });
  await order(t, "ann", { prompt: "shop" });
  await until(() => attic.pieces.length === 1 && home.state.pages.some(([name]) => name === "shop"));
  assert.equal(attic.pieces[0].name, "cat");
  assert.deepEqual(home.pieces, []);
  assert.deepEqual((await (await fetch(`${base}/at?rev=2&page=shop`)).json()).map((p) => p.name), ["sign"]);
});
