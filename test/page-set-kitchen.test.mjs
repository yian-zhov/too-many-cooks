// Moves and the theme from the prompt to the page: what the plan may say, what the model is shown, what it may answer, and what lands.
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { MEND_BUDGET, sizeOf, TRIAGE_BUDGET, triageMessages, WRITE_BUDGET, writeMessages } from "../server/context.mjs";
import { hiderOf } from "../server/cover.mjs";
import { createDemo } from "../server/cook-demo.mjs";
import { createHistory } from "../server/history.mjs";
import { SYSTEM } from "../server/instructions.mjs";
import { createKitchen } from "../server/kitchen.mjs";
import { createLive } from "../server/live.mjs";
import { createReactions } from "../server/reactions.mjs";
import { createShared } from "../server/shared.mjs";
import { readTriage, TRIAGE_RULES } from "../server/triage.mjs";
import { createWorld, MAX_PIECES } from "../server/world.mjs";
import { PLAIN_THEME } from "../tools/eval-page-cases.mjs";
import { planText } from "./fake-model.mjs";

const A = [0, 0, 20, 20], B = [40, 40, 20, 20], C = [70, 10, 25, 25], FULL = [0, 0, 100, 100], THEME = "@theme";
const ENDS = ["live", "failed", "gone"];
const until = async (ok) => { for (let i = 0; i < 400 && !ok(); i++) await sleep(5); assert.ok(ok(), "timed out"); };
const boxes = (map) => JSON.stringify({ boxes: map });
const style = (css) => `{"notes":{"is":"a look"}}\n<style>${css}</style>`;

function setup(options = {}) {
  let ms = 0;
  const history = createHistory(), world = createWorld({ now: () => ++ms, onEvent: history.add });
  const put = (author, target, more) => world.land({ action: "put", page: "home", target, box: A, html: `<b>${target}</b>`, code: "", notes: {}, author, prompt: `make ${target}`, jobId: `put-${target}-${author}`, ...more });
  const orders = [], k = createKitchen({ world, burners: 20, dryRun: async () => ({ ok: true }), ...options });
  // `answers` are given one after the other; a function is called, so it can do something first.
  function ask(author, plan, ...answers) {
    let n = 0;
    const cook = {
      triage: async () => planText({ kind: "look", ...plan }),
      async *write(order) { orders.push(order); const one = answers[n++]; yield typeof one === "function" ? await one() : one; },
    };
    const id = k.submit(`${author} asks`, author, cook), job = () => k.jobs.find((j) => j.id === id);
    return { id, cook, job, done: async () => { await until(() => ENDS.includes(job().stage)); return job(); } };
  }
  const at = (name) => world.pieces[`home/${name}`];
  return { history, world, k, put, ask, orders, at, last: () => world.events.at(-1) };
}
const quiet = (t) => t.mock.method(console, "warn", () => {});
const MOVE = { action: "move", target: undefined }, LOOK = { action: "theme", target: undefined };

test("a plan may move things or set the theme, and needs neither target nor box for it", () => {
  const read = (fields) => readTriage(planText({ kind: "look", target: undefined, ...fields }), { page: "home", pieces: {} });
  const of = ({ action, target, box, think, need }) => ({ action, target, box, think, need });
  assert.deepEqual(of(read({ action: "move", need: ["cat"] })), { action: "move", target: "*", box: FULL, think: false, need: [] });
  assert.deepEqual(of(read({ action: "theme" })), { action: "put", target: THEME, box: FULL, think: false, need: [] });
  assert.equal(read({ action: "move", complaint: true }).think, true);
  assert.equal(read({ action: "remove", target: THEME }).target, THEME);
  assert.throws(() => read({ action: "remove", target: "@other" }), /bad target/);
  for (const word of [`"move"`, `"theme"`, `"${THEME}"`]) assert.ok(TRIAGE_RULES.includes(word), word);
});

