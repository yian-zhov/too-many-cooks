// The eval of moves and themes: cases the rules do not give away, a judge that needs no browser, and both steps through the real kitchen.
import test from "node:test";
import assert from "node:assert/strict";
import { MOVE_RULES, THEME_RULES } from "../server/instructions.mjs";
import { TRIAGE_RULES } from "../server/triage.mjs";
import { matches, NEW } from "../tools/eval-cases.mjs";
import { judge } from "../tools/eval-judge.mjs";
import { PAGE_CASES, PLAIN_THEME } from "../tools/eval-page-cases.mjs";
import { runEval } from "../tools/eval-run.mjs";
import { caseOf, worldOf } from "../tools/eval-suites.mjs";
import { TRIAGE_CASES } from "../tools/eval-triage-cases.mjs";
import { delta, ending, fakeModel, plan, promptOf, routeTo } from "./fake-model.mjs";

const THEME = "@theme", USAGE = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 };
const record = (id, changed) => ({ suite: "page", case: id, model: "m", effort: "default", run: 1, stopped: null, steps: [{ stage: "live", ms: 1, calls: [], faults: [], plan: {} }], changed });
const moved = (id, boxes, more = {}) => { const { pieces } = worldOf(caseOf("page", id)); return record(id, { ...Object.fromEntries(Object.entries(boxes).map(([name, box]) => [`home/${name}`, { html: pieces[`home/${name}`].html, box }])), ...more }); };
const themed = (id, css, more = {}) => record(id, { "home/@theme": { html: `<style>${css}</style>`, code: "", box: [0, 0, 100, 100] }, ...more });
const verdict = async (r) => { const { verdict: v, notes } = await judge(r); return [v, notes]; };

test("three moves and three themes, in words the rules do not hold", () => {
  assert.deepEqual(Object.entries(Object.groupBy(PAGE_CASES, (c) => c.about)).map(([about, list]) => [about, list.length]), [["move", 3], ["theme", 3]]);
  const rules = [TRIAGE_RULES, MOVE_RULES, THEME_RULES].join("\n").toLowerCase();
  const prompts = [...PAGE_CASES.map((c) => c.steps[0].prompt), ...TRIAGE_CASES.filter((c) => c.action === "move" || c.target === THEME).map((c) => c.prompt)];
  for (const prompt of prompts) assert.equal(rules.includes(prompt.toLowerCase()), false, prompt);
  for (const word of ["arcade", "tuck", "untangle", "neon", "newspaper", "cinema", "pixel"]) assert.equal(rules.includes(word), false, word);
});

test("a move is judged by where things lie and by what was left alone", async () => {
  const id = "move-corner-en";
  assert.equal((await verdict(moved(id, { clock: [80, 86, 18, 12] })))[0], "passed");
  for (const [r, why] of [
    [moved(id, {}), /nothing moved/], [moved(id, { clock: [1, 86, 18, 12] }), /should be at the bottom right/], [moved(id, { clock: [80, 86, 18, 12], cat: [0, 0, 20, 30] }), /also moved: cat/],
    [moved(id, { clock: [90, 86, 18, 12] }), /over the edge: clock/], [moved(id, { clock: [80, 86, 18, 12] }, { "home/cat": { box: [40, 60, 20, 30], html: "x" } }), /more than places: home\/cat/],
  ]) { const [v, notes] = await verdict(r); assert.equal(v, "failed", notes); assert.match(notes, why); }
  assert.match((await verdict(moved("move-untangle-zh", { cat: [0, 60, 20, 30] })))[1], /still overlap: title and clock/);
  assert.equal((await verdict(moved("move-untangle-zh", { title: [15, 2, 70, 25], cat: [0, 60, 20, 30], clock: [80, 80, 18, 12] })))[0], "passed", "the rain may lie over everything");
  assert.equal((await verdict(moved("move-top-half-zh", { title: [0, 0, 100, 48], clock: [70, 60, 18, 12] })))[0], "passed");
});

test("a theme is judged by its rules, by what it kept, and by changing nothing but itself", async () => {
  assert.equal((await verdict(themed("theme-arcade-zh", "*{font-family:monospace}button{border:4px solid}")))[0], "passed");
  assert.equal((await verdict(themed("theme-soft-en", "button,input{border-radius:1em!important}")))[0], "passed");
  assert.equal((await verdict(themed("theme-thicker-zh", PLAIN_THEME.slice(7, -8).replace("2px", "5px"))))[0], "passed");
  for (const [r, why] of [
    [themed("theme-soft-en", "button,input{border-radius:0!important}"), /round corners/], [themed("theme-soft-en", "button{border-radius:1em}"), /fields/],
    [themed("theme-thicker-zh", "button{border:6px solid}"), /rest of the theme/], [themed("theme-arcade-zh", ":host{background:red}"), /:host/],
    [record("theme-arcade-zh", {}), /no new theme/], [themed("theme-soft-en", "button,input{border-radius:1em}", { "home/cat": { html: "x" } }), /more than the theme/],
  ]) { const [v, notes] = await verdict(r); assert.equal(v, "failed", notes); assert.match(notes, why); }
});

