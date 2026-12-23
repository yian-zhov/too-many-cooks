// HTTP over the tunnel, with a stand-in for the tunnel and for the library. Here "sealed" is the plain text behind a "~", so that a test can
// read it. The real library is in sealed-tls.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { sealedFetch } from "../public/sealed-fetch.js";
import { LineError } from "../public/provider-ask.js";
import { reasonOf } from "../public/provider-stream.js";

const bytes = (text) => new TextEncoder().encode(text), textOf = (data) => new TextDecoder().decode(data);
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(setImmediate); };
const caught = (promise) => promise.then(() => assert.fail("it did not fail"), (err) => err);

// The other side says "HEL" on the way and "HELLO" once it has proved who it is, "BAD" if it is an impostor, "BYE" at the end, and anything else is its answer.
class Tls {
  static all = [];
  constructor(provider) { Object.assign(this, { host: `${provider}.test`, out: ["hello"], ready: false, ended: false, freed: 0 }); Tls.all.push(this); }
  use() { assert.equal(this.freed, 0, "the library is used after it was freed"); }
  take() { this.use(); const all = this.out.map((one) => `~${one}`).join(""); this.out = []; return bytes(all); }
  feed(data) {
    this.use();
    const text = textOf(data);
    if (text === "BAD") { this.out.push("alert"); throw new Error("invalid peer certificate"); }
    if (text === "HEL") return bytes("");
    if (text === "HELLO") { this.ready = true; return bytes(""); }
    if (text === "BYE") { this.ended = true; return bytes(""); }
    return data;
  }
  send(plain) { this.use(); assert.ok(this.ready, "nothing is sent before the other side has proved who it is"); this.out.push(textOf(plain)); }
  close() { this.use(); this.out.push("bye"); }
  free() { this.freed++; }
}
class Socket {
  static all = [];
  constructor(url) { Object.assign(this, { url, readyState: 0, sent: [], closed: 0 }); Socket.all.push(this); }
  send(data) { assert.equal(this.readyState, 1); this.sent.push(textOf(data)); }
  close() { this.closed++; this.readyState = 2; }
  open() { this.readyState = 1; this.onopen(); }
  hear(text) { this.onmessage({ data: bytes(text).buffer }); }
  end(code = 1006, reason = "") { this.readyState = 3; this.onclose({ code, reason }); }
}
globalThis.WebSocket = Socket;

function start(more = {}) {
  const res = sealedFetch({ Tls, wire: "wss://cooks.test/wire/", provider: "deepseek", ticket: "a/b", path: "/chat", method: "POST", headers: { authorization: "Bearer k" }, body: "\u732b", ...more });
  res.catch(() => {}); // Each test looks at it when it is ready to.
  return { res, ws: Socket.all.at(-1), tls: Tls.all.at(-1) };
}
async function proved(more) {
  const one = start(more);
  one.ws.open(); one.ws.hear("HELLO");
  await settle();
  return one;
}
const isShut = ({ ws, tls }) => { assert.equal(ws.closed, 1); assert.equal(tls.freed, 1); };

test("the request goes out only after the other side has proved who it is, and the ticket is in the address", async () => {
  const { ws } = start();
  assert.equal(ws.url, "wss://cooks.test/wire/deepseek?ticket=a%2Fb");
  assert.equal(ws.binaryType, "arraybuffer");
  ws.open();
  assert.deepEqual(ws.sent, ["~hello"]);
  ws.hear("HEL"); await settle();
  assert.deepEqual(ws.sent, ["~hello"]);
  ws.hear("HELLO"); await settle();
  assert.equal(ws.sent.slice(1).join(""), "~POST /chat HTTP/1.1\r\nhost: deepseek.test\r\naccept-encoding: identity\r\nconnection: close\r\nauthorization: Bearer k\r\ncontent-length: 3\r\n\r\n\u732b");
  const { ws: other } = await proved({ method: "GET", body: undefined });
  assert.equal(other.sent.slice(1).join(""), "~GET /chat HTTP/1.1\r\nhost: deepseek.test\r\naccept-encoding: identity\r\nconnection: close\r\nauthorization: Bearer k\r\n\r\n");
});

