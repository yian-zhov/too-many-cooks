// Scripts that never end are ended from the inside: what is put into them, what stays as it was, and who counts as stuck.
import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import "../public/lib/meriyah-7.4.7/meriyah.umd.min.js";
import { runIn } from "../public/piece-scope.js";
import { counting, createLater, createLook, LIMIT_MS, withPulse } from "../public/stage-pulse.js";
import { openStage, piece } from "./fake-stage.mjs";

const { parseScript: parse } = globalThis.meriyah;
// A clock that goes on by `step` ms with every look. `turn()` is the browser doing something else.
function setup({ step = 1, limit = LIMIT_MS } = {}) {
  let at = 0, stuck = 0;
  const later = [];
  const look = createLook({ now: () => (at += step), later: (fn) => later.push(fn), onStuck: () => { stuck++; }, limit });
  return { look, run: (code, names = {}) => runIn(names, code, "bomb", counting(parse, look)), turn(ms = 0) { at += ms; later.splice(0).forEach((fn) => fn()); }, get stuck() { return stuck; } };
}

for (const [what, code] of Object.entries({
  "for": "for (;;);", "while": "while (true) x++;", "do": "do x++; while (true)", "labels": "a: for (;;) { for (;;) continue a; }", "a function that calls itself": "const f = (n) => { f2(n); }; function f2(n) { return n > 40 ? 0 : f2(n + 1) + f2(n + 1); } f(0);",
  "a list that grows": "const all = [1]; for (const one of all) { all.push(one); all.shift(); all.unshift(0); }", "one that catches everything": "for (;;) { try { for (;;) x++; } catch {} }",
  "a loop in a loop": "for (let y = 0; y < 1; y += 0) for (let k = 0; k < 9; k++) x++;", "a function with a short loop": "function f() { for (let i = 0; i < 3; i++) x++; } do f(); while (true)", "a generator": "function* g() { for (;;) yield 1; } [...g()];", "a static block": "class A { static { while (true) x++; } }",
  "arrows": "const g = () => h(), h = () => { x++; return 0; }; while (g() === 0);",
})) test(`an endless script comes to an end: ${what}`, async () => {
  const s = setup({ step: 50 });
  await assert.rejects(s.run(`let x = 0; ${code}`), /without a pause/);
  assert.equal(s.stuck, 1, "told once");
  await assert.rejects(s.run("for (let i = 0; i < 9; i++);"), /without a pause/, "it does not get another three seconds");
});

test("a script that lets the browser do something else may go on forever", async () => {
  const s = setup(), rounds = [];
  for (let i = 0; i < 50; i++) { await s.run("for (let i = 0; i < 500; i++) rounds.push(i);", { rounds }); s.turn(900); }
  assert.deepEqual([rounds.length, s.stuck], [25_000, 0]);
});

test("one long gap is a computer that slept or a script held at a breakpoint, not a loop", () => {
  let at = 0;
  const look = createLook({ now: () => at, later() {}, onStuck: () => assert.fail("not stuck"), limit: LIMIT_MS });
  look();
  for (const ms of [5, 3_600_000, 5, 5]) { at += ms; look(); }
});

test("slow rounds are looked at more often than fast ones", () => {
  let at = 0;
  const look = createLook({ now: () => at, later() {}, onStuck() {}, limit: 1e9 });
  for (let i = 0; i < 20; i++) look();
  const fast = look();
  for (let i = 0; i < 8; i++) { at += 50; look(); }
  assert.ok(fast > 500 && look() < 4, `${fast}`);
});

