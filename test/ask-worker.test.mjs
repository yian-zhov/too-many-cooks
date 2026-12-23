// The worker that is handed the key, with the real library and a stand-in for the browser around it.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const KEY = "sk-" + "made-up-0123456789";
const said = [], sockets = [], loads = [];
let answer; // What the server says to a request for the library.
class Socket {
  constructor(url) { Object.assign(this, { url, readyState: 0, sent: [] }); sockets.push(this); }
  send(bytes) { this.sent.push(bytes); }
  close() { this.readyState = 3; }
}
Object.assign(globalThis, {
  onmessage: null, location: new URL("https://cooks.test/ask-worker.js"), postMessage: (m) => said.push(m), WebSocket: Socket,
  fetch: async (url) => { loads.push(String(url)); return answer(); },
});
const library = await readFile(new URL("../public/lib/sealed-tls-1.0.0/tls_bg.wasm", import.meta.url));
const whole = () => new Response(library, { headers: { "content-type": "application/wasm" } });
answer = () => { throw new TypeError("no network"); };
await import("../public/ask-worker.js");

const ask = (id) => globalThis.onmessage({ data: { id, ask: { provider: "deepseek", body: { model: "m" }, apiKey: KEY, ticket: `t${id}` } } });

test("a library that did not load once is loaded for the next request", async () => {
  await ask(1);
  assert.deepEqual(said, [{ id: 1, failed: { kind: "other", status: undefined, finish: undefined, opened: undefined } }]);
  assert.equal(sockets.length, 0);

  answer = whole;
  const second = ask(2), third = ask(3);
  while (sockets.length < 2 && said.length < 2) await new Promise((r) => { setTimeout(r, 5); });
  assert.deepEqual(sockets.map(({ url }) => url), ["wss://cooks.test/wire/deepseek?ticket=t2", "wss://cooks.test/wire/deepseek?ticket=t3"]);
  assert.ok(loads.every((url) => url.endsWith("/lib/sealed-tls-1.0.0/tls_bg.wasm")));

  const before = loads.length;
  sockets[0].onclose({ code: 1006, reason: "" });
  await second;
  assert.deepEqual(said.at(-1), { id: 2, failed: { kind: "lost", status: undefined, finish: undefined, opened: false } });
  globalThis.onmessage({ data: { id: 3, stop: true } });
  await third;
  assert.equal(sockets[1].readyState, 3, "a request that is stopped closes its tunnel");
  const fourth = ask(4);
  while (sockets.length < 3) await new Promise((r) => { setTimeout(r, 5); });
  sockets[2].onclose({ code: 1006, reason: "" });
  await fourth;
  assert.equal(loads.length, before, "once it is there it is not loaded again");
  assert.equal(JSON.stringify(said).includes(KEY), false);
});
