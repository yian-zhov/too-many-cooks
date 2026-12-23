// Where a request comes from, what the server makes of it, and how much one address may do.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addressOf, createAddressMark, networkOf } from "../server/identity.mjs";
import { createShares, PROMPT_PACE, STICKER_PACE } from "../server/limiter.mjs";
import { REACTIONS } from "../public/reaction-set.js";
import { createSite, until } from "./site.mjs";

test("a visitor's network is the IPv4 address or the first half of an IPv6 one, however it is written", () => {
  const same = (...all) => assert.equal(new Set(all.map(networkOf)).size, 1, all.join());
  same("203.0.113.7", "::ffff:203.0.113.7", "::FFFF:203.0.113.7");
  same("2001:db8:1:2::1", "2001:0DB8:0001:0002:ffff:ffff:ffff:ffff", "2001:db8:1:2:3:4:5:6");
  same("2001:db8::1", "2001:db8:0:0:5::", "2001:db8::5:0:0:1");
  same("fe80::1%eth0", "fe80::2");
  same("::1", "::2");
  const all = ["203.0.113.7", "203.0.113.8", "2001:db8:1:2::1", "2001:db8:1:3::1", "2001:db8::1", "::1"];
  assert.equal(new Set(all.map(networkOf)).size, all.length);
});

test("an address's mark says nothing about it and is another one after a restart", () => {
  const [a, b] = [createAddressMark(), createAddressMark()];
  assert.equal(a("203.0.113.7"), a("203.0.113.7"));
  assert.equal(a("2001:db8:1:2::1"), a("2001:db8:1:2::9"));
  assert.notEqual(a("203.0.113.7"), a("203.0.113.8"));
  assert.notEqual(a("203.0.113.7"), b("203.0.113.7"));
  assert.equal(a("203.0.113.7").includes("203"), false);
});

test("only a server that is told to trusts the header, and then it has to be there", () => {
  const from = (value) => ({ headers: value === undefined ? {} : { "x-client-ip": value }, socket: { remoteAddress: "10.0.0.1" } });
  assert.equal(addressOf(from("203.0.113.7"), false), "10.0.0.1");
  assert.equal(addressOf(from("203.0.113.7"), true), "203.0.113.7");
  for (const bad of [undefined, "", "unknown", "203.0.113.7, 203.0.113.8"]) assert.throws(() => addressOf(from(bad), true), /X-Client-IP/, bad);
});

test("a share is taken from the browser and the address, or from neither", () => {
  let t = 0;
  const share = createShares({ author: { burst: 2, perSecond: 0.1 }, address: { burst: 3, perSecond: 1 } }, { now: () => t });
  const ask = (author, address = "A1") => share({ author, address });
  assert.deepEqual([ask("ann"), ask("ann")], [null, null]);
  for (let i = 0; i < 20; i++) assert.equal(ask("ann"), "fast");
  assert.equal(ask("bob"), null, "her tries took nothing from the people around her");
  for (let i = 0; i < 20; i++) assert.equal(ask("cat"), "network-busy");
  assert.equal(ask("dan", "A2"), null);
  t = 1000;
  assert.deepEqual([ask("cat"), ask("cat")], [null, "network-busy"], "nor did the crowd's from her own");
  t = 2000;
  assert.equal(ask("cat"), null);
});

test("ten prompts in a row and then one every 20 seconds; sixty and one every 3 for an address", () => {
  let t = 0;
  const now = () => t, count = (share, author, tries) => { let n = 0; for (let i = 0; i < tries; i++) if (!share({ author: author ?? `b${i}-${t}`, address: "A1" })) n++; return n; };
  const alone = createShares(PROMPT_PACE, { now }), crowd = createShares(PROMPT_PACE, { now });
  assert.deepEqual([count(alone, "ann", 99), count(crowd, null, 99)], [10, 60]);
  t = 60_000;
  assert.deepEqual([count(alone, "ann", 99), count(crowd, null, 99)], [3, 20]);
  const stickers = createShares(STICKER_PACE, { now }), pack = createShares(STICKER_PACE, { now });
  assert.deepEqual([count(stickers, "ann", 99), count(pack, null, 99)], [3, 10]);
  t = 80_000;
  assert.deepEqual([count(stickers, "ann", 99), count(pack, null, 99)], [2, 1]);
});

