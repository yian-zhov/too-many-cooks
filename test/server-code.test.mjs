// The real server, sandbox and all: what the server code of pieces does, and that no browser ever sees it.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { delta, ending, fakeModel, plan, promptOf, stepOf } from "./fake-model.mjs";
import { createSite, until } from "./site.mjs";

const site = createSite(), { start, post, watch, browse } = site;
const KEY = "sk-MARKED-key-0123456789";
const [ANN, BOB] = ["private-id-of-ann", "private-id-of-bob"];

const served = (html, code) => `${html}<script type="server">/* HIDDEN */ ${code}</script><i>end</i>`;
const QUIZ = `const HIDDEN = 7; let here = 0;
on("join", () => shared.set("_here", ++here)); on("leave", () => shared.set("_here", --here));
handle("guess", (who, n) => ({ who, hit: n === HIDDEN })); handle("fail", () => { throw new Error("HIDDEN"); });
every(100, () => shared.add("_ticks", 1));`;
// Fine for the two turns of a dry run, and then it hangs.
const TRAP = `let n = 0; every(100, () => { if (++n > 2) for (;;); });`;

const ANSWERS = {
  "quiz red": [served("<b>red</b>", QUIZ)],
  "quiz blue": [served("<b>blue</b>", QUIZ)],
  "quiz trap": [served("<b>trap</b>", TRAP)],
  "quiz plain": ["<b>plain</b>"],
  mended: [served("<b>bad</b>", "nope(HIDDEN)"), served("<b>good</b>", QUIZ)],
  hopeless: [served("<b>bad</b>", "nope()"), "<b>bad</b><script>let x = ;</script>"],
  refused: [served("<b>bad</b>", "nope()")],
};

