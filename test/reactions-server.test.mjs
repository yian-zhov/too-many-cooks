// Reactions through the real server, the way browsers send and get them.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSite, until } from "./site.mjs";

const site = createSite(), { start, post } = site;

test("a reaction gets to the page it was thrown at, without a key, and leaves no trace", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "react-"));
  const server = await start(t, dir);
  const heard = {}, stop = new AbortController();
  const listen = async (page) => {
    heard[page] = "";
    const { body } = await fetch(`${site.base}/events?me=w-${page}&page=${page}`, { signal: stop.signal });
    for await (const chunk of body.pipeThrough(new TextDecoderStream())) heard[page] += chunk;
  };
  const streams = ["home", "shop"].map((page) => listen(page).catch((e) => { if (e.name !== "AbortError") throw e; }));
  await until(() => heard.home?.includes("data:") && heard.shop?.includes("data:"), "streams");
  const res = await post("ann", "/react", { page: "home", hits: [["tomato", 12.5, 50]] });
  assert.deepEqual([res.status, await res.json()], [200, { wait: 200 }]);
  await until(() => heard.home.includes("event: react"), "the reaction");
  assert.ok(heard.home.includes(`event: react\ndata: [["tomato",1,12.5,50]]\n\n`));
  assert.equal(heard.shop.includes("event: react"), false);
  for (const hits of [[["<script>", 1, 1]], [["tomato", 200, 1]], "tomato"]) assert.equal((await post("ann", "/react", { page: "home", hits })).status, 400);
  for (const file of ["reactions.css", "reactions.js", "reaction-set.js", "reaction-own.js", "reaction-swarm.js", "reaction-sky.js"]) assert.equal((await fetch(`${site.base}/${file}`)).status, 200, file);
  stop.abort();
  await Promise.all(streams);
  await server.stop();
  for (const file of await readdir(dir)) assert.equal((await readFile(join(dir, file), "utf8")).includes("tomato"), false, file);
  await rm(dir, { recursive: true });
});
