// What a page is made of, asked for the way a browser does. After an upgrade a whole crowd loads the page at the same moment, so nobody
// may ask again for what they have.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSite } from "./site.mjs";

const FOREVER = "public, max-age=31536000, immutable";
const onDisk = (name) => readFile(new URL(`../public/${name}`, import.meta.url), "utf8");

async function open(t) {
  const site = createSite(), dir = await mkdtemp(join(tmpdir(), "cooks-"));
  t.after(() => rm(dir, { recursive: true }));
  await site.start(t, dir, { DEMO: "1" });
  return (path, headers = {}) => fetch(site.base + path, { headers });
}

// The addresses a browser asks for: the style sheets and the script the page names, and all that is imported from there.
async function follow(get, page) {
  const html = await page.text(), map = JSON.parse(/<script type="importmap">(.*?)<\/script>/.exec(html)?.[1] ?? `{"imports":{}}`).imports;
  const found = new Map(), next = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"|<script type="module" src="([^"]+)"/g)].map((m) => m[1] ?? m[2]);
  for (const address of next) { // Grows while it is read.
    if (found.has(address)) continue;
    const res = await get(address), text = await res.text();
    found.set(address, { res, text });
    for (const [, name] of text.matchAll(/^(?:import|export)[^;]*? from "\.\/([^"]+)";$/gm)) next.push(map[`/${name}`] ?? `/${name}`);
  }
  return { found, html };
}

test("a browser keeps every file of the page for good, and each comes compressed", async (t) => {
  const get = await open(t), { found } = await follow(get, await get("/p/shop"));
  assert.ok(found.size > 45, String(found.size));
  for (const [address, { res, text }] of found) {
    assert.equal(res.status, 200, address);
    assert.deepEqual(["cache-control", "content-encoding", "vary"].map((h) => res.headers.get(h)), [FOREVER, "gzip", "accept-encoding"], address);
    assert.equal(text, await onDisk(new URL(address, "http://x").pathname.slice(1)), address);
  }
});

test("the page may run the list of addresses, and no other script that is written into it", async (t) => {
  const get = await open(t), page = await get("/"), policy = page.headers.get("content-security-policy"), html = await page.text();
  const list = /<script type="importmap">(.*?)<\/script>/.exec(html)?.[1] ?? assert.fail("no list");
  assert.ok(policy.includes(`; script-src 'self' 'sha256-${createHash("sha256").update(list).digest("base64")}';`), policy);
  assert.ok(html.indexOf("importmap") < html.indexOf(`type="module"`), "a browser has to know the list first");
});

test("an address without its hash, or with an old one, is asked about each time, and what is the same is not sent again", async (t) => {
  const get = await open(t);
  for (const path of ["/site.js", "/site.js?v=0123456789abcdef", "/style.css", "/stage", "/trial"]) {
    const first = await get(path), etag = first.headers.get("etag");
    assert.deepEqual([first.status, first.headers.get("cache-control"), first.headers.get("content-encoding")], [200, "no-cache", "gzip"], path);
    assert.ok(etag, path);
    const again = await get(path, { "if-none-match": etag });
    assert.deepEqual([again.status, await again.text(), again.headers.get("cache-control"), again.headers.get("etag")], [304, "", "no-cache", etag], path);
    assert.equal((await get(path, { "if-none-match": `W/"other"` })).status, 200, path);
    const plain = await get(path, { "accept-encoding": "identity" });
    assert.deepEqual([plain.headers.get("content-encoding"), await plain.text()], [null, await first.text()], path);
  }
});

test("the address of a file changes with what is in it, and no other address does", async (t) => {
  const { createFiles } = await import("../server/files.mjs");
  const dir = await mkdtemp(join(tmpdir(), "cooks-"));
  t.after(() => rm(dir, { recursive: true }));
  await writeFile(join(dir, "a.js"), "one"); await writeFile(join(dir, "b.css"), "two");
  const first = createFiles(dir, ["a.js", "b.css"]);
  await writeFile(join(dir, "a.js"), "three");
  assert.equal(String(first.get("a.js").text), "one", "read once, so that it stays what its address and the version of the site say");
  const second = createFiles(dir, ["a.js", "b.css"]);
  assert.notEqual(second.addressOf("a.js"), first.addressOf("a.js"));
  assert.equal(second.addressOf("b.css"), first.addressOf("b.css"));
  assert.match(first.addressOf("a.js"), /^\/a\.js\?v=[0-9a-f]{16}$/);
});