const ANSWERS = {
  "with a length": ["HTTP/1.1 200 OK\r\nContent-Length: 5\r\nX-A: b\r\n\r\nhello", false],
  "in chunks": ["HTTP/1.1 200 OK\r\nx-a:b\r\ntransfer-encoding: chunked\r\n\r\n3;note=1\r\nhel\r\n2\r\nlo\r\n0\r\ntrailer: 1\r\n\r\n", false],
  "until the goodbye": ["HTTP/1.1 200 OK\r\nx-a: b\r\n\r\nhello", true],
  "after a note in between": ["HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 200 OK\r\nx-a: b\r\ncontent-length: 5\r\n\r\nhello", false],
};
for (const [how, [raw, needsBye]] of Object.entries(ANSWERS)) {
  test(`an answer ${how} is the same whole or byte by byte`, async () => {
    for (const parts of [[raw], [...raw]]) {
      const one = await proved();
      for (const part of parts) one.ws.hear(part);
      if (needsBye) one.ws.hear("BYE");
      const res = await one.res;
      assert.deepEqual([res.status, res.headers.get("x-a"), await res.text()], [200, "b", "hello"]);
      await settle();
      isShut(one);
    }
  });
}

test("the parts of an answer are there as they come", async () => {
  const { ws, res } = await proved();
  ws.hear("HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\n");
  const reader = (await res).body.getReader();
  ws.hear("1\r\na\r\n");
  assert.equal(textOf((await reader.read()).value), "a");
  let isThere = false;
  const next = reader.read().then((got) => { isThere = true; return got; });
  await settle();
  assert.equal(isThere, false);
  ws.hear("1\r\nb\r\n");
  assert.equal(textOf((await next).value), "b");
});

test("an answer that was cut off is never taken for a whole one", async () => {
  const HEADS = ["content-length: 9", "transfer-encoding: chunked"], half = (head) => `HTTP/1.1 200 OK\r\n${head}\r\n\r\n4\r\nhalf\r\n`;
  for (const head of HEADS) {
    const goodbye = await proved({}), line = await proved({});
    for (const { ws } of [goodbye, line]) ws.hear(half(head).slice(0, head.startsWith("content") ? -4 : undefined));
    goodbye.ws.hear("BYE"); line.ws.end();
    assert.match((await caught((await goodbye.res).text())).message, /cut off/);
    const err = await caught((await line.res).text());
    assert.ok(err instanceof LineError && err.opened);
    isShut(goodbye); isShut(line);
  }
  const { ws, res } = await proved(); // Only a goodbye ends one without a length.
  ws.hear("HTTP/1.1 200 OK\r\n\r\nhalf"); ws.end();
  assert.ok(await caught((await res).text()) instanceof LineError);
  const early = await proved();
  early.ws.hear("HTTP/1.1 200"); early.ws.hear("BYE");
  assert.match((await caught(early.res)).message, /cut off/);
});

test("an impostor hears an alert and nothing else", async () => {
  const one = start();
  one.ws.open(); one.ws.hear("BAD");
  const err = await caught(one.res);
  assert.match(err.message, /certificate/);
  assert.equal(err instanceof LineError, false, "asking again would not help");
  assert.deepEqual(one.ws.sent, ["~hello", "~alert"]);
  isShut(one);
  one.ws.hear("HELLO"); one.ws.end(); await settle();
  assert.equal(one.ws.sent.length, 2, "what comes later is not listened to");
  isShut(one);
});

test("a tunnel that breaks says whether its ticket is used up, and one that was closed on purpose is no accident", async () => {
  const before = start(), after = start(), refused = start();
  before.ws.end();
  after.ws.open(); after.ws.end();
  refused.ws.open(); refused.ws.end(4000, "up");
  const errs = [await caught(before.res), await caught(after.res), await caught(refused.res)];
  assert.deepEqual(errs.map((err) => [err instanceof LineError, err.opened]), [[true, false], [true, true], [false, undefined]]);
  for (const one of [before, after, refused]) isShut(one);
});

test("the server's ordinary end of a tunnel does not make an answer whole", async () => {
  // It says 1000 "done" also when the way to the provider was cut in the middle. See server/wire.mjs.
  const heads = ["content-length: 9\r\n\r\nhalf", "transfer-encoding: chunked\r\n\r\n4\r\nhalf\r\n", "x: y\r\n\r\nhalf"];
  for (const rest of heads) {
    const one = await proved();
    one.ws.hear(`HTTP/1.1 200 OK\r\n${rest}`); one.ws.end(1000, "done");
    const err = await caught((await one.res).text());
    assert.ok(err instanceof LineError && err.opened, rest);
    isShut(one);
  }
  const inHead = await proved(), whole = await proved(), greeted = await proved();
  inHead.ws.hear("HTTP/1.1 200 OK\r\ncontent-"); inHead.ws.end(1000, "done");
  assert.ok(await caught(inHead.res) instanceof LineError);
  whole.ws.hear("HTTP/1.1 200 OK\r\ncontent-length: 5\r\n\r\nwhole"); whole.ws.end(1000, "done");
  assert.equal(await (await whole.res).text(), "whole");
  greeted.ws.hear("HTTP/1.1 200 OK\r\n\r\nwhole"); greeted.ws.hear("BYE"); greeted.ws.end(1000, "done");
  assert.equal(await (await greeted.res).text(), "whole");
});

