// The TLS library as it is shipped: that it is the one tls/ describes, whom it trusts, and what it refuses.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, X509Certificate } from "node:crypto";
import { readFile } from "node:fs/promises";
import init, { Tls } from "../public/lib/sealed-tls-1.0.0/tls.js";
import { originsFor } from "../server/origins.mjs";
import { PROVIDERS } from "../server/menu.mjs";
import { WAYS } from "../public/provider-ask.js";

const file = (path) => readFile(new URL(`../${path}`, import.meta.url));
const LIB = "public/lib/sealed-tls-1.0.0/";
await init({ module_or_path: await file(`${LIB}tls_bg.wasm`) });

test("the files are the ones that were built from these sources", async () => {
  const lines = (await file("tls/BUILT")).toString().split("\n").filter((line) => line && !line.startsWith("#"));
  assert.equal(lines.length, 10);
  for (const line of lines) {
    const [hash, path] = line.split("  ");
    assert.equal(createHash("sha256").update(await file(path)).digest("hex"), hash, `${path} changed: build it again, see tls/build.sh`);
  }
});

test("each provider has its own authorities, as Mozilla lists them", async () => {
  const known = {
    amazon: ["8ecde688", "1ba5b2aa", "18ce6cfe", "e35d2841"], google: ["d947432a", "8d25cd97", "34d8a73e", "349dfa40"],
  };
  for (const [name, starts] of Object.entries(known)) {
    const all = (await file(`tls/roots/${name}.pem`)).toString().match(/-----BEGIN[\s\S]*?-----END CERTIFICATE-----/g).map((pem) => new X509Certificate(pem));
    assert.deepEqual(all.map((c) => c.fingerprint256.replaceAll(":", "").toLowerCase().slice(0, 8)), starts);
    assert.ok(all.every((c) => c.ca && c.verify(c.publicKey)));
  }
});

test("it speaks only to the hosts on the menu, by name, and sends nothing before they have proved who they are", () => {
  for (const [id, { baseUrl, check }] of Object.entries(PROVIDERS)) {
    const tls = new Tls(id), hello = Buffer.from(tls.take());
    assert.equal(tls.host, new URL(baseUrl).host);
    assert.equal(`https://${tls.host}${WAYS[id].chat}`, `${baseUrl}/chat/completions`);
    assert.equal(`https://${tls.host}${WAYS[id].check}`, check.url);
    assert.ok(hello.includes(tls.host));
    assert.throws(() => tls.send(new Uint8Array(1)), /not proved/);
    assert.throws(() => tls.feed(Buffer.from("HTTP/1.1 200 OK\r\n\r\n")));
  }
  assert.throws(() => new Tls("elsewhere"), /no such provider/);
});

test("only the worker may run it, and the worker reaches only the library and the tunnels", () => {
  const { shellPolicy, workerPolicy } = originsFor({ SHELL_ORIGIN: "https://cooks.test", STAGE_ORIGIN: "https://s{n}.stage.test" }, 1);
  assert.doesNotMatch(shellPolicy, /wasm|wss?:/);
  assert.equal(workerPolicy, "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src https://cooks.test/lib/ wss://cooks.test/wire/");
});
