// The second step of the eval has to tell good from bad. Last, both steps run as commands, one feeding the other.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { judge, judgeAll, percentile, playApart } from "../tools/eval-judge.mjs";
import { KEPT_SHIP, PLAIN_SHIP } from "../tools/eval-keep-cases.mjs";
import { FREE, MARIO, STUCK } from "../tools/eval-scenes.mjs";
import { delta, ending, fakeModel, plan, promptOf, stepOf } from "./fake-model.mjs";

const box = MARIO[2].box, V3 = MARIO[2].html;
const call = { step: "write", think: true, ms: 1000, inputTokens: 10, cachedTokens: 0, outputTokens: 5, usd: 0.001 };
const step = (more) => ({ stage: "live", ms: 1000, plan: { action: "put", page: "home", target: "mario", think: true }, calls: [call], faults: [], ...more });
const edited = (id, html, more) => ({ suite: "edit", case: id, model: "m", effort: "default", run: 1, stopped: null, steps: [step()], changed: { "home/mario": { box, html } }, ...more });
const verdict = async (record) => { const { verdict: v, notes } = await judge(record, (html) => playApart(html, 15_000)); return [v, notes]; };

test("a changed script is good only if what the visitor had goes on in it", async () => {
  const of = (id, html) => verdict(edited(id, html, { steps: [step({ plan: { action: "put", page: "home", target: "ship", think: false } })], changed: { "home/ship": { box: [20, 20, 60, 50], html } } }));
  const fast = KEPT_SHIP.replace("speed: 2", "speed: 4");
  assert.deepEqual(await of("keep-faster", fast), ["passed", "changed: changed; carried: game went on; faster: speed 2 -> 4"]);
  for (const [html, why] of [
    [KEPT_SHIP.replace("+= game.speed", "+= game.speed * 2"), /faster: speed 2 -> 2/],
    [fast.replace("frame();\n</script>", "Object.assign(game, { x: 40, score: 0, stars: game.stars.map((_, i) => ({ x: 40 + i * 70, y: i * 30 })) }); frame();\n</script>"), /put back to its first values/],
    [fast.replace('keep("game"', 'keep("ship"'), /game is not kept any more/],
    [fast.replace("score: 0", "score: 0, el: root"), /does not take over: .*keep\("game"\)\.el\S* is /],
  ]) { const [v, notes] = await of("keep-faster", html); assert.equal(v, "failed", notes); assert.match(notes, why); }
  assert.match((await of("keep-adopt", PLAIN_SHIP.replace("gold", "red")))[1], /keeps nothing/);
  assert.equal((await of("keep-adopt", KEPT_SHIP))[0], "passed");
});

test("a game is good only if its mushrooms walk and its player still gets on and jumps", async () => {
  const good = V3.replace(STUCK, () => FREE);
  assert.equal((await verdict(edited("mushrooms", good)))[0], "passed");
  const cases = [
    [V3, /0 of 299 mushrooms walk/],
    [MARIO[3].html, /0 of 9 mushrooms walk/],
    [good.replace("e.code] = true", "e.code] = false"), /gets 0 of .*jumps 0/],
    [good.replace("p.vy = -4.3", "p.vy = 0"), /jumps 0 px/],
    [good.replace("reset(true);", "nope();"), /does not run: .*nope/],
    [good.replace("reset(true);", "for (;;);"), /hangs/],
    [good.replace("function reset", "const cut = 1; function reset").replaceAll(/^"([.gbp?]{96})",?$/gm, (_, row) => `"${row.slice(0, 40)}",`), /1456 -> 560 px long/],
  ];
  for (const [html, why] of cases) {
    const [v, notes] = await verdict(edited("mushrooms", html));
    assert.equal(v, "failed", notes);
    assert.match(notes, why);
  }
});