test("a request that is too large for the tunnel is no accident, whichever limit it met", async () => {
  // One message over the limit is refused by the WebSocket itself, with 1009 and no reason.
  for (const [code, reason] of [[1009, ""], [4000, "up"]]) {
    const one = await proved();
    one.ws.end(code, reason);
    const err = await caught(one.res);
    assert.equal(err instanceof LineError, false, "asking again would end the same way");
    assert.match(err.message, /too much was sent/);
    isShut(one);
  }
  for (const reason of ["late", "over", "broken", "silent"]) {
    const one = await proved();
    one.ws.end(4000, reason);
    assert.ok(await caught(one.res) instanceof LineError, reason);
  }
});

test("a provider that our server cannot reach is a reason of its own, and no accident", async () => {
  const one = start();
  one.ws.open();
  one.ws.end(4000, "unreachable");
  const err = await caught(one.res);
  assert.deepEqual([err instanceof LineError, err.name, reasonOf(err)], [false, "ModelError", "unreachable"]);
  isShut(one);
});

test("a handshake has 20 seconds, an answer has as long as it takes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const slow = start(), fine = await proved();
  slow.ws.open();
  t.mock.timers.tick(19_999); await settle();
  assert.equal(slow.ws.closed, 0);
  t.mock.timers.tick(1);
  const err = await caught(slow.res);
  assert.ok(err instanceof LineError && err.opened);
  isShut(slow);
  t.mock.timers.tick(600_000);
  fine.ws.hear("HTTP/1.1 204 No Content\r\ncontent-length: 0\r\n\r\n");
  assert.equal((await fine.res).status, 204);
});

test("whoever stops closes the tunnel, before, in and after the head, and a reader who leaves does too", async () => {
  const reason = new Error("off"), off = AbortSignal.abort(reason), count = Socket.all.length;
  assert.equal(await caught(sealedFetch({ Tls, wire: "wss://x/", provider: "deepseek", ticket: "t", path: "/", method: "GET", headers: {}, signal: off })), reason);
  assert.equal(Socket.all.length, count, "no tunnel for one that is off already");
  const stops = [new AbortController(), new AbortController(), new AbortController()];
  const early = start({ signal: stops[0].signal }), inHead = await proved({ signal: stops[1].signal }), inBody = await proved({ signal: stops[2].signal });
  inBody.ws.hear("HTTP/1.1 200 OK\r\ncontent-length: 9\r\n\r\nhalf");
  const res = await inBody.res;
  for (const stop of stops) stop.abort(reason);
  assert.deepEqual([await caught(early.res), await caught(inHead.res), await caught(res.text())], [reason, reason, reason]);
  for (const one of [early, inHead, inBody]) isShut(one);
  const left = await proved();
  left.ws.hear("HTTP/1.1 200 OK\r\ncontent-length: 9\r\n\r\nhalf");
  const reader = (await left.res).body.getReader();
  await reader.read();
  await reader.cancel();
  assert.equal(left.ws.sent.at(-1), "~bye");
  isShut(left);
});

test("what is not HTTP is refused, and nothing grows without an end", async () => {
  const LONG = "x".repeat(66_000);
  for (const [raw, word] of [["SSH-2.0-x\r\n\r\n", /not an HTTP/], ["HTTP/1.1 200 OK\r\nno colon\r\n\r\n", /broken header/], ["HTTP/1.1 200 OK\r\ncontent-length: -1\r\n\r\n", /broken length/],
    [`HTTP/1.1 200 OK\r\na: ${LONG}`, /without an end/], [`HTTP/1.1 200 OK\r\n${`a: ${"y".repeat(1000)}\r\n`.repeat(70)}`, /without an end/]]) {
    const one = await proved();
    one.ws.hear(raw);
    assert.match((await caught(one.res)).message, word);
    isShut(one);
  }
  for (const chunk of ["zz\r\n", "-1\r\n", "1\r\nabc\r\n", "123456789\r\n"]) {
    const { ws, res } = await proved();
    ws.hear(`HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\n${chunk}`);
    assert.match((await caught((await res).text())).message, /broken chunk/);
  }
});
