// The real server: the pack is written at most once in two seconds, but never without what has just come.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSite } from "./site.mjs";

const { start, post } = createSite();

test("a sticker is in the pack as soon as its maker is told so", { timeout: 20_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "cooks-"));
  t.after(() => rm(dir, { recursive: true }));
  const run = await start(t, dir, { DEMO: "1", DEMO_PACE: "0" }), base = run.out.match(/http:\/\/localhost:\d+/)[0];
  const names = async () => (await (await fetch(`${base}/stickers`)).json()).stickers.map(({ name }) => name);
  assert.deepEqual(await names(), []);
  for (const [who, want] of [["ann", ["a cat"]], ["bob", ["a hat", "a cat"]]]) {
    const lines = (await (await post(who, "/sticker", { prompt: want[0] })).text()).trim().split("\n").map((line) => JSON.parse(line));
    assert.equal(lines.at(-1).stage, "live");
    assert.deepEqual(await names(), want);
  }
  await run.stop();
});
