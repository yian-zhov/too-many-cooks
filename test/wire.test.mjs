// The tunnel between a player's browser and a model provider, with real TLS inside. The fake provider and the players share a secret
// instead of a certificate, so no key has to lie in the repository.
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { connect as connectTcp, createServer as createTcpServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { connect as connectTls, createServer as createTlsServer } from "node:tls";
import WebSocket, { createWebSocketStream } from "ws";
import { createEgress } from "../server/egress.mjs";
import { createTickets } from "../server/tickets.mjs";
import { createDial, createWire, HOSTS, MAX_DOWN, MAX_UP, MOST_OPEN } from "../server/wire.mjs";
import { createSite, until } from "./site.mjs";

const HOST = "api.deepseek.com", ORIGIN = "https://cooks.test";
const SECRET = { psk: Buffer.alloc(32, 5), identity: "player" }, CIPHER = { ciphers: "PSK-AES128-GCM-SHA256", maxVersion: "TLSv1.2" };

async function listen(t, server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return server.address().port;
}

// `answer(socket)` gets each connection of the provider, inside TLS; or outside of it, if `isBare`.
async function setup(t, { answer = (socket) => socket.pipe(socket), isBare = false, dial, address = () => "home", ...more } = {}) {
  const dialed = [], ends = [], lines = [];
  const take = (socket) => { socket.on("error", () => {}); ends.push(socket); answer(socket); };
  const provider = await listen(t, isBare ? createTcpServer({ allowHalfOpen: true }, take) : createTlsServer({ ...CIPHER, pskCallback: () => SECRET.psk }, take));
  const tickets = createTickets();
  const wire = createWire({
    tickets, origin: () => ORIGIN, addressOf: address, log: (...words) => lines.push(words.join(" ")),
    dial: dial ?? (async (host) => { dialed.push(host); const far = connectTcp(provider, "127.0.0.1"); await once(far, "connect"); return far; }), ...more,
  });
  const site = createHttpServer().on("upgrade", wire.upgrade), port = await listen(t, site), sockets = [];
  t.after(() => { sockets.forEach((ws) => ws.terminate()); ends.forEach((socket) => socket.destroy()); });
  const give = (over) => tickets.give({ author: "ann", tab: "t1", job: "j1", step: "write", size: "write", provider: "deepseek", limitMs: 60_000, ...over });
  // Resolves to the open WebSocket, with `closed` for how it ends, or to the status of the refusal.
  function open(ticket, { path = "/wire/deepseek", origin = ORIGIN } = {}) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}?ticket=${ticket}`, { origin });
    sockets.push(ws);
    ws.closed = new Promise((resolve) => { ws.on("close", (code, reason) => resolve(`${code} ${reason}`)); });
    ws.on("error", () => {});
    return new Promise((resolve) => { ws.on("open", () => resolve(ws)); ws.on("unexpected-response", (req, res) => { resolve(res.statusCode); req.destroy(); }); });
  }
  const seal = (ws, servername = HOST) => {
    const line = createWebSocketStream(ws).on("error", () => {});
    const sealed = connectTls({ socket: line, servername, ...CIPHER, pskCallback: () => SECRET, checkServerIdentity: () => undefined });
    return sealed.on("error", () => {});
  };
  return { tickets, wire, give, open, seal, dialed, ends, lines };
}
// The first bytes of a client that wants `name`, for the tests that need no TLS after them.
const hello = async (name = HOST) => {
  let first;
  const line = new (await import("node:stream")).Duplex({ read() {}, write(bytes, _, done) { first ??= Buffer.from(bytes); done(); } });
  connectTls({ socket: line, servername: name }).on("error", () => {});
  await until(() => first, "a hello");
  return first;
};

test("the hosts are those of the menu", () => {
  assert.deepEqual(HOSTS, { deepseek: "api.deepseek.com", gemini: "generativelanguage.googleapis.com" });
});

test("a player speaks TLS with the provider, and the log names neither the ticket nor the visitor", async (t) => {
  const all = await setup(t, { address: () => "203.0.113.7" }), ticket = all.give();
  const ws = await all.open(ticket), sealed = all.seal(ws);
  await once(sealed, "secureConnect");
  sealed.write("a secret key");
  assert.equal(String((await once(sealed, "data"))[0]), "a secret key");
  assert.deepEqual(all.dialed, [HOST]);
  assert.equal(all.wire.open, 1);
  assert.equal(all.tickets.lineOf(ticket).closedAt, null);
  ws.close();
  await until(() => all.wire.open === 0 && all.lines.length, "the end");
  assert.equal(typeof all.tickets.lineOf(ticket).closedAt, "number");
  assert.match(all.lines[0], /^\d{4}-\S+Z tunnel deepseek write \d+ ms, up \d+, down \d+, left$/);
  assert.equal(all.lines[0].includes(ticket) || all.lines[0].includes("203.0.113.7"), false);
  await until(() => all.ends[0].destroyed, "the provider's side closes too");
});

test("without a good ticket, from another page or to anywhere else there is no tunnel", async (t) => {
  const all = await setup(t), ticket = all.give();
  assert.equal(await all.open("nonsense"), 410);
  assert.equal(await all.open(""), 410);
  assert.equal(await all.open(ticket, { origin: "https://s1.stage.test" }), 403);
  assert.equal(await all.open(ticket, { origin: null }), 403, "a client that does not say where it comes from");
  assert.equal(await all.open(ticket, { path: "/wire/gemini" }), 410, "a ticket for another provider");
  for (const path of ["/wire/openai", "/wire/", "/wire/toString", "/wire/deepseek/x", "/events", "//", "/wire/api.deepseek.com:22"]) assert.equal(await all.open(ticket, { path }), 404, path);
  assert.ok(await all.open(ticket) instanceof WebSocket, "none of that used it up");
  assert.equal(await all.open(ticket), 410, "used");
  assert.deepEqual(all.dialed, []);
});

test("a hello for another server, none, or none in time never reaches the provider", async (t) => {
  const all = await setup(t, { helloMs: 300 });
  for (const first of [await hello("storage.googleapis.com"), await hello("API.deepseek.com"), Buffer.from("GET / HTTP/1.1\r\n\r\n"), Buffer.alloc(20_000, 22)]) {
    const ws = await all.open(all.give());
    ws.send(first);
    assert.equal(await ws.closed, "4000 hello");
  }
  const text = await all.open(all.give());
  text.send("hello");
  assert.equal(await text.closed, "4000 text");
  const mute = await all.open(all.give());
  assert.equal(await mute.closed, "4000 hello");
  const slow = await all.open(all.give());
  slow.send((await hello()).subarray(0, 100));
  assert.equal(await slow.closed, "4000 hello");
  assert.deepEqual(all.dialed, []);
});

test("a hello may come in pieces, with what follows right behind it", async (t) => {
  let got = Buffer.alloc(0);
  const all = await setup(t, { isBare: true, answer: (socket) => socket.on("data", (bytes) => { got = Buffer.concat([got, bytes]); }) });
  const ws = await all.open(all.give()), first = await hello(), rest = Buffer.alloc(100_000, 9);
  for (let at = 0; at < first.length; at += 7) ws.send(first.subarray(at, at + 7));
  for (let at = 0; at < rest.length; at += 10_000) ws.send(rest.subarray(at, at + 10_000));
  await until(() => got.length === first.length + rest.length, "everything");
  assert.ok(got.equals(Buffer.concat([first, rest])), "in order, nothing twice");
});

test("a ticket that ends closes its tunnel on both sides, also before the provider is reached", async (t) => {
  const all = await setup(t), ticket = all.give(), ws = await all.open(ticket), sealed = all.seal(ws);
  await once(sealed, "secureConnect");
  all.tickets.revoke(ticket);
  assert.equal(await ws.closed, "4000 over");
  await until(() => all.ends[0].destroyed, "the provider's side");

  let asked = null;
  const never = await setup(t, { dial: (host, signal) => { asked = signal; return new Promise((_, no) => { signal.addEventListener("abort", () => no(signal.reason)); }); } });
  const early = never.give(), waiting = await never.open(early);
  waiting.send(await hello());
  await until(() => asked, "a connection is being made");
  never.tickets.revoke(early);
  assert.equal(await waiting.closed, "4000 over");
  assert.equal(asked.aborted, true);
});

test("a tunnel lives as long as its ticket", async (t) => {
  const all = await setup(t), ws = await all.open(all.give({ limitMs: 400 })), startedAt = Date.now();
  await once(all.seal(ws), "secureConnect");
  assert.equal(await ws.closed, "4000 late");
  assert.ok(Date.now() - startedAt < 2000);
});

test("too much in either direction ends the tunnel", async (t) => {
  const got = { up: 0 };
  const all = await setup(t, { isBare: true, maxUp: 50_000, maxDown: { write: 1_000_000, key: 1000 }, answer: (socket) => { socket.on("data", (bytes) => { got.up += bytes.length; }); socket.write(Buffer.alloc(600_000)); } });
  const up = await all.open(all.give());
  up.send(await hello());
  for (let i = 0; i < 10; i += 1) up.send(Buffer.alloc(9_000));
  assert.equal(await up.closed, "4000 up");
  assert.ok(got.up <= 50_000, `${got.up}`);

  let down = 0;
  const key = await all.open(all.give({ step: "key", size: "key" }));
  key.on("message", (bytes) => { down += bytes.length; });
  key.send(await hello());
  assert.equal(await key.closed, "4000 down");
  assert.ok(down <= 1000, `${down}`);

  const big = await all.open(all.give());
  big.send(Buffer.alloc(60_000));
  assert.match(await big.closed, /^1009 /, "one message that is too long");
  const empty = await all.open(all.give());
  for (let i = 0; i < 9_000; i += 1) empty.send(Buffer.alloc(0));
  assert.equal(await empty.closed, "4000 up", "empty messages are not free");
  const pings = await all.open(all.give());
  let pongs = 0;
  pings.on("pong", () => { pongs += 1; });
  for (let sent = 0; sent < 9_000 && pings.readyState === pings.OPEN;) { // Not all at once: "ws" itself drops a client with more than 60 pongs on the way.
    for (let i = 0; i < 50; i += 1, sent += 1) pings.ping();
    await until(() => pongs === sent || pings.readyState !== pings.OPEN, "the pongs");
  }
  assert.equal(await pings.closed, "4000 up", "nor are pings");
});

test("the limits are those of the design", () => {
  const MB = 1024 * 1024;
  assert.deepEqual([MAX_UP, MAX_DOWN, MOST_OPEN], [MB, { plan: 2 * MB, write: 8 * MB, think: 24 * MB, key: MB / 4 }, { author: 5, address: 16, site: 64 }]);
});

test("so many at once for a browser, an address and the site; a refusal does not use up the ticket", async (t) => {
  let where = "a";
  const all = await setup(t, { most: { author: 2, address: 3, site: 4 }, address: () => where });
  const give = (author) => all.give({ author }), ann = [await all.open(give("ann")), await all.open(give("ann"))], third = give("ann");
  assert.equal(await all.open(third), 429);
  assert.ok(await all.open(give("bob")) instanceof WebSocket);
  assert.equal(await all.open(give("cid")), 429, "the address is full");
  where = "b";
  assert.ok(await all.open(give("dan")) instanceof WebSocket);
  assert.equal(await all.open(give("eve")), 429, "the site is full");
  ann[0].terminate();
  await until(() => all.wire.open === 3, "a free place");
  where = "a";
  assert.ok(await all.open(third) instanceof WebSocket);
});

test("a browser that reads slowly holds the provider back, and still gets everything, also after the provider has left", async (t) => {
  const size = 40_000_000;
  let sent = 0;
  const answer = (socket) => {
    const more = () => { while (sent < size) { sent += 100_000; if (!socket.write(Buffer.alloc(100_000, 3))) return; } socket.end(); };
    socket.on("drain", more).once("data", more).resume();
  };
  const all = await setup(t, { isBare: true, answer, maxDown: { write: size } }), ws = await all.open(all.give());
  let got = 0;
  ws.on("message", (bytes) => { got += bytes.length; });
  ws.send(await hello());
  await until(() => got, "a first part");
  ws.pause();
  let before = -1;
  while (before !== sent) { before = sent; await sleep(300); }
  assert.ok(sent < size, `the provider was held back at ${sent}`);
  ws.resume();
  assert.equal(await ws.closed, "1000 done");
  assert.equal(got, size);
});

test("a provider that reads slowly holds the browser back", async (t) => {
  const all = await setup(t, { isBare: true, maxUp: 80_000_000, answer: (socket) => socket.pause() }), ws = await all.open(all.give());
  ws.send(await hello());
  await until(() => all.ends.length, "the provider");
  for (let i = 0; i < 700; i += 1) ws.send(Buffer.alloc(100_000));
  let before = -1;
  while (before !== ws.bufferedAmount) { before = ws.bufferedAmount; await sleep(300); }
  assert.ok(ws.bufferedAmount > 10_000_000, `${ws.bufferedAmount} bytes wait in the browser`);
  all.ends[0].resume();
  await until(() => ws.bufferedAmount === 0, "it goes on");
});

test("a provider that breaks off or cannot be reached is told apart from one that is done", async (t) => {
  const broken = await setup(t, { isBare: true, answer: (socket) => socket.once("data", () => socket.resetAndDestroy()) }), one = await broken.open(broken.give());
  one.send(await hello());
  assert.equal(await one.closed, "4000 broken");
  const done = await setup(t, { isBare: true, answer: (socket) => socket.once("data", () => socket.end("bye")) }), two = await done.open(done.give());
  const said = once(two, "message");
  two.send(await hello());
  assert.equal(String((await said)[0]), "bye");
  assert.equal(await two.closed, "1000 done");
  const away = await setup(t, { dial: async () => { throw new Error("no way"); } }), three = await away.open(away.give());
  three.send(await hello());
  assert.equal(await three.closed, "4000 unreachable");
  const slow = await setup(t, { dialMs: 100, dial: () => new Promise(() => {}) }), four = await slow.open(slow.give());
  four.send(await hello());
  assert.equal(await four.closed, "4000 unreachable");
});

test("a quiet tunnel stays open while the browser answers, and closes when it does not", async (t) => {
  const all = await setup(t, { pingMs: 50 }), ws = await all.open(all.give());
  await once(all.seal(ws), "secureConnect");
  await sleep(600);
  assert.equal(ws.readyState, ws.OPEN);
  ws.pause(); // Like a phone that has gone out of reach.
  await until(() => all.wire.open === 0, "it is noticed");
  assert.match(all.lines[0], /silent$/);
});

test("through the way out: the same host, and an error if it refuses", async (t) => {
  const provider = await listen(t, createTcpServer((socket) => socket.end("hello")));
  const egress = (allowed) => listen(t, createEgress({ allowed: new Set(allowed), ways: new Map([[`${HOST}:443`, { host: "127.0.0.1", port: provider }]]), log: () => {} }));
  const far = await createDial(`127.0.0.1:${await egress([`${HOST}:443`])}`)(HOST, new AbortController().signal);
  assert.equal(String((await once(far, "data"))[0]), "hello");
  await assert.rejects(createDial(`127.0.0.1:${await egress([])}`)(HOST, new AbortController().signal), /egress said 403/);
  await assert.rejects(createDial("127.0.0.1:1")(HOST, new AbortController().signal), /ECONNREFUSED/);
});

test("the real server lets nobody through without a ticket and goes on serving the page", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "wire-"));
  t.after(() => rm(dir, { recursive: true }));
  const site = createSite();
  await site.start(t, dir);
  const status = (path, origin) => new Promise((resolve, no) => {
    new WebSocket(`${site.base.replace("http", "ws")}${path}`, { origin }).on("unexpected-response", (req, res) => { resolve(res.statusCode); req.destroy(); }).on("error", no);
  });
  assert.equal(await status("/wire/deepseek?ticket=x", site.base), 410);
  assert.equal(await status("/wire/deepseek?ticket=x", "https://example.com"), 403);
  assert.equal(await status("/events?me=x", site.base), 404);
  assert.equal((await fetch(site.base)).status, 200);
});