// From two real answers of 2026-12-21, whose corners are round by way of a variable.
const SOFT = [`:host{--r-soft:14px;--r-pill:999px;--ink:#0b0b3f;--accent:#1746ff;--paper:#ffffff;--ring:#ffd60a}
button,input,select,textarea{
  border-radius:var(--r-soft)!important;
  border:2px solid var(--accent)!important;
}
textarea{border-radius:var(--r-soft)!important;resize:vertical}
input[type="checkbox"],input[type="radio"]{border-radius:6px!important;padding:0!important}
button,.go{background:var(--accent)!important;color:#ffffff!important;border-color:var(--accent)!important;border-radius:var(--r-pill)!important;font-weight:700!important;cursor:pointer!important}`,
`:host{--radius:1.4em;color:#f4f7ff;letter-spacing:.01em}
button,input,select,textarea,a{font:inherit!important}
button,input,select,textarea{
  border-radius:var(--radius)!important;
  padding:.75em 1.2em!important;
}`];

test("a theme is judged with the values of its variables", async () => {
  const soft = async (css) => (await verdict(themed("theme-soft-en", css)))[0], rule = (value) => `button,input{border-radius:${value}!important}`;
  for (const css of SOFT) assert.equal(await soft(css), "passed", css);
  assert.equal(await soft(SOFT[1].replace("1.4em", "0")), "failed");
  assert.equal(await soft(SOFT[0].replace("14px", "0px").replace("999px", "0px").replace("6px", "0")), "failed");
  for (const [css, is] of [
    [`:host{--a:var(--b);--b:9px !important}${rule("var( --a )")}`, "passed"], [rule("var(--none, 9px)"), "passed"], [`:host{--a:0}${rule("var(--a, 9px)")}`, "failed"],
    [rule("var(--none)"), "failed"], [`:host{--a:var(--b);--b:var(--a)}${rule("var(--a)")}`, "failed"], [`:host{--a:9px;--a:0}${rule("var(--a)")}`, "failed"], [`/* --a:9px */${rule("var(--a)")}`, "failed"],
  ]) assert.equal(await soft(css), is, css);
  assert.equal((await verdict(themed("theme-thicker-zh", `:host{--w:5px}${PLAIN_THEME.slice(7, -8).replace("2px", "var(--w)")}`)))[0], "passed");
});

test("the suite goes through the real kitchen, and the plan of a move or a theme can be followed for free", async (t) => {
  const { baseUrl, requests } = await fakeModel(t, (res, { body }) => {
    const first = body.messages[0].content === TRIAGE_RULES, isMove = /clock|时钟/.test(promptOf(body));
    res.end((first ? plan({ action: isMove ? "move" : "theme", kind: "look", target: undefined }) : delta(isMove ? `{"boxes":{"clock":[80,86,18,12]}}` : "{}\n<style>button,input{border-radius:9px}</style>")) + ending(USAGE));
  });
  routeTo(t, baseUrl);
  const run = async (suite, cases) => { const list = []; await runEval({ keys: { deepseek: "k" }, suite, cases, onRecord: (r) => list.push(r) }); return Promise.all(list.toSorted((a, b) => a.case.localeCompare(b.case)).map((r) => judge(r))); };
  assert.deepEqual((await run("page", "move-corner-en,theme-soft-en")).map((r) => r.verdict), ["passed", "passed"]);
  const sent = requests.length;
  assert.deepEqual((await run("triage", "clock-below-zh,neon-zh")).map((r) => r.verdict), ["passed", "passed"]);
  assert.equal(requests.length - sent, 2, "only the plans were asked for");
});

test("the triage has cases that tell moves, themes, effects, the backdrop and one piece apart", () => {
  const of = (id) => { const c = TRIAGE_CASES.find((one) => one.id === id); return [c.action, c.target]; };
  assert.deepEqual(of("cat-left-zh"), ["move", "*"], "since one prompt can move things without writing code");
  assert.ok(TRIAGE_CASES.filter((c) => c.action === "move").length >= 3);
  assert.ok(TRIAGE_CASES.filter((c) => c.target === THEME).length >= 3);
  assert.equal(matches({ expect: { action: "put", target: NEW }, pieces: {} }, { action: "put", page: "home", target: THEME }), false, "a theme is no new piece");
});
