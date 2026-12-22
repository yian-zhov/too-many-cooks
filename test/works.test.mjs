import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHistory } from "../server/history.mjs";
import { wordsFor } from "../server/language.mjs";
import { sharedAt, tagsFor } from "../server/share.mjs";
import { createWorld } from "../server/world.mjs";
import { createSite, until } from "./site.mjs";

let n = 0;
const put = (author, target, html) => ({ action: "put", page: "home", target, box: [0, 0, 9, 9], html, author, prompt: `make ${html}`, jobId: `w${++n}` });
function setup() {
  const history = createHistory(), world = createWorld({ onEvent: history.add });
  return { history, world, works: (who) => history.works(who).map(({ page, name, live, versions }) => [`${page}/${name}`, live, versions.map((v) => v.rev)]) };
}

test("my work is every version I ever made, by place, each one once", () => {
  const { world, works, history } = setup();
  world.land(put("ann", "cat", "a")); world.land(put("ann", "cat", "b")); world.land(put("bob", "cat", "c")); world.land(put("ann", "hat", "h"));
  assert.deepEqual(works("ann"), [["home/hat", 4, [4]], ["home/cat", null, [2, 1]]]);
  world.restore("ann", 1);
  assert.deepEqual(works("ann")[1], ["home/cat", 1, [2, 1]], "putting it back makes no new version");
  world.restore("ann", 1, "shop");
  assert.deepEqual(works("ann")[0], ["shop/cat", 6, [6]]);
  assert.deepEqual(works("nobody"), []);
  assert.equal(JSON.stringify(history.works("ann")).includes("html"), false);
});

test("a version that hung browsers is still mine, and marked", () => {
  const { world, history } = setup(), bad = put("ann", "cat", "hangs");
  world.land(put("ann", "cat", "fine")); world.land(bad); world.quarantine(bad.jobId);
  const [{ live, versions }] = history.works("ann");
  assert.deepEqual([live, versions.map((v) => [v.rev, v.down])], [1, [[2, true], [1, undefined]]]);
});

test("a link to a change is known by its number, and nothing else is one", () => {
  const { world, history } = setup();
  world.land(put("ann", "cat", "x"));
  assert.deepEqual(sharedAt("/s/1", history.rows), { page: "home", rev: 1 });
  assert.deepEqual(sharedAt("/play", history.rows), { page: "home", play: true });
  assert.equal(sharedAt("/", history.rows), null);
  for (const path of ["/s/2", "/s/0", "/s/01", "/s/", "/s/x", "/s/1/2", "/s/constructor"]) assert.equal(sharedAt(path, history.rows), undefined, path);
});

test("the crowd's words cannot get out of the tags", () => {
  const { world, history } = setup();
  world.land({ ...put("ann", "cat", "x"), prompt: `"><script>alert(1)</script> $& __MENU__` });
  const tags = tagsFor({ page: "home", rev: 1 }, history.rows, wordsFor("ja"), "http://x/s/1");
  assert.equal(/<script|content="">/.test(tags), false);
  assert.ok(tags.includes("$&#38; __MENU__") || tags.includes("$& __MENU__"));
  assert.equal(tags.split("\n").every((line) => /^<meta property="og:[a-z_]+" content="[^"<>]*">$/.test(line)), true, tags);
});

test("the server hands out my work and pages with their tags", { timeout: 40_000 }, async (t) => {
  const site = createSite(), { start, post, watch } = site;
  const dir = await mkdtemp(join(tmpdir(), "cooks-"));
  t.after(() => rm(dir, { recursive: true }));
  const server = await start(t, dir, { DEMO: "1", DEMO_PACE: "0.01" });
  const ann = watch(t, "private-ann");
  await post("private-ann", "/prompt", { prompt: "background red __STAGE__ $&" });
  await until(() => ann.pieces.length === 1, "it is there");
  const mine = await fetch(`${site.base}/mine?me=private-ann`);
  assert.equal(mine.headers.get("cache-control"), "no-store");
  assert.deepEqual((await mine.json()).map((w) => [w.name, w.live, w.versions.length]), [["background", 1, 1]]);
  assert.deepEqual(await (await fetch(`${site.base}/mine?me=private-bob`)).json(), []);
  assert.equal((await fetch(`${site.base}/mine`)).status, 400);
  const page = async (path) => { const res = await fetch(site.base + path, { headers: { "accept-language": "de" } }); return [res.status, await res.text()]; };
  const [status, html] = await page("/s/1");
  assert.equal(status, 200);
  assert.ok(html.includes(`<meta property="og:title" content="background red __STAGE__ $&#38; · `), "the prompt as it was written");
  assert.ok(html.includes(`content="${site.base}/s/1"`) && html.includes(`{"page":"home","rev":1}`));
  assert.ok((await page("/play"))[1].includes(`{"page":"home","play":true}`));
  assert.ok((await page("/"))[1].includes(`<script id="share-of" type="application/json">null</script>`));
  assert.equal((await page("/s/2"))[0], 404);
  ann.close();
  await server.stop();
});