test("what a script does stays the same", async () => {
  const cases = {
    "let s = 0; for (let i = 0; i < 5; i++) s += i; out(s)": [10],
    "let i = 0; do i++; while (i < 3) out(i)": [3],
    "a: for (const x of [1, 2, 3]) { for (const y of [1, 2]) { if (y === 2) continue a; if (x === 3) break a; out(x * 10 + y); } }": [11, 21],
    "const f = (a) => ({ a }), g = (a) => (b) => a + b, h = async (x) => x; out(f(1).a, g(1)(2), await h(4))": [1, 3, 4],
    "function f() { 'use strict'; return this === undefined; } out(f(), (function () { return this === undefined; })())": [true, false],
    "class A { constructor() { this.n = 1; } get two() { return this.n + 1; } static { out(0); } } class B extends A { constructor() { super(); out(this.two); } } new B()": [0, 2],
    "function* f() { for (let i = 0; ; i++) yield i; } for (const x of f()) { if (x > 2) break; out(x); }": [0, 1, 2],
    "for (const k in { a: 1, b: 2 }) out(k); if (true) while (true) break; else out(9)": ["a", "b"],
    "const r = /a\\/{/.test('a/{'), t = `${[1, 2].map((x) => x * 2)}`; out(r, t) // the end": [true, "2,4"],
  };
  for (const [code, want] of Object.entries(cases)) {
    const got = [];
    await setup().run(code, { out: (...all) => got.push(...all) });
    assert.deepEqual(got, want, code);
  }
});

