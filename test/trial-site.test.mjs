// A trial through the real server: only the author gets the draft, and neither the key, the check nor what was seen leaks.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { delta, ending, fakeModel, plan, stepOf } from "./fake-model.mjs";
import { createSite, until } from "./site.mjs";

const KEY = "sk-MARKED-key-0123456789", ANN = "private-id-of-ann", EVE = "private-id-of-eve";

test("a change is tried by its author, sent back with what was seen, and nothing of that reaches anyone else", { timeout: 40_000 }, async (t) => {
  const bodies = [], keys = new Set();
  const { baseUrl } = await fakeModel(t, (res, { authorization, body }) => {
    bodies.push(body); keys.add(authorization);
    res.end((stepOf(body) === "plan" ? plan({ target: "game", kind: "bug" }) : delta(`{}\n<b>${stepOf(body)}</b><script type="check">return { ok: false, saw: "MYCHECK" };</script>`)) + ending({ prompt_tokens: 1, total_tokens: 2 }));
  });
  const site = createSite(), dir = await mkdtemp(join(tmpdir(), "cooks-"));
  t.after(() => rm(dir, { recursive: true }));
  const run = await site.start(t, dir, { FAKE_MODEL: baseUrl });
  const ann = site.watch(t, ANN), eve = site.watch(t, EVE);
  await until(() => ann.raw && eve.raw, "both are here");
  const { id } = await (await site.post(ANN, "/prompt", { prompt: "mend it", provider: "deepseek", model: "deepseek-flash", apiKey: KEY })).json();
  const draftOf = (me) => fetch(`${site.base}/draft?me=${me}&id=${id}`);
  const answer = (me, saw) => site.post(me, "/tried", { id, result: { check: { ok: false, saw }, worse: [] } });
  for (const [n, html] of [[1, "<b>write</b>"], [2, "<b>mend</b>"]]) {
    await until(() => ann.raw.includes(`"draft":"${id}#${n}.1"`), `draft ${n}`);
    const draft = await (await draftOf(ANN)).json();
    assert.deepEqual([draft.html, /MYCHECK/.test(draft.check), draft.was], [html, true, null]);
    assert.deepEqual([(await draftOf(EVE)).status, (await answer(EVE, "x")).status], [410, 410]);
    assert.equal((await answer(ANN, `SEEN-${n}`)).status, 200);
  }
  await until(() => eve.pieces.length, "it is live all the same");
  assert.equal(eve.pieces[0].html, "<b>mend</b>");
  await until(() => /"tried":\{"result":"failed","saw":"SEEN-2"\}/.test(ann.raw), "the author is told");
  assert.match(bodies.at(-1).messages.at(-1).content, /SEEN-1/);
  assert.deepEqual([...keys], [`Bearer ${KEY}`]);
  assert.equal(bodies.some((b) => JSON.stringify(b).includes("sk-MARKED")), false, "the key travels in the header alone");

  const publicly = [eve.raw, await (await fetch(`${site.base}/history`)).text(), await (await fetch(`${site.base}/at?rev=1`)).text()].join();
  assert.equal(/MYCHECK|SEEN-|"tried"|"draft"|MARKED|private-id/.test(publicly), false);
  const files = await Promise.all((await readdir(dir)).map((name) => readFile(join(dir, name), "utf8")));
  assert.equal(/MYCHECK|MARKED|private-id/.test([run.out, ...files].join()), false);
  assert.equal(/MARKED/.test(ann.raw), false);

  const page = await fetch(`${site.base}/trial`), text = await page.text();
  assert.match(page.headers.get("content-security-policy"), /sandbox allow-scripts; default-src 'none'/);
  for (const one of [ann, eve]) one.close(); // Before the server stops.
  assert.ok(text.includes("export function createClock") && text.includes("export const FIT") && !text.includes("__PARTS__"));
});
