// The way out of the server's container: only to the model providers.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { connect, createServer as createTcpServer } from "node:net";
import { once } from "node:events";
import { ALLOWED, createEgress, waysFrom } from "../server/egress.mjs";

async function listen(t, server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  return server.address().port;
}
// Resolves to { status, socket } of a CONNECT.
function tunnel(port, path) {
  const req = request({ port, host: "127.0.0.1", method: "CONNECT", path }).end();
  return new Promise((ok, no) => { req.on("connect", (res, socket) => ok({ status: res.statusCode, socket })); req.on("error", no); });
}

test("what may be reached is what the menu of models names, on the HTTPS port", () => {
  assert.deepEqual([...ALLOWED].sort(), ["api.deepseek.com:443", "generativelanguage.googleapis.com:443"]);
});

test("an allowed address gets a tunnel, everything else is refused without a connection", async (t) => {
  let asked = 0;
  const target = await listen(t, createServer((req, res) => { asked += 1; res.end("hello"); }));
  const lines = [];
  const port = await listen(t, createEgress({ allowed: new Set([`127.0.0.1:${target}`]), log: (...words) => lines.push(words.join(" ")) }));

  const { status, socket } = await tunnel(port, `127.0.0.1:${target}`);
  assert.equal(status, 200);
  socket.write("GET / HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n");
  let text = "";
  for await (const chunk of socket) text += chunk;
  assert.match(text, /hello/);

  for (const path of [`localhost:${target}`, "example.com:443", "169.254.169.254:80", "api.deepseek.com:22"]) assert.equal((await tunnel(port, path)).status, 403, path);
  assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 405);
  assert.equal(asked, 1);
  assert.equal(lines.length, 4);
  assert.match(lines[1], /refused "example\.com:443"/);
});

test("an address that does not answer is a 502, and a client that breaks off does not stop the proxy", async (t) => {
  const port = await listen(t, createEgress({ allowed: new Set(["127.0.0.1:1"]), log: () => {} }));
  assert.equal((await tunnel(port, "127.0.0.1:1")).status, 502);
  const rude = connect(port, "127.0.0.1");
  await once(rude, "connect");
  rude.write("CONNECT 127.0.0.1:1 HTTP/1.1\r\nhost: x\r\n\r\n");
  rude.resetAndDestroy();
  assert.equal((await tunnel(port, "elsewhere:443")).status, 403);
});

// A provider at the end of a tunnel: it says its name to whoever connects.
const saying = (name) => createServer((req, res) => res.end(name));
async function heardThrough(port, path) {
  const { status, socket } = await tunnel(port, path);
  if (status !== 200) return status;
  socket.write("GET / HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n");
  let text = "";
  for await (const chunk of socket) text += chunk;
  return text.split("\r\n\r\n")[1];
}

test("a provider with a way of its own is reached through it, the others directly", async (t) => {
  const direct = await listen(t, saying("direct")), far = await listen(t, saying("far"));
  const ways = new Map([[`localhost:${direct}`, { host: "127.0.0.1", port: far }]]);
  const port = await listen(t, createEgress({ allowed: new Set([`127.0.0.1:${direct}`, `localhost:${direct}`]), ways, log: () => {} }));
  assert.equal(await heardThrough(port, `127.0.0.1:${direct}`), "direct");
  assert.equal(await heardThrough(port, `localhost:${direct}`), "far");
  assert.equal(await heardThrough(port, `127.0.0.1:${far}`), 403, "the way itself is not an address one may ask for");
});

test("when the way is down the answer is an error, and nobody goes around it", async (t) => {
  let asked = 0;
  const direct = await listen(t, createServer((req, res) => { asked += 1; res.end("direct"); }));
  // What ssh does while it runs but the far end cannot get to the provider: it takes the connection and closes it.
  const empty = createTcpServer((socket) => socket.end()).listen(0, "127.0.0.1");
  await once(empty, "listening");
  t.after(() => empty.close());
  const lines = [];
  const at = (port) => createEgress({ allowed: new Set([`127.0.0.1:${direct}`]), ways: new Map([[`127.0.0.1:${direct}`, { host: "127.0.0.1", port }]]), log: (...words) => lines.push(words.join(" ")) });
  const down = await listen(t, at(1)), hollow = await listen(t, at(empty.address().port));
  assert.equal(await heardThrough(down, `127.0.0.1:${direct}`), 502);
  assert.equal(await heardThrough(hollow, `127.0.0.1:${direct}`), undefined);
  assert.equal(asked, 0);
  assert.match(lines[0], /no connection \(ECONNREFUSED\) through 127\.0\.0\.1:1 to "127/);
  assert.match(lines[1], new RegExp(`closed without a word through 127\\.0\\.0\\.1:${empty.address().port} to "127`));
});

test("the ways come from one setting, and a mistake in it stops the start", () => {
  assert.equal(waysFrom(undefined).size, 0);
  assert.equal(waysFrom("").size, 0);
  assert.deepEqual([...waysFrom("gemini=tunnel:3129")], [["generativelanguage.googleapis.com:443", { host: "tunnel", port: 3129 }]]);
  assert.deepEqual([...waysFrom("gemini=tunnel:3129,deepseek=10.0.0.2:1").keys()].sort(), [...ALLOWED].sort());
  for (const wrong of ["gemini", "gemini=tunnel", "gemini=tunnel:0", "gemini=tunnel:65536", "gemini=http://tunnel:1", "openai=tunnel:1", "toString=tunnel:1", "gemini=a:1,gemini=b:1"]) assert.throws(() => waysFrom(wrong), /EGRESS_WAYS/, wrong);
});