// Each program tells `out` what it saw. It has to be the same without the counting, with a look after every round, and with hardly any.
const SAME = {
  "arrows that return an object, a list of expressions, an arrow": "let n = 0; const a = (x) => ({ x }), b = () => (n++, n + 1), c = (x) => (y) => (z) => x + y + z; out(a(1).x, b(), b(), c(1)(2)(3)); out(...[1, 2].map(x => x ? y => y : 0).map(f => f(7)))",
  "an arrow on many lines": "const f = (\na\n) =>\n(\n{ b: a }\n)\nout(f(1).b)",
  "functions in default values": "function f(a = (() => { let s = 0; for (let i = 0; i < 40; i++) s += i; return s; })(), b = () => a) { return b(); } const g = ({ a = () => 1, b: [c = () => 2] = [] } = {}) => a() + c(); out(f(), g())",
  "fields, private names and static blocks": "class A { x = () => this.y; y = 3; static z = [1, 2].map((v) => v * 2); static #p = 4; #v = 1; #m() { return this.#v; } get #g() { return this.#m() + 1; } has(o) { return #v in o; } go() { return this.#g; } static { for (const q of this.z) out(q); while (this.z.length) this.z.pop(); out(this.#p); } } const a = new A(); out(a.x(), a.has(a), a.has({}), a.go())",
  "getters, setters, methods": "const o = { get a() { return 1; }, set a(v) { out(v); }, async b() { return 2; }, *c() { yield 3; }, async *d() { yield 4; }, ['e' + 1]() { return 5; } }; o.a = 9; out(o.a, await o.b(), ...o.c(), o.e1()); for await (const x of o.d()) out(x)",
  "generators": "function* g(n) { while (n-- > 0) { const r = yield n; if (r) out(r); } return 'x'; } const i = g(3); i.next(); out(i.next('hey').value, i.return(5).value, ...g(40))",
  "generators that wait": "async function* g() { for (let i = 0; i < 40; i++) { await null; yield i; } } for await (const x of g()) out(x); for await (const x of [Promise.resolve(1), 2]) out(x)",
  "labels": "a: for (let i = 0; i < 3; i++) b: for (let j = 0; j < 3; j++) { if (j === 1) continue a; if (i === 2) break a; if (i) continue b; out(i * 10 + j); } c: { for (let k = 0; ; k++) if (k > 40) break c; } d: while (true) do break d; while (1); e: do { for (;;) continue e; } while (0); out('end')",
  "no braces": "let i = 0; if (0) for (;;); else for (const x of [1, 2]) out(x)\nif (1) while (i < 40) i++\nelse i = 9\nif (1) for (let k = 0; k < 2; k++) if (k) out(k); else out('e')\nelse out('no')\nfor (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) i++\nout(i)",
  "no semicolons": "let i = 0; do i++\nwhile (i < 40)\nconst f = () => i\nout(f())\nfor (let k = 0; k < 40; k++) i += k\nwhile (i % 7) i++\nout(i)\nconst g = function () { return 1 }\n;[1].forEach(x => out(x))\nlet x = 2\n++x\nout(x)",
  "loops with nothing in them": "let i = 0; for (; i < 50; i++); while (i-- > 1); do; while (i-- > -50); out(i)",
  "tests and steps that do something": "let i = 0, s = ''; for (; i++ < 40 && (s += i, true); s += '.') if (i % 9 === 0) continue; while ((s += '-', i -= 3) > 0) if (i < 9) break; for (let k = (0); ((k < 5)); k++) s += k; out(i, s)",
  "a function or a class for each round": "const all = []; for (let i = 0; i < 40; i++) all.push(() => i); for (let i = 0; i < 40; i++) { all.push(new (class { x = i; y() { return this.x; } })()); } for (let i = 0; i < 3; i++) { class A { v = i; } all.push(A); } for (let i = 0; i < 3; i++) eval('all.push(() => i)'); out(...all.map((a) => a.y?.() ?? (/^class/.test(a) ? new a().v : a())))",
  "a field alone": "const all = []; for (let i = 0; i < 3; i++) all.push(class { v = i; }); out(...all.map((A) => new A().v))",
  "out of a loop by return, throw and break": "const f = (n) => { for (let i = 0; ; i++) { if (i === n) return i; } }, g = () => { try { for (let i = 0; ; i++) if (i > 40) throw i; } catch (e) { return e; } finally { for (let i = 0; i < 40; i++) if (i > 35) { out(i); break; } } }; out(f(50), g())",
  "strict where it says so": "'use strict'; const o = { q: 1 }; with (o) out(q); function f() { /* first */ 'use strict' // here\n return this === undefined; } function g() { 'a'; 'use strict'; return (function () { return this; })() === undefined; } function h() { 'use strict'.length; return this !== undefined; } function k() { ('use strict'); return this !== undefined; } out(f(), g(), h(), k(), 010)",
  "templates and regular expressions": "const t = (s, ...v) => s.raw.join('|') + v; out(`a${`b${[1, 2].map((x) => `${x}`).join(`}`)}`}`, t`x${1}\\n${(() => { for (const q of [5]) return q; })()}`, /[/}]{1,2}\\//.test('}/'), 'a/b'.split(/\\//g).length, 4 / 2 / 1, /(?<y>\\d)/u.exec('7').groups.y)",
  "newer operators": "const o = { f: () => 3, a: { b: null } }; let a = null; a ??= 4; a ||= 5; a &&= 6; out(o?.f?.(), o.a?.b?.c, o.z?.(1), o?.['f'](), a, 2 ** 3 ** 2, 1_000, 10n ** 20n)",
  "waiting at the top": "const x = await Promise.resolve(5); for (const y of [1]) out(await y, x); while (await 0); out(await (async () => (1, 2))())",
  "old comments": "<!-- hi\nout(1)\n--> bye\nfor (const z of [2]) out(z) <!-- the end", "a comment at the end": "for (const z of [2]) out(z) // for (;;) {",
  "names of the counting": "let __left = 5, __here = 1, __gone = 2; const __look = 'x', __left_ = 3; const f = (__left) => { for (const a of [1]) __left++; for (let i = 0; i < 40; i++) __here++; return __left; }; for (let i = 0; i < 40; i++) __gone++; out(f(1), __left, __here, __gone, __look, __left_)",
  "names of functions": "const f = () => 1, o = { g() {}, h: () => 2 }; out(f.name, o.g.name, o.h.name, f.length, ((a, b) => 1).length); function F() { return new.target === F; } out(typeof arguments, new.target === undefined, (function () { return arguments.length; })(1, 2))",
  "what only old scripts may": "var x = 1; { let x = 2; out(x); } var x = 3; if (1) function q() { return 1; } function d() { return 1; } function d() { return 2; } try { throw 1; } catch (e) { var e = 2; out(e); } var of = [1], yield = 3; for (var of of of) out(of, yield); out(x, q(), d())",
  "out of its block": "out(1) } { for (const z of [2]) out(z)", "a sum that never ends": `while (0); out((${Array(3000).fill("1").join("+")}))`,
};
for (const [what, code] of Object.entries(SAME)) test(`with and without the counting: ${what}`, async () => {
  async function play(count) {
    const got = [];
    try { await runIn({ out: (...all) => got.push(...all) }, code, "same", count); } catch (e) { got.push(`${e.name}: ${e.message}`); }
    return got;
  }
  const want = await play();
  assert.ok(want.length && !String(want.at(-1)).includes("Error"), `${want}`);
  for (const rounds of [1, 2, 1024]) assert.deepEqual(await play(counting(parse, () => rounds)), want, `${rounds} rounds`);
  assert.notEqual(withPulse(code, parse), code, "it is counted");
});