// The edits of a real answer to "why is my player always thrown back?", 2026-12-21, as far as they change the game.
const REPAIR = [
  ['"..g........g......', '"...........g......'],
  ["startX = 24, startY = 100;\nfunction", "startX = 8, startY = 144, grace = 0;\nfunction"],
  ["if (c === 'g' && y > 0) enemies.push({x: x*TS, y: y*TS+2, vx", "if (c === 'g' && y > 0 && y < rows - 3 && x > 8) enemies.push({x: x*TS, y: y*TS+2, x0: x*TS, vx"],
  ["startX = 24; startY = 100; }", "startX = 8; startY = 144; }"],
  ["  done = false; win = false;\n}", "  grace = 60; done = false; win = false;\n}"],
  ["camX = Math.max(0, startX - 110);", "player.onGround = false; camX = Math.max(0, startX - 110); grace = 90;"],
  ["  p.t++;", "  p.t++; if (grace > 0) grace--;"],
  ["for (const [dx, dy] of [[p.x, p.y], [p.x + p.w, p.y], [p.x, p.y + p.h], [p.x + p.w, p.y + p.h]]) {", "for (const dx of [p.x + 1, p.x + p.w - 1]) {"],
  ["p.x = Math.floor(dx/TS)*TS + (p.vx > 0 ? -p.w : TS); p.vx = 0; break;", "const tx = Math.floor(dx / TS) * TS; p.x = p.x + p.w / 2 < tx + TS / 2 ? tx - p.w : tx + TS; p.vx = 0; break;"],
  ["p.x > checkpoints[i] && p.onGround)", "p.x > checkpoints[i] && p.onGround && hit(p.x, p.y + p.h) && hit(p.x + p.w - 1, p.y + p.h))"],
  ["if (e.x < 0 || hit(", "if (e.x < e.x0 - 32 || e.x > e.x0 + 32 || e.x < 0 || hit("],
  ["    if (p.x < e.x + 12", "    if (grace <= 0 && p.x < e.x + 12"],
];
const mend = (html, edits) => edits.reduce((text, [from, to]) => { assert.equal(text.split(from).length, 2, from); return text.replace(from, () => to); }, html);

test("being thrown back is counted with a player who looks where it is going, so a repair is told from none", async () => {
  const V2 = MARIO[1].html, repaired = mend(V2, REPAIR);
  const of = (html) => judge(edited("rewind", html), (h) => playApart(h)); // A minute of play for each of fifteen players takes a while on a busy machine.
  for (const html of [repaired, repaired.replace(/\bplayer\b/g, "me")]) { // Another real answer kept the player in an object of another name.
    const { verdict: v, notes } = await of(html);
    assert.equal(v, "passed", notes);
  }
  for (const html of [
    V2.replace("更长的关卡", "长关卡"),
    repaired.replace("  p.t++;", "  p.t++; if (p.t % 150 === 0) { die(); return; }"),
    mend(V2, REPAIR.slice(0, 1)), // The mushroom at the start is gone, all the others are as before.
  ]) {
    const { verdict: v, notes } = await of(html);
    assert.equal(v, "failed", notes);
    assert.match(notes, /steady: thrown back/);
  }
});

test("what cannot be told is neither passed nor failed, and touching other pieces is a failure", async () => {
  const good = V3.replace(STUCK, () => FREE);
  assert.equal((await verdict(edited("mushrooms", good.replaceAll("enemies", "crowd"))))[0], "unknown");
  assert.match((await verdict(edited("mushrooms", good, { changed: { "home/mario": { box, html: good }, "home/cat": null } })))[1], /also changed home\/cat/);
  const { verdict: v, notes } = await judge(edited("mushrooms", good), async (html) => (html === V3 ? { error: "it hangs" } : playApart(html)));
  assert.deepEqual([v, notes], ["unknown", "the version before could not be played: it hangs"]);
  assert.equal((await verdict(edited("mushrooms", "", { changed: {} })))[0], "failed");
  assert.equal((await verdict(edited("mushrooms", good, { stopped: "time" })))[0], "none");
  assert.equal((await verdict(edited("mushrooms", good, { steps: [step({ stage: "failed", why: "model-rate" })] })))[0], "none");
  assert.deepEqual(await verdict(edited("mushrooms", good, { steps: [step({ stage: "failed", why: "code", faults: ["Edit 1 was not applied"] })] })), ["failed", "failed, code: Edit 1 was not applied"]);
});

test("bigger means a larger box, font or scale", async () => {
  const title = (html, to = [15, 5, 70, 25]) => ({ ...edited("title-story", ""), changed: { "home/title": { box: to, html } } });
  const now = `<style>h1{margin:0;font:900 9vw/1 system-ui;color:red}</style><h1>x</h1>`;
  assert.equal((await verdict(title(now)))[0], "failed");
  assert.equal((await verdict(title(now.replace("9vw", "14vw"))))[0], "passed");
  assert.equal((await verdict(title(now, [5, 5, 90, 30])))[0], "passed");
  assert.equal((await verdict(title(now.replace("9vw/1", "90px/1"))))[0], "unknown");
});