test("one prompt moves several pieces, and only their boxes change", async () => {
  const s = setup();
  s.put("ann", "cat"); s.put("bob", "dog"); s.put("bob", "background", { box: FULL });
  const job = await s.ask("eve", MOVE, boxes({ cat: B, dog: [70, 10, 25, 250] })).done();
  assert.deepEqual([job.stage, job.target, job.again], ["live", "*", true]);
  assert.deepEqual([s.last().t, s.last().boxes, s.last().author], ["move", { cat: B, dog: [70, 10, 25, 100] }, "eve"]);
  const [system, user] = writeMessages(s.orders[0]);
  assert.notEqual(system.content, SYSTEM);
  assert.match(user.content, /cat \[0,0,20,20\]/);
  assert.equal(/background \[/.test(user.content), false, "the backdrop does not move");
  assert.match(user.content, /Request: eve asks$/);
});

test("an answer that moves nothing, or things that are not there, is sent back once with what is wrong", async (t) => {
  quiet(t);
  const s = setup();
  s.put("ann", "cat"); s.put("ann", "effects", { box: FULL });
  for (const [bad, why] of [[boxes({ cow: B }), /cow/], [boxes({ effects: B }), /effects/], [boxes({ cat: A }), /where (it|they) (is|are)/], [`{"box":[1,2,3,4]}`, /boxes/], [boxes({ cat: [1, 2] }), /cat/]]) {
    const n = s.orders.length;
    await s.ask("eve", MOVE, bad, boxes({ cat: s.at("cat").box[0] ? A : B })).done();
    assert.match(s.orders[n + 1].fix.error, why, bad);
    assert.equal(writeMessages(s.orders[n + 1]).at(-1).role, "user");
    s.world.land({ action: "move", page: "home", target: "*", boxes: { cat: A }, seen: { cat: s.at("cat").box }, author: "z", prompt: "z", jobId: `z${n}` });
  }
  const job = await s.ask("eve", MOVE, boxes({ cow: B }), boxes({ cow: B })).done();
  assert.deepEqual([job.stage, job.why], ["failed", "code"]);
  const prose = await s.ask("eve", MOVE, "I would rather not.").done();
  assert.deepEqual([prose.stage, prose.why], ["failed", "declined"]);
});

// What a model really answered on 2026-12-21, asked for thicker borders: the old theme letter for letter, with other notes.
const COPIED = `{"notes":{"is":"Cream buttons and Georgia type on a blue night","keep":"Cream buttons, Georgia for h1, p and b","open":""}}\n${PLAIN_THEME}`;

test("an answer that is what was there already never goes live: it is sent back once, and the second time the prompt fails", async (t) => {
  quiet(t);
  const s = setup();
  s.put("ann", THEME, { box: FULL, html: PLAIN_THEME });
  const { rev } = s.last(), thicker = PLAIN_THEME.replace("2px", "5px");
  const job = await s.ask("eve", LOOK, COPIED, COPIED).done();
  assert.deepEqual([job.stage, job.why, s.orders.length, s.last().rev], ["failed", "same", 2, rev], "and it does not say that the code does not run");
  assert.match(writeMessages(s.orders[1]).at(-1).content, /the same as before/);
  assert.equal((await s.ask("eve", LOOK, COPIED, `{}\n${thicker}`).done()).stage, "live");
  assert.deepEqual([s.at(THEME).html, s.orders.length], [thicker, 4]);
});

test("a change that did not hold when it was tried goes live after all if the second answer is only the old code", async (t) => {
  quiet(t);
  const s = setup({ tryOut: async () => ({ check: { ok: false, saw: "it stands still" }, worse: [] }) });
  s.put("ann", "cat");
  const job = await s.ask("eve", { target: "cat", kind: "bug" }, `{}\n<b>new</b>`, `{}\n<b>cat</b>`).done();
  assert.deepEqual([job.stage, job.tried.result, s.at("cat").html, s.orders.length], ["live", "failed", "<b>new</b>", 2]);
});

test("a move that leaves everything where it is, twice, fails for the same reason; the reason is that of the last answer", async (t) => {
  quiet(t);
  const s = setup(), BROKEN = "{}\n<script>let a; let a;</script>", SAME = "{}\n<b>cat</b>";
  s.put("ann", "cat");
  const why = async (...asked) => (await s.ask("eve", ...asked).done()).why;
  assert.equal(await why(MOVE, boxes({ cat: A }), boxes({ cat: A })), "same");
  assert.equal(await why({ target: "cat" }, BROKEN, SAME), "same");
  assert.equal(await why({ target: "cat" }, SAME, BROKEN), "code");
});

// Ann's change and bob's each run alone and not together, so ann's is written anew, for the code as it is then.
const LINES = "<script>\nlet a = 1;\n// here\nlet z = 1;\n// there\n</script>";
const swap = (from, to, head = "{}") => `${head}\n<<<<<<< SEARCH\n${from}\n=======\n${to}\n>>>>>>> REPLACE`;
async function rewritten(s, { again = false, bobs = "{}", second = "{}", move = true } = {}) {
  s.put("ann", "cat", { html: LINES });
  const gate = Promise.withResolvers();
  const late = async () => { await gate.promise; return swap("// there", "let b = 'ann';"); }, mended = swap("let b = 'bob';", "let b = 'both';", second);
  let ann;
  if (again) {
    ann = s.ask("ann", { target: "cat" }, swap("let z = 1;", "let z = 2;"), late, mended);
    await ann.done();
    const id = s.k.retry("ann", ann.id, ann.cook), job = () => s.k.jobs.find((j) => j.id === id);
    ann = { done: async () => { await until(() => ENDS.includes(job().stage)); return job(); } };
  } else ann = s.ask("ann", { target: "cat" }, late, mended);
  await until(() => s.orders.length === (again ? 2 : 1));
  await s.ask("bob", { target: "cat" }, swap("// here", "let b = 'bob';", bobs)).done();
  if (move) await s.ask("eve", MOVE, boxes({ cat: B })).done();
  gate.resolve();
  const job = await ann.done();
  assert.deepEqual([job.stage, s.orders.at(-1).fix.kind], ["live", "merged"]);
  assert.match(s.at("cat").html, /'both'/);
  return { box: s.at("cat").box, placed: s.at("cat").placed, told: writeMessages(s.orders.at(-1))[1].content };
}

test("a change that is written anew leaves the piece where it was put meanwhile, by a move or by the other change", async (t) => {
  quiet(t);
  for (const again of [false, true]) {
    const s = setup(), { box, placed, told } = await rewritten(s, { again });
    assert.deepEqual([box, s.world.events[placed - 1]?.t], [B, "move"], `think again: ${again}`);
    assert.match(told, /You change this piece: .*"box":\[40,40,20,20\]/, "the model is told where it lies now");
  }
  assert.deepEqual((await rewritten(setup(), { bobs: `{"box":[${C}]}`, move: false })).box, C);
  assert.deepEqual((await rewritten(setup(), { second: `{"box":[0,0,60,60]}` })).box, [0, 0, 60, 60], "a box the second answer asks for still counts");
});

test("a change that takes the whole piece in the end leaves it where it was put meanwhile", async (t) => {
  quiet(t);
  const s = setup(), gate = Promise.withResolvers();
  s.put("ann", "cat", { html: LINES });
  const theirs = LINES.replace("// here", "let b = 'bob';");
  const ann = s.ask("ann", { target: "cat" }, async () => { await gate.promise; return swap("// there", "let b = 'ann';"); }, `{}\n${theirs}`);
  await until(() => s.orders.length === 1);
  await s.ask("bob", { target: "cat" }, `{}\n${theirs}`).done();
  await s.ask("eve", MOVE, boxes({ cat: B })).done();
  gate.resolve(); await ann.done();
  assert.deepEqual([s.orders.at(-1).fix.kind, /'ann'/.test(s.at("cat").html), /'bob'/.test(s.at("cat").html), s.at("cat").box], ["merged", true, false, B], "the second answer was only bob's code once more");
});

test("a theme that is written anew still fills its page", async (t) => {
  quiet(t);
  const s = setup(), gate = Promise.withResolvers(), much = (name) => `${name}{color:red}${" ".repeat(4500)}`;
  s.put("ann", THEME, { box: FULL, html: "<style>\nb{color:red}\ni{color:red}\nu{color:red}\n</style>" });
  const ann = s.ask("ann", LOOK, async () => { await gate.promise; return swap("u{color:red}", much("u")); }, swap("u{color:red}", "u{color:tan}"));
  await until(() => s.orders.length === 1);
  await s.ask("bob", LOOK, swap("b{color:red}", much("b"))).done();
  gate.resolve();
  assert.equal((await ann.done()).stage, "live");
  assert.deepEqual([s.orders.at(-1).fix.kind, s.at(THEME).box, /u\{color:tan\}/.test(s.at(THEME).html)], ["merged", FULL, true]);
});

test("where nothing can be moved, no second call is paid for", async () => {
  const s = setup();
  s.put("ann", "background", { box: FULL });
  assert.equal((await s.ask("eve", MOVE).done()).stage, "gone");
  assert.equal((await s.ask("eve", { ...MOVE, page: "nowhere" }).done()).stage, "gone");
  assert.equal(s.orders.length, 0);
});

test("a move, a new color and a theme at the same time all land, whichever is done last", async () => {
  for (const order of [["move", "look", "theme"], ["theme", "look", "move"], ["look", "move", "theme"], ["move", "theme", "look"]]) {
    const s = setup(), gates = Object.fromEntries(order.map((name) => [name, Promise.withResolvers()]));
    s.put("ann", "cat", { html: "<b>1</b>\n<i>2</i>" }); s.put("ann", "dog");
    const after = (name, text) => async () => { await gates[name].promise; return text; };
    const jobs = {
      move: s.ask("eve", MOVE, after("move", boxes({ cat: B, dog: C }))),
      look: s.ask("bob", { target: "cat" }, after("look", "{}\n<<<<<<< SEARCH\n<i>2</i>\n=======\n<i>red</i>\n>>>>>>> REPLACE")),
      theme: s.ask("cid", LOOK, after("theme", style("b{color:red}"))),
    };
    await until(() => s.orders.length === 3);
    for (const name of order) { gates[name].resolve(); assert.equal((await jobs[name].done()).stage, "live", name); }
    assert.deepEqual([s.at("cat").html, s.at("cat").box, s.at("dog").box, s.at(THEME).html], ["<b>1</b>\n<i>red</i>", B, C, "<style>b{color:red}</style>"], order.join());
    assert.equal(s.orders.length, 3, "nobody is asked again");
  }
});

test("two themes at once are brought together, and the mixture is checked like any other", async (t) => {
  quiet(t);
  const s = setup();
  s.put("ann", THEME, { box: FULL, html: "<style>\nb{color:red}\ni{color:red}\nu{color:red}\n</style>" });
  const edit = (from, to) => `{}\n<<<<<<< SEARCH\n${from}\n=======\n${to}\n>>>>>>> REPLACE`, gate = Promise.withResolvers();
  const late = s.ask("bob", LOOK, async () => { await gate.promise; return edit("b{color:red}", "b{color:blue}"); });
  await until(() => s.orders.length === 1);
  await s.ask("cid", LOOK, edit("u{color:red}", "u{color:tan}")).done();
  gate.resolve(); await late.done();
  assert.equal(s.at(THEME).html, "<style>\nb{color:blue}\ni{color:red}\nu{color:tan}\n</style>");
  assert.deepEqual(s.last().mixed.with, [s.world.events.at(-2).piece.jobId]);
});

test("a theme is one style sheet and nothing else: no script, no links, not too long, and it does not paint over pieces", async (t) => {
  quiet(t);
  const s = setup();
  s.put("ann", "cat");
  const wrong = {
    script: `{}\n<style>b{color:red}</style><script>alert(1)</script>`, server: `{}\n<style>b{color:red}</style><script type="server">random()</script>`,
    markup: `{}\n<style>b{color:red}</style><b>hi</b>`, none: "{}\n<b>hi</b>", inner: style("b{color:red} <script>x</script>"),
    long: style(`b{color:red}${" ".repeat(8000)}`),
    link: style("b{background:url(https://example.com/x.png)}"), relative: style("b{background:url('/x.png')}"), import: style(`@import "x.css";b{color:red}`),
    escaped: style("b{background:\\75 rl(//example.com/x)}"), set: style(`b{background:image-set("//example.com/x.png" 1x)}`),
    host: style(":host{background:red}"), hosts: style("i,:host(.a){display:none}"), nested: style("@media (min-width:1px){:host{&{opacity:0}}}"), before: style(":host::before{content:'';position:absolute;inset:0;background:red}"),
    hidden: style(":h\\6fst{background:red}"), broken: style("b{color:red"),
  };
  for (const [name, bad] of Object.entries(wrong)) {
    const n = s.orders.length;
    const job = await s.ask("eve", LOOK, bad, style(`b{color:red;--n:${n}}`)).done();
    assert.deepEqual([name, job.stage, s.orders.length - n], [name, "live", 2]);
  }
  const fine = style(`/* round */:host{font-family:monospace;color:#fff;--ink:red;letter-spacing:.02em}:host button,button:hover{border:4px solid;background:url("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>")}@media (width > 600px){b{color:red}}b::before{content:"{"}`);
  const n = s.orders.length;
  assert.equal((await s.ask("eve", LOOK, fine).done()).stage, "live");
  assert.equal(s.orders.length - n, 1, "fine at once");
  assert.deepEqual([s.at(THEME).box, s.at(THEME).code], [FULL, ""]);
});

test("the writer of a theme sees how pieces are built and the old theme, never their code; a taken down piece is left out", async () => {
  const s = setup(), secret = "let SECRETCODE = 1;";
  s.put("ann", "cat", { html: `<style>.fur{color:#abcdef;--ink:red}</style><button class="fur">Go</button><button>B</button><canvas></canvas><script>${secret} root.innerHTML = '<input class="late">';</script>`, code: "SERVERCODE" });
  s.put("bob", "dog", { html: `<p class="hound">x</p>`, jobId: "bad" });
  s.put("ann", THEME, { box: FULL, html: "<style>b{color:OLDTHEME}</style>" });
  s.world.takedown("bad", "home");
  await s.ask("eve", LOOK, style("b{color:red}")).done();
  const [system, { content }] = writeMessages(s.orders[0]);
  assert.notEqual(system.content, SYSTEM);
  assert.match(content, /cat \[.*button x2.*fur.*#abcdef.*--ink.*canvas/);
  assert.match(content, /late/);
  assert.match(content, /OLDTHEME/);
  assert.equal(/SECRETCODE|SERVERCODE|hound/.test(content), false);
});

test("the writer of a piece is told of the theme by one line, and it never passes for a piece that hides others", () => {
  const s = setup();
  s.put("ann", "background", { box: FULL }); s.put("ann", THEME, { box: FULL, html: "<style>:host{background:red}</style>", notes: { is: "pixels" } });
  assert.equal(hiderOf({ page: "home", target: "background" }, s.world.pieces), undefined);
  const [, { content }] = triageMessages({ prompt: "x", page: "home", pieces: s.world.pieces, past: [] });
  assert.match(content, /^@theme.*"pixels"/m);
  assert.equal(/@theme.*covers/.test(content), false);
});

test("the fullest page stays under the budgets for a move and for a theme", () => {
  const wide = (n) => "字".repeat(n), notes = { is: wide(120), keep: wide(400), open: wide(250) };
  const one = (name, html) => ({ page: "home", name, box: [0.123456789, 0, 50.5, 50], html, code: "", author: "a", prompt: wide(280), jobId: name, rev: 1, at: 1, notes });
  const html = Array.from({ length: 900 }, (_, i) => `<t${i} class="${"c".repeat(20)}${i}" style="color:#${String(100000 + i)}">`).join("");
  const list = [...Array.from({ length: MAX_PIECES }, (_, i) => one(`${"n".repeat(28)}-${i}`, html)), one("background", html), one(THEME, `<style>${wide(7900)}</style>`)];
  const pieces = Object.fromEntries(list.map((p) => [`home/${p.name}`, p]));
  const line = { prompt: wide(280), mine: true, page: "home", name: "*", result: "live" }, past = { visitor: Array(5).fill(line), piece: Array(5).fill(line) };
  assert.ok(sizeOf(triageMessages({ prompt: wide(280), page: "home", pieces, past: past.visitor })) <= TRIAGE_BUDGET);
  for (const plan of [{ action: "move", target: "*" }, { action: "put", target: THEME }]) {
    const order = { prompt: wide(280), plan: { page: "home", box: FULL, kind: "look", need: [], think: false, request: wide(600), ...plan }, pieces, past, faults: [], before: wide(9000) };
    const first = writeMessages(order), second = writeMessages({ ...order, fix: { kind: "code", answer: wide(8000), error: wide(9000) } });
    assert.ok(sizeOf(first) <= WRITE_BUDGET, `${plan.action} ${sizeOf(first)}`);
    assert.ok(sizeOf(second) <= MEND_BUDGET, `${plan.action} ${sizeOf(second)}`);
    for (const p of list.slice(0, MAX_PIECES)) assert.ok(first[1].content.includes(p.name), p.name);
  }
});

test("neither a move nor a theme is tried in a browser, and both can be thought about again", async () => {
  let trials = 0;
  const s = setup({ tryOut: async () => { trials++; return null; } });
  s.put("ann", "cat");
  const move = s.ask("eve", { ...MOVE, complaint: true }, boxes({ cat: B }), boxes({ cat: C })), theme = s.ask("eve", { ...LOOK, complaint: true }, style("b{color:red}"), style("b{color:blue}"));
  await Promise.all([move.done(), theme.done()]);
  assert.deepEqual([trials, move.job().tried, theme.job().tried], [0, null, null]);
  for (const { id, cook } of [move, theme]) { const again = s.k.retry("eve", id, cook); await until(() => ENDS.includes(s.k.jobs.find((j) => j.id === again)?.stage)); }
  assert.deepEqual([s.at("cat").box, s.at(THEME).html, trials], [C, "<style>b{color:blue}</style>", 0]);
  assert.match(writeMessages(s.orders.at(-1))[1].content, /did not help/);
  assert.match(writeMessages(s.orders.at(-2))[1].content, /did not help/);
});

test("a move does not make a running trial start over, and the change lands where the piece is now", async () => {
  const gate = Promise.withResolvers();
  let trials = 0;
  const s = setup({ tryOut: async () => { trials++; await gate.promise; return { check: { ok: true, saw: "fine" }, worse: [] }; } });
  s.put("ann", "cat");
  const job = s.ask("bob", { target: "cat", kind: "bug" }, `{}\n<b>new</b><script type="check">return { ok: true, saw: "fine" }</script>`);
  await until(() => trials === 1);
  await s.ask("eve", MOVE, boxes({ cat: B })).done();
  gate.resolve();
  assert.equal((await job.done()).tried.result, "passed");
  assert.deepEqual([trials, s.at("cat").html, s.at("cat").box], [1, "<b>new</b>", B]);
});

test("a theme counts as a change of the page, but is none of its pieces and never sinks first", async () => {
  const s = setup();
  s.put("ann", THEME, { box: FULL, html: "<style>b{color:red}</style>" });
  for (let i = 0; i <= MAX_PIECES; i++) s.put("ann", `p${i}`);
  assert.ok(s.at(THEME));
  assert.equal(s.at("p0"), undefined);
  assert.equal(Object.keys(s.world.pieces).length, MAX_PIECES + 1);
  assert.equal(s.history.rows[0].big, true);
  s.world.land({ action: "remove", page: "home", target: THEME, author: "bob", prompt: "off", jobId: "off" });
  assert.equal(s.at(THEME), undefined);
  assert.equal(s.world.restore("ann", 1), "ok");
  s.world.takedown("put-@theme-ann", "home");
  assert.equal(s.at(THEME), undefined);
});

test("a theme for a page of one's own that is too many is refused before the call that writes", async (t) => {
  quiet(t);
  const s = setup();
  for (const page of ["one", "two", "three"]) s.put("eve", "cat", { page });
  const job = await s.ask("eve", { ...LOOK, page: "four" }).done();
  assert.deepEqual([job.stage, job.why, s.orders.length], ["failed", "own-pages", 0]);
});

test("while a move or a theme is being written nobody is shown an empty frame, and what was moved is sent without its text", async () => {
  const s = setup(), gate = Promise.withResolvers(), sent = [];
  s.put("ann", "cat");
  const live = createLive({ build: "b", world: s.world, kitchen: s.k, data: createShared(), history: s.history, visit: () => () => {}, reactions: createReactions({ knows: () => true }) });
  live.join(Object.assign(new EventEmitter(), { write(bytes) { const text = String(bytes); if (text.startsWith("data:")) sent.push(JSON.parse(text.slice(5))); return true; } }), "v", "home");
  live.tick();
  const slow = (text) => async () => { await gate.promise; return text; };
  const jobs = [s.ask("eve", MOVE, async () => { await gate.promise; return boxes({ cat: B }); }), s.ask("cid", LOOK, slow(style("b{color:red}")))];
  await until(() => s.orders.length === 2);
  for (let i = 0; i < 5; i++) live.tick();
  assert.deepEqual(sent.flatMap((m) => m.previews ?? []), []);
  gate.resolve();
  await Promise.all(jobs.map((j) => j.done()));
  live.tick();
  const cat = sent.flatMap((m) => m.pieces ?? []).filter((p) => p.rev === 1).at(-1);
  assert.deepEqual([cat.box, typeof cat.placed, "html" in cat], [B, "number", false]);
});

test("the demo can set things side by side and dress the page", async () => {
  const s = setup(), demo = createDemo({ pace: 0 }), cook = { triage: async (order) => demo.triage(order).text, async* write(order) { yield demo.write(order).text; } };
  for (const name of ["cat", "dog", "hat"]) s.put("ann", name);
  for (const prompt of ["排成三列", "像素风主题"]) { const id = s.k.submit(prompt, "eve", cook); await until(() => ENDS.includes(s.k.jobs.find((j) => j.id === id).stage)); assert.equal(s.k.jobs.find((j) => j.id === id).stage, "live", prompt); }
  assert.equal(new Set(["cat", "dog", "hat"].map((name) => s.at(name).box[0])).size, 3);
  assert.match(s.at(THEME).html, /^<style>/);
  const { rev } = s.last(), id = s.k.submit("像素风主题", "eve", cook), job = () => s.k.jobs.find((j) => j.id === id);
  await until(() => ENDS.includes(job().stage));
  assert.deepEqual([job().stage, job().why, s.last().rev], ["failed", "same", rev], "the same dish twice changes nothing, and says so");
});
