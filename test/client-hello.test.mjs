// The first bytes of a tunnel, which anyone on the internet may write.
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Duplex } from "node:stream";
import { connect } from "node:tls";
import { createHelloReader, MAX_HELLO } from "../server/client-hello.mjs";

const NAME = "api.deepseek.com";
// What Node's own TLS says first.
const realHello = (servername, more = {}) => new Promise((resolve) => {
  const line = new Duplex({ read() {}, write(bytes, _, done) { resolve(Buffer.from(bytes)); done(); } });
  connect({ socket: line, servername, ...more }).on("error", () => {});
});
const u16 = (n) => [n >> 8, n & 255];
const field = (size, bytes) => [...(size === 1 ? [bytes.length] : u16(bytes.length)), ...bytes];
const extension = (type, bytes) => [...u16(type), ...field(2, bytes)];
const sni = (name, type = 0) => extension(0, field(2, [type, ...field(2, [...Buffer.from(name, "latin1")])]));
const bodyOf = (extensions) => [3, 3, ...Array(32).fill(7), ...field(1, []), ...field(2, [0x13, 1]), ...field(1, [0]), ...field(2, extensions.flat())];
const messageOf = (body, type = 1) => [type, 0, ...u16(body.length), ...body];
const record = (bytes, type = 22) => [type, 3, 1, ...field(2, bytes)];
const helloWith = (...extensions) => Buffer.from(record(messageOf(bodyOf(extensions))));
const readAll = (bytes) => createHelloReader()(Buffer.from(bytes));
function readIn(bytes, step) {
  const read = createHelloReader();
  for (let at = 0; at < bytes.length; at += step) {
    const name = read(bytes.subarray(at, at + step));
    if (name !== undefined) return { name, at: Math.min(at + step, bytes.length) };
  }
  return { name: undefined };
}

test("the name is read from what a real client says, however it is cut", async () => {
  for (const more of [{}, { maxVersion: "TLSv1.2" }, { ALPNProtocols: ["http/1.1"] }]) {
    const hello = await realHello(NAME, more);
    assert.equal(readAll(hello), NAME);
    for (const step of [1, 2, 3, 5, 7, 100, 516]) assert.deepEqual(readIn(hello, step), { name: NAME, at: hello.length }, `${step} at a time`);
  }
});

test("a hello may be spread over several records", async () => {
  const hello = await realHello(NAME), message = hello.subarray(5);
  for (const size of [1, 2, 3, 4, 50, 200]) {
    const records = [];
    for (let at = 0; at < message.length; at += size) records.push(...record([...message.subarray(at, at + size)]));
    for (const step of [1, 9, records.length]) assert.equal(readIn(Buffer.from(records), step).name, NAME, `records of ${size}, ${step} at a time`);
  }
});

test("a name is given as it was written: whoever compares it decides", () => {
  for (const name of ["API.deepseek.com", "api.deepseek.com.", "api.deepseek.com\0.example.com", "x"]) assert.equal(readAll(helloWith(sni(name))), name);
});

test("a hello that names nobody, two servers or a hidden one is refused", async () => {
  assert.equal(readAll(await realHello("")), null);
  assert.equal(readAll(helloWith()), null);
  assert.equal(readAll(helloWith(sni(NAME), sni("example.com"))), null);
  assert.equal(readAll(helloWith(sni(NAME, 1))), null, "not a host name");
  assert.equal(readAll(helloWith(sni(NAME), extension(0xfe0d, [0]))), null, "an encrypted hello");
  const two = [0, ...field(2, [...Buffer.from(NAME)])];
  assert.equal(readAll(helloWith(extension(0, field(2, [...two, ...two])))), null, "two in one list");
  assert.equal(readAll(helloWith(extension(0, [...field(2, two), 0]))), null, "something after the list");
  assert.equal(readAll(helloWith(extension(0, []))), null);
});

test("anything that is not a hello is refused as soon as that is clear", () => {
  const good = messageOf(bodyOf([sni(NAME)]));
  assert.equal(readAll(record(good)), NAME);
  assert.equal(readAll("GET / HTTP/1.1\r\n\r\n"), null);
  assert.equal(readAll(record(good, 23)), null, "not a handshake");
  assert.equal(readAll([22, 2, 0, ...field(2, good)]), null, "not TLS");
  assert.equal(readAll([22, 3, 1, 0, 0]), null, "an empty record");
  assert.equal(readAll([22, 3, 1, 0x40, 1]), null, "a record that is too long");
  assert.equal(readAll(record([2])), null, "another handshake message, from its first byte");
  assert.equal(readAll(record([1, 1, 0, 0])), null, "a hello that would be too long, from its length");
  assert.equal(readAll(record([...good, 1])), null, "something after it in the same record");
  assert.equal(readAll(record(messageOf([...bodyOf([sni(NAME)]), 0]))), null, "something after the extensions");
  assert.equal(readAll(record(messageOf(bodyOf([sni(NAME)]).slice(0, -1)))), null, "one byte short");
});

test("no bytes make it throw, and it never waits for more than a hello may have", async () => {
  const good = await realHello(NAME);
  for (let at = 0; at < good.length; at += 1) for (const value of [0, 1, 127, 255, good[at] ^ 1]) {
    const name = readAll(Buffer.concat([good.subarray(0, at), Buffer.from([value]), good.subarray(at + 1)]));
    assert.ok(name === undefined || name === null || typeof name === "string");
  }
  for (let at = 0; at < good.length; at += 1) assert.equal(readAll(good.subarray(0, at)), undefined, `cut at ${at}`);
  for (let i = 0; i < 2000; i += 1) assert.ok([null, undefined].includes(readAll(randomBytes(200))));
  for (let i = 0; i < 2000; i += 1) assert.ok([null, undefined].includes(readAll(record(messageOf([...randomBytes(300)])))));
  const endless = readIn(Buffer.concat(Array.from({ length: 200 }, () => Buffer.from(record([1, 0, 0x3f, 0xff, ...Array(396).fill(0)])))), 1000);
  assert.equal(endless.name, null);
  assert.ok(endless.at <= MAX_HELLO + 1000 + 50 * 5, `${endless.at}`);
});