async function demo(t, env = {}) {
  const site = createSite(), dir = await mkdtemp(join(tmpdir(), "cooks-"));
  t.after(() => rm(dir, { recursive: true }));
  const server = await site.start(t, dir, { DEMO: "1", DEMO_PACE: "0.01", ...env });
  const send = async (me, path, body, from) => { const res = await site.post(me, path, { provider: "deepseek", model: "deepseek-flash", ...body }, from && { "x-client-ip": from }); return [res.status, (await res.text()).match(/"error":"([^"]+)"/)?.[1]]; };
  return { site, dir, server, send };
}

test("forty people behind one address play without ever being told to wait", { timeout: 60_000 }, async (t) => {
  const { site, server, send } = await demo(t, { TRUST_CLIENT_IP: "1" }), SCHOOL = "203.0.113.7";
  const crowd = Array.from({ length: 40 }, (_, i) => `pupil-${i}`), seen = site.watch(t, "teacher");
  const all = (path, body) => Promise.all(crowd.map((me, i) => send(me, path, body(i), SCHOOL)));
  const fine = (answers, status, what) => assert.deepEqual([...new Set(answers.map(String))], [String([status, undefined])], what);
  const pupils = crowd.map((me) => site.browse(t, me, { headers: { "x-client-ip": SCHOOL } }));
  fine(await Promise.all(pupils.map(async (one, i) => { const { status, said } = await one.ask({ prompt: `note ${i}`, page: "home" }); return [status, said.error]; })), 202, "a prompt each, all at once");
  await until(() => crowd.every((_, i) => ["live", "gone", "failed"].includes(seen.stages.get(`note ${i}`)?.at(-1))), "all are done");
  assert.equal([...seen.failed.values()].some((why) => ["network-busy", "day-full", "own-pages"].includes(why)), false, [...seen.failed].join());
  fine(await all("/react", () => ({ page: "home", hits: [[[...REACTIONS.keys()][0], 1, 1]] })), 200, "a reaction each");
  const back = await all("/restore", () => ({ rev: 1, page: "home" }));
  assert.ok(back.every(([, error]) => [undefined, "author", "live"].includes(error)), `taking back is never too much: ${back.join(" ")}`);
  for (const page of ["one", "two"]) assert.deepEqual(await send("pupil-0", "/prompt", { prompt: "a cat", page }, SCHOOL), [202, undefined]);
  assert.deepEqual(await send("pupil-1", "/prompt", { prompt: "a cat", page: "three" }, SCHOOL), [202, undefined]);
  for (const one of [seen, ...pupils]) one.close();
  await server.stop();
});

test("new browser ids do not get one address past its limits, and a header of one's own does not either", { timeout: 60_000 }, async (t) => {
  const { server, send } = await demo(t);
  // This server was not told to trust the header, so whatever it says, all of them come from here.
  const answers = await Promise.all(Array.from({ length: 70 }, (_, i) => send(`id-${i}`, "/prompt", { prompt: `note ${i}`, page: "home" }, `198.51.100.${i}`)));
  const count = (what) => answers.filter((a) => String(a) === String(what)).length;
  assert.ok(count([202, undefined]) >= 60 && count([202, undefined]) <= 62, `${count([202, undefined])} went through`);
  assert.equal(count([202, undefined]) + count([429, "network-busy"]), 70);
  const stickers = [];
  for (let i = 0; i < 12; i++) stickers.push(await send(`id-${i}`, "/sticker", { prompt: "a cat" }, `198.51.100.${i}`));
  assert.deepEqual([stickers.filter(([status]) => status === 200).length, String(stickers.at(-1))], [10, "429,network-busy"]);
  await server.stop();
});

test("behind the proxy each address has its own limits, and a request without the header is an error and not a guess", { timeout: 60_000 }, async (t) => {
  const { dir, server, send } = await demo(t, { TRUST_CLIENT_IP: "1" });
  for (let i = 0; i < 10; i++) assert.equal((await send(`id-${i}`, "/sticker", { prompt: "a cat" }, `2001:db8::${i + 1}`))[0], 200);
  assert.deepEqual(await send("id-10", "/sticker", { prompt: "a cat" }, "2001:db8::ffff"), [429, "network-busy"]);
  assert.equal((await send("id-11", "/sticker", { prompt: "a cat" }, "2001:db8:0:1::1"))[0], 200);
  assert.equal((await send("id-12", "/prompt", { prompt: "a cat" }))[0], 500);
  assert.match(server.out, /X-Client-IP/);
  assert.equal(server.out.includes("2001:db8"), false);
  await server.stop();
  assert.equal((await readFile(join(dir, "events.jsonl"), "utf8").catch(() => "")).includes("2001:db8"), false);
});
