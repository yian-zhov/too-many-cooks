// The way out of the server's container: only to the model providers.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { once } from "node:events";
import { ALLOWED, createEgress } from "../server/egress.mjs";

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