test("server code runs, is mended, replaced, rolled back and restarted, and stays on the server", { timeout: 90_000 }, async (t) => {
  const asked = {}, plans = [];
  const { baseUrl } = await fakeModel(t, async (res, { authorization, body }) => {
    const prompt = promptOf(body), usage = { prompt_tokens: 1, total_tokens: 2 };
    if (stepOf(body) === "plan") {
      plans.push(body.messages[1].content);
      return res.end(plan({ target: prompt.split(" ")[0] }) + ending(usage));
    }
    (asked[prompt] ??= []).push({ authorization, messages: body.messages });
    const html = ANSWERS[prompt][asked[prompt].length - 1];
    if (html === undefined) return res.writeHead(401).end(`wrong key ${KEY}`);
    res.write(delta(`{"notes":{"keep":"HIDDEN"}}\n`));
    for (let i = 0; i < html.length; i += 30) { res.write(delta(html.slice(i, i + 30))); await sleep(80); } // Its browser brings a part every half second.
    res.end(ending(usage));
  });
  const dir = await mkdtemp(join(tmpdir(), "cooks-"));
  t.after(() => rm(dir, { recursive: true }));
  const first = await start(t, dir, { FAKE_MODEL: baseUrl });
  const [ann, bob, elsewhere] = [browse(t, ANN, { key: KEY, tried: { check: null, worse: [] } }), browse(t, BOB, { key: KEY, tried: { check: null, worse: [] } }), watch(t, "private-id-of-cat", "attic")];
  const tab = watch(t, ANN);
  const replies = [];
  const send = async (me, path, body) => { const text = await (await post(me, path, body)).text(); replies.push(text); return JSON.parse(text); };
  const ask = async (who, prompt) => assert.equal((await who.ask({ prompt })).status, 202);
  const call = (me, name, ...args) => send(me, "/call", { piece: "home/quiz", name, args: JSON.stringify(args) });
  const shows = (viewer, html) => () => viewer.pieces.some((p) => p.html.includes(html));
  const kept = (viewer, key) => viewer.rooms.get("home/quiz")?.get(key);

  // Live: it hears of people on its page, each once, and answers calls with their public id.
  await ask(ann, "quiz red");
  await until(shows(bob, "red"), "red");
  await until(() => kept(bob, "_here") === 2 && kept(bob, "_ticks") > 1, "two people, not three, and a timer");
  tab.close();
  const hit = await call(ANN, "guess", 7);
  assert.equal(hit.value.hit, true);
  assert.match(hit.value.who, /^[\w-]{22}$/);
  assert.notEqual((await call(BOB, "guess", 1)).value.who, hit.value.who);
  assert.equal(kept(bob, "_here"), 2, "one of two tabs closed");
  assert.deepEqual(await call(ANN, "fail"), { error: "failed" });
  assert.deepEqual(await call(ANN, "nope"), { error: "no such handler" });
  assert.deepEqual(await send(ANN, "/call", { piece: "home/quiz", name: "guess", args: "7" }), { error: "call" });
  const many = await Promise.all(Array.from({ length: 30 }, () => call(BOB, "guess", 1)));
  assert.ok(many.some((a) => a.error === "too fast"));
  assert.ok((await call(ANN, "guess", 7)).ok, "one person's flood is not another's");
  const { answers } = await send(ANN, "/shared", { ops: [["home/quiz", "set", "_ticks", "0"]] });
  assert.match(answers[0], /only server code/);

  // Another player's version takes its place at once.
  await ask(bob, "quiz blue");
  await until(shows(ann, "blue"), "blue");
  assert.ok(ann.previews.some((html) => html && "<b>blue</b><i>end</i>".startsWith(html)), "the preview shows the browser's part");
  assert.equal((await call(ANN, "guess", 7)).value.hit, true);

  // Code that hangs later is taken down, and the version before it runs again.
  await ask(bob, "quiz trap");
  await until(shows(ann, "trap"), "trap");
  await until(shows(ann, "blue"), "rollback");
  await until(() => first.out.includes("server code stopped home/quiz"), "the log");
  assert.equal((await call(ANN, "guess", 7)).value.hit, true);

  // One rewrite, with the same key, the error and the code that failed.
  for (const prompt of ["mended", "hopeless", "refused"]) await ask(ann, prompt);
  await until(() => shows(bob, "good")() && bob.failed.size === 2, "mended");
  assert.deepEqual(Object.fromEntries(bob.failed), { hopeless: "code", refused: "model-key" });
  assert.ok(bob.stages.get("mended").includes("redo"));
  assert.deepEqual(Object.values(asked).map((list) => list.length), [1, 1, 1, 2, 2, 2]);
  const [one, two] = asked.mended;
  assert.equal(two.authorization, one.authorization);
  assert.match(two.messages.at(-1).content, /nope/);
  assert.match(two.messages.at(-2).content, /<script type="server">.*nope\(HIDDEN\)/);
  assert.match(asked["quiz blue"][0].messages[1].content, /handle\("guess"/, "whoever changes a piece is shown its server code");
  assert.equal(/HIDDEN|guess/.test(one.messages[1].content), false, "the code of other pieces stays out");
  assert.equal(plans.length, 6);
  assert.equal(/HIDDEN|guess/.test(plans.join()), false, "the first call is shown no code");

  const rows = await (await fetch(`${site.base}/history`)).json();
  const pages = await Promise.all([...rows, { rev: 0 }].map(async ({ rev }) => (await fetch(`${site.base}/at?rev=${rev}`)).text()));
  const rest = await Promise.all(["/", "/words", "/stage"].map(async (path) => (await fetch(site.base + path)).text()));

  // A restart starts what was live. A version without server code ends it.
  for (const v of [ann, bob, elsewhere]) v.close();
  await first.stop();
  const second = await start(t, dir, { FAKE_MODEL: baseUrl });
  const late = browse(t, BOB, { key: KEY, tried: { check: null, worse: [] } });
  assert.equal((await call(ANN, "guess", 7)).value.hit, true);
  await ask(late, "quiz plain");
  await until(shows(late, "plain"), "plain");
  assert.deepEqual(await call(ANN, "guess", 7), { error: "no such piece" });

  // Its author brings the first version back, and its server code runs again.
  assert.equal((await send(ANN, "/restore", { rev: 1 })).error, undefined);
  await until(shows(late, "red"), "the first version");
  assert.equal((await call(ANN, "guess", 7)).value.hit, true);
  late.close();
  await second.stop();

  const log = await readFile(join(dir, "events.jsonl"), "utf8");
  assert.ok(log.includes("HIDDEN") && !log.includes("MARKED"));
  const seen = { broadcasts: [ann, bob, tab, elsewhere, late].map((v) => v.raw).join(), rows: JSON.stringify(rows), pages: pages.join(), rest: rest.join(), replies: replies.join() };
  for (const [place, text] of Object.entries(seen)) {
    assert.ok(text.length > 10, place);
    for (const secret of ["HIDDEN", "MARKED", "private-id", `type=\\"server`]) assert.equal(text.includes(secret), false, `${secret} in ${place}`);
  }
  assert.equal(/MARKED|private-id/.test(first.out + second.out), false);
});
