// The real server: a key in any text of a visitor is turned away, and is then found nowhere others could read it. All keys are made up.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { delta, ending, fakeModel, plan, stepOf } from "./fake-model.mjs";
import { createSite, until } from "./site.mjs";

const MINE = "sk-ordinary-key-0123456789"; // The one her browser asks with.
// Made up, and never written as a whole, because GitHub refuses a push with anything that looks like a key.
const LOST = { deepseek: `sk-${"0f1e2d3c4b5a69788796a5b4c3d2e1f0"}`, old: `AIza${"Fake0-Key1_".repeat(3)}ab`, gemini: `AQ.${"Ab8Rq7Zt0Lm-Xw3_Vc9Kd2Hs5Pf1Gj4Ny6Be8Ua0Ti7Ro3Eq"}` };
const CHOICE = { provider: "deepseek", model: "deepseek-flash" };
const BOX = `<input><b>box</b><script type="server">handle("keep", (who, text) => { log("got " + text); shared.set("_kept", text); return text; });
handle("join", (who, parts) => { const text = parts.join(""); log("joined " + text); shared.set("_joined", text); return 1; });</script>`;

test("a key that a visitor puts anywhere else gets into no list, no file, no log and to nobody else", { timeout: 60_000 }, async (t) => {
  const { baseUrl, requests } = await fakeModel(t, (res, { body }) => res.end((stepOf(body) === "plan" ? plan({ target: "box" }) : delta(`{}\n${BOX}`)) + ending({ prompt_tokens: 1, total_tokens: 2 })));
  const dir = await mkdtemp(join(tmpdir(), "cooks-")), site = createSite();
  t.after(() => rm(dir, { recursive: true }));
  const run = await site.start(t, dir, { FAKE_MODEL: baseUrl }), bob = watchAll(t, site), ann = site.browse(t, "ann", { key: MINE });
  const send = async (path, body) => { const res = await site.post("ann", path, body); return [res.status, await res.json()]; };
  assert.equal((await ann.ask({ prompt: "a box", page: "home" })).status, 202);
  await until(() => bob.pieces.length === 1, "the box");
  const [{ jobId, run: version }] = bob.pieces, REFUSED = [400, { error: "secret" }], WHY = "looks like an API key";

  for (const [kind, key] of Object.entries(LOST)) {
    for (const text of [key, `my key is ${key}, thanks`, `line\n${key}`]) assert.deepEqual(await send("/prompt", { prompt: text, page: "home", ...CHOICE }), REFUSED, kind);
    assert.deepEqual(await send("/sticker", { prompt: key, ...CHOICE, apiKey: MINE }), REFUSED);
    assert.deepEqual(await send("/report", { kind: "piece", id: jobId, reason: "other", note: `he took ${key}` }), REFUSED);
    assert.deepEqual(await send("/broke", { run: version, error: `Error: ${key}` }), REFUSED);
    assert.deepEqual(await send("/call", { piece: "home/box", name: "keep", args: JSON.stringify([key]) }), REFUSED);
    assert.deepEqual(await send("/call", { piece: "home/box", name: "keep", args: JSON.stringify([{ a: [{ [key]: 1 }] }]) }), REFUSED);
    const ops = [["home/box", "set", "k", JSON.stringify(key)], ["home/box", "push", "list", JSON.stringify({ key })], ["home/box", "send", "", JSON.stringify([key])], ["home/box", "set", "fine", "1"]];
    assert.deepEqual(await send("/shared", { ops }), [200, { answers: [WHY, WHY, WHY, true] }], "the rest of the same request is done");
    // Cut in parts it gets as far as the server code, which can neither store it nor log it.
    assert.equal((await send("/call", { piece: "home/box", name: "join", args: JSON.stringify([key.match(/.{1,5}/gs)]) }))[0], 200);
  }
  const { status } = await fetch(`${site.base}/events?me=ann&page=${LOST.deepseek}`);
  assert.equal(status, 400, "everyone sees which pages people are on");
  assert.equal((await ann.ask({ prompt: "How to use an API key: sk-xxxxxxxxxxxxxxxxxxxxxxxx or sk-...", page: "home" })).status, 202, "a lesson about keys is fine");
  await until(() => bob.raw.includes("a lesson") || bob.jobs.length === 0, "the lesson");
  await until(() => /joined \[key\]/.test(run.out), "the log of the server code");

  const read = async (path) => (await fetch(site.base + path)).text();
  const pages = (await Promise.all(["/history", "/history?before=99", "/at?rev=1", "/", "/stickers", "/mine?me=ann"].map(read))).join();
  for (const one of [ann, bob]) one.close();
  await run.stop();
  const files = (await Promise.all((await readdir(dir)).map((name) => readFile(join(dir, name), "utf8")))).join();
  const places = { "to others": bob.raw, pages, files, "the log": run.out, "the model": JSON.stringify(requests.map((r) => r.body)) };
  for (const [place, text] of Object.entries(places)) {
    assert.ok(text.length > 10, place);
    for (const [kind, key] of Object.entries(LOST)) assert.equal(text.includes(key.slice(0, 14)), false, `${kind} in ${place}`);
  }
});

const watchAll = (t, site) => site.watch(t, "bob");
