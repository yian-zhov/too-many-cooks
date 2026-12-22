// The keeper's page over HTTP: there with a key, not there without one, and nothing in it that was reported.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSite } from "./site.mjs";

const KEY = "keeper-MARKED-0123456789-0123456789";
const site = createSite();
const folder = new URL("../public/admin/", import.meta.url);
const paths = (await readdir(folder)).map((name) => (name === "index.html" ? "/admin" : `/admin/${name}`));
const get = async (path) => { const res = await fetch(new URL(path, site.base)); return { status: res.status, headers: res.headers, text: await res.text() }; };

async function open(t, env) {
  const dir = await mkdtemp(join(tmpdir(), "cooks-"));
  t.after(() => rm(dir, { recursive: true }));
  await site.start(t, dir, { DEMO: "1", ...env });
}

test("without a key there is no page, no script, no style and no door", { timeout: 20_000 }, async (t) => {
  await open(t, {});
  assert.ok(paths.length >= 5);
  for (const path of [...paths, "/admin/", "/admin/index.html", "/admin/list", "/admin/item?kind=job&id=a"]) {
    const { status, text } = await get(path);
    assert.deepEqual([status, text], [404, "{}"], path);
  }
  for (const path of ["login", "logout", "act"]) assert.equal((await fetch(`${site.base}/admin/${path}`, { method: "POST", headers: { origin: site.base }, body: "{}" })).status, 404, path);
});

test("with a key the page and all it loads are there, under the site's policy", { timeout: 20_000 }, async (t) => {
  await open(t, { ADMIN_KEY: KEY });
  const types = { js: "text/javascript", css: "text/css" };
  for (const path of paths) {
    const { status, headers, text } = await get(path);
    assert.equal(status, 200, path);
    assert.ok(headers.get("content-type").startsWith(types[path.split(".")[1]] ?? "text/html"), path);
    assert.match(headers.get("content-security-policy"), /default-src 'self'.*frame-src http:\/\/\*\.localhost:\d+; frame-ancestors 'none'/);
    assert.equal(text.includes(KEY), false);
    for (const [, from] of text.matchAll(/from "([^"]+)"/g)) assert.equal((await get(new URL(from, site.base + path).pathname)).status, 200, `${path} loads ${from}`);
  }
  const { text } = await get("/admin");
  assert.match(text, /<meta name="stage" content="http:\/\/s\{n\}\.localhost:\d+">/);
  for (const [, asked] of text.matchAll(/(?:src|href)="([^"]+)"/g)) assert.equal((await get(asked)).status, 200, asked);
  for (const path of ["/admin/", "/admin/index.html", "/admin/none.js"]) assert.equal((await get(path)).status, 404, path);
  assert.equal((await fetch(`${site.base}/admin`, { method: "POST", headers: { origin: site.base }, body: "{}" })).status, 404);
  assert.equal((await get("/admin/list")).status, 401);
});

test("the page is made of text and elements: no HTML from strings, no code in the page itself", async () => {
  const read = (name) => readFile(new URL(name, folder), "utf8");
  for (const name of await readdir(folder)) {
    const text = await read(name);
    assert.equal(/innerHTML|outerHTML|insertAdjacent|srcdoc|document\.write|\beval\b|new Function|localStorage|sessionStorage/.test(text), false, name);
    assert.equal(/[\u4e00-\u9fff]/.test(text), false, name);
  }
  const html = await read("index.html");
  assert.equal(/<script(?![^>]* src=)|\son\w+=|\sstyle=/.test(html), false);
  const ids = new Set([...html.matchAll(/ id="([\w-]+)"/g)].map(([, id]) => id));
  for (const [, id] of (await read("admin.js")).matchAll(/\$\("([\w-]+)"\)/g)) assert.ok(ids.has(id), `there is no #${id}`);
});

test("it can be used without seeing it, and has the site's colors", async () => {
  const html = await readFile(new URL("index.html", folder), "utf8"), css = await readFile(new URL("admin.css", folder), "utf8");
  assert.match(html, /<html lang="en">/);
  assert.deepEqual([html.match(/<main\b/g).length, html.match(/<h1\b/g).length], [1, 1]);
  for (const [, id] of html.matchAll(/<(?:input|select)[^>]* id="([\w-]+)"/g)) assert.ok(html.includes(`<label for="${id}"`), id);
  assert.match(html, /<input id="key" type="password"[^>]*autocomplete="current-password"/);
  assert.equal(/<input[^>]* name=/.test(html), false, "without a name the key can never end up in an address");
  const tokens = (text) => ["ink", "paper", "hot"].map((name) => new RegExp(`--${name}:(#\\w+)`).exec(text)[1]);
  assert.deepEqual(tokens(css), tokens(await readFile(new URL("../style.css", folder), "utf8")));
  assert.match(css, /:focus-visible\{outline:3px/);
  assert.equal(/animation|transition/.test(css), false);
});