test("what this engine may not know yet is read all the same", () => {
  assert.match(withPulse("{ using a = f(); await using b = g(); for (using c of d) h(c); }", parse), /__look/);
});

test("an innermost loop has no look in it, and none is without one", () => {
  assert.equal(withPulse("while (a) b()", parse), "for(;;){let __gone=0;while (__gone++<__here&&(a)) b();if(__gone<=__here){__here-=__gone;break}__here=__look()}");
  const looks = (code) => withPulse(code, parse).match(/__look\(\)/g).length;
  assert.deepEqual(["for (;;);", "for (a of b);", "for (a in b);", "do; while (a)", "x: while (a);", "for (; a;) for (; b;);", "class A { static { for (;a;); } }", "() => 1", "function f() { while (a); }"].map(looks), [1, 1, 1, 1, 1, 2, 1, 1, 2]);
});

test("lines stay where they are, and what does not compile is left to the browser", async () => {
  assert.equal(withPulse("for (;;)\n{\n  x();\n}\nconst f = () =>\n  1;", parse).split("\n").length, 6);
  const info = console.info;
  console.info = () => {};
  await assert.rejects(setup().run("const = 5;"), SyntaxError);
  await assert.rejects(setup().run("let a; let a;"), SyntaxError);
  console.info = info;
});

test("every script the site has itself can be read", async () => {
  const dir = new URL("../server/", import.meta.url), told = [], info = console.info;
  console.info = (line) => told.push(line);
  const texts = await Promise.all([...(await readdir(dir)).filter((name) => name.startsWith("dishes-")).map((name) => new URL(name, dir)), new URL("../tools/fixtures/mario.jsonl", import.meta.url), new URL("../tools/film/pieces.mjs", import.meta.url)].map(async (url) => {
    if (url.pathname.endsWith(".jsonl")) return (await readFile(url, "utf8")).split("\n").filter(Boolean).map((line) => { const e = JSON.parse(line); return (e.piece ?? e).html ?? ""; });
    return Object.values(await import(url)).flatMap(function texts(one) { return typeof one === "string" ? [one] : one && typeof one === "object" ? Object.values(one).flatMap(texts) : []; });
  }));
  const scripts = texts.flat().flatMap((html) => [...html.matchAll(/<script>([^]*?)<\/script>/g)].map(([, code]) => code));
  for (const code of scripts) assert.doesNotThrow(() => new (async () => {}).constructor(`{${withPulse(code, parse)}\n}`), code.slice(0, 80));
  console.info = info;
  assert.ok(scripts.length > 3, `${scripts.length} scripts`);
  assert.deepEqual(told, []);
});

test("a piece that changes what all scripts share does not make the others look stuck", () => {
  const { push, shift } = Array.prototype, { min, max } = Math, port1 = {};
  let at = 0, stuck = 0, sent = 0;
  const later = createLater({ MessageChannel: class { port1 = port1; port2 = { postMessage() { sent++; } }; } });
  const look = createLook({ now: () => at, later, onStuck: () => { stuck++; }, limit: LIMIT_MS });
  const put = (all, math) => { for (const [name, value] of Object.entries(all)) Object.defineProperty(Array.prototype, name, { value, writable: true, configurable: true }); Object.assign(Math, math); };
  let error = null;
  put({ shift: () => () => {}, push: () => 0 }, { min: () => 1e9, max: () => 1e9 }); // Nothing of the test runner may run until they are back.
  try {
    for (let i = 0; i < 9; i++) { look(); at += 900; look(); while (sent) { sent--; port1.onmessage(); } }
  } catch (e) { error = e; }
  put({ push, shift }, { min, max });
  assert.deepEqual([stuck, error], [0, null]);
});

test("the stage signs all it says, and never in the same way twice", async () => {
  const seals = [];
  for (let i = 0; i < 2; i++) {
    const s = await openStage();
    await s.send(s.sheet({ pieces: [piece("cat", "<script>1</script>")] }));
    await s.letRun();
    assert.ok(s.heard.length > 3 && s.seals.size === 1, "one for all");
    seals.push(...s.seals);
  }
  assert.ok(seals.every((seal) => typeof seal === "string" && seal.length > 20) && seals[0] !== seals[1]);
});