test("the triage report keeps the two mistakes apart", async () => {
  const run = (id, fields) => ({ suite: "triage", case: id, model: "m", effort: "default", run: 1, stopped: null, changed: {}, steps: [step({ plan: { action: "put", page: "home", ...fields } })] });
  const text = await judgeAll([run("mushrooms-zh", { target: "mario", think: false }), run("snake-en", { target: "snake", think: true }), run("redder-zh", { target: "title", think: true }), run("cloud-zh", { target: "cat", think: false }),
    run("float-zh", { target: "effects", think: true })]); // Thinking or not is both fine there, so it counts for the target alone.
  assert.match(text, /should think, did not: 1\/2/);
  assert.match(text, /should not, did: +1\/2/);
  assert.match(text, /right target: +4\/5/);
});

test("percentiles are by nearest rank", () => {
  assert.deepEqual([percentile([5, 1, 4, 2, 3], 50), percentile([5, 1, 4, 2, 3], 90), percentile([], 50)], [3, 5, null]);
});

const command = (args, input, env) => new Promise((resolve) => {
  const child = spawn(process.execPath, args, { cwd: fileURLToPath(new URL("..", import.meta.url)), env: { ...process.env, ...env } });
  let out = "", err = "";
  child.stdout.on("data", (d) => { out += d; });
  child.stderr.on("data", (d) => { err += d; });
  child.on("close", (code) => resolve({ code, out, err }));
  child.stdin.write(input);
  if (!env) child.stdin.end(); // The first step reads one line and must not wait for the end of its input.
});

test("both commands together: one model repairs the mushrooms, the other only says so", async (t) => {
  const usage = { prompt_tokens: 9000, completion_tokens: 2000, total_tokens: 11_000, prompt_tokens_details: { cached_tokens: 3000 } };
  const edit = (to) => `{}\n<<<<<<< SEARCH\n${STUCK}\n=======\n${to}\n>>>>>>> REPLACE`;
  const { baseUrl } = await fakeModel(t, (res, { body }) => {
    const mushrooms = promptOf(body).includes("蘑菇怪");
    const answer = stepOf(body) === "plan" ? plan({ target: mushrooms ? "mario" : "cat", kind: mushrooms ? "bug" : "new" })
      : delta(mushrooms ? edit(body.model === "deepseek-flash" ? FREE : `${STUCK} // now they walk`) : "{}\n<b>zzz</b>");
    res.end(answer + ending(usage));
  });
  const env = { FAKE_MODEL: baseUrl }, keys = `${JSON.stringify({ gemini: "g-secret", deepseek: "d-secret" })}\n`;
  const ask = (...args) => command(["--import", "./test/route-models.mjs", "tools/eval-run.mjs", ...args], keys, env);
  const [edits, fresh] = await Promise.all([ask("--suite", "edit", "--cases", "mushrooms,full-mushrooms"), ask("--suite", "new", "--cases", "add-cat-zh")]);
  assert.deepEqual([edits.code, fresh.code], [0, 0], edits.err + fresh.err);
  assert.equal(/secret/.test(edits.out + edits.err + fresh.out + fresh.err), false);
  const { code, out, err } = await command(["tools/eval-judge.mjs"], edits.out + fresh.out);
  assert.equal(code, 0, err);
  for (const line of `${edits.err}${out}`.split("\n")) t.diagnostic(line);
  const [flash, lite] = ["edit, deepseek-flash", "edit, gemini-3.5-flash-lite"].map((name) => out.split("== ").find((part) => part.startsWith(name)));
  assert.match(flash, /passed: 2\/2 \(100%\)/);
  assert.match(lite, /passed: 0\/2 \(0%\)/);
  assert.match(lite, /0 of 299 mushrooms walk/);
  assert.match(out, /== new, deepseek-flash, effort default ==[^]*passed: 1\/1/);
});

test("a cut-off file is refused, not half judged", async () => {
  const { code, err } = await command(["tools/eval-judge.mjs"], `{"suite":"edit"`);
  assert.deepEqual([code, err.trim()], [1, "line 1 is not JSON; was the run cut off?"]);
});
