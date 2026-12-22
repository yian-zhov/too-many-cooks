// Seven answers of real models that were refused at first, and what a browser makes of the odd things in them.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { moving, still } from "../public/sticker-film.js";
import { MAX_SHAPES, readSticker } from "../server/sticker-check.mjs";

const REAL = readFileSync(new URL("../tools/fixtures/sticker-refused.jsonl", import.meta.url), "utf8").trim().split("\n").map((line) => JSON.parse(line));
const real = (id, model) => REAL.find((r) => r.case === id && r.model === model).text;
const svg = (inner, box = "0 0 100 100") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">${inner}</svg>`;
const BEAT = `<animate attributeName="r" values="1;9" dur="1s"/>`, good = `<circle>${BEAT}</circle>`;
const whyOf = (text) => { try { readSticker(text); return "taken"; } catch (e) { return e.why ?? `threw ${e.message}`; } };
const read = (inner, box) => readSticker(svg(inner, box));
const at = (inner, t = 0, box) => still(read(inner, box), t);

test("of the seven, only the one that is too big is still refused", () => {
  assert.deepEqual(REAL.map(({ case: id, model, text }) => [id, model, whyOf(text)]), [
    ["melon-zh", "deepseek-flash", "taken"], ["words-zh", "deepseek-v4-pro", "taken"], ["busy-en", "deepseek-v4-pro", "too-big"], ["cat-zh", "gemini-3.5-flash-lite", "taken"],
    ["dumpling-zh", "gemini-3.8-flash", "taken"], ["coffee-en", "gemini-3.8-flash", "taken"], ["busy-en", "gemini-3.5-flash-lite", "taken"],
  ]);
});

test("each of the six shows what a browser shows", () => {
  const show = (id, model) => still(readSticker(real(id, model)), 0.1);
  assert.match(show("melon-zh", "deepseek-flash"), / transform="translate\(50 88\) translate\(0 9\) scale\(1 0\.9\) translate\(-50 -88\)"/);
  assert.match(show("words-zh", "deepseek-v4-pro"), /<g><line x1="70" y1="14"/, "the lines whose movement is in error stand still");
  assert.match(show("cat-zh", "gemini-3.5-flash-lite"), /<path d="M 46 15 [^>]* transform="scale\([\d. ]+\)"/, "an origin on the animation itself turns nothing");
  assert.match(show("dumpling-zh", "gemini-3.8-flash"), /<path d="M 60 76 Q 64 80 66 77"><\/path>/, "a path up to its first error");
  assert.equal(/stroke-width="1"/.test(show("coffee-en", "gemini-3.8-flash")), false);
  assert.match(show("busy-en", "gemini-3.5-flash-lite"), /<circle cx="0" cy="0" r="16" stroke="#222"/, "no fill of its own");
});

test("a look with a value that CSS does not know is not written, so that it is inherited or the initial one, as in a browser", () => {
  for (const bad of [`fill="#silver"`, `fill="#12345"`, `fill="#fff;"`, `fill="red blue"`, `fill=""`, `stroke="#"`, `stroke-width="thick"`, `stroke-width="1,5"`, `stroke-width="3;"`, `opacity="0.5 0.5"`, `opacity="half"`, `stroke-linecap="round;"`, `font-family="Arial;"`, `stroke-dasharray="4 2;"`])
    assert.deepEqual(read(good.replace("<circle", `<circle ${bad}`)), read(good), bad);
  // These mean something in a browser, or could: they are not for leaving out.
  for (const bad of [`fill="context-fill"`, `fill="-webkit-link"`, `fill="var(--a)"`, `fill="color(srgb 1 0 0)"`, `stroke-width="2em"`, `stroke-width="5000"`, `stroke-width="inherit"`, `font-size="xx-large"`, `opacity="calc(1)"`, `opacity="1/**/"`, `opacity="\\31"`, `stroke-dasharray="1em"`, `font-weight="450.5"`, `transform="foo"`, `clip-path="#a"`, `r="big"`])
    assert.equal(whyOf(svg(good.replace("<circle", `<circle ${bad}`))), "not-allowed", bad);
});

test("looks that are inherited may stand on whatever holds other elements", () => {
  const stops = `<stop offset="0" stop-color="currentColor"/>`;
  const text = at(`<defs color="#f00"><clipPath id="c" clip-rule="evenodd"><path d="M0 0L9 9"/></clipPath><linearGradient id="g" color="#0f0" stroke-width="2">${stops}</linearGradient></defs>${good}`);
  for (const part of [`<defs color="#f00">`, `<clipPath id="c" clip-rule="evenodd">`, `<linearGradient id="g" color="#0f0" stroke-width="2">`]) assert.ok(text.includes(part), part);
  // What is not inherited would do something to the holder itself.
  for (const bad of [`<clipPath id="c" clip-path="url(#d)"/>`, `<linearGradient id="g" transform="scale(2)"/>`, `<defs opacity="0.5"/>`, `<defs filter="url(#a)"/>`]) assert.equal(whyOf(svg(good + bad)), "not-allowed", bad);
});

test("transform-origin becomes the same turn around that point", () => {
  const turned = (origin, box) => /<rect[^>]* transform="([^"]*)"/.exec(at(`<rect width="9" height="9" transform="rotate(9)" transform-origin="${origin}"/>${good}`, 0, box))[1];
  const around = (x, y) => `translate(${x} ${y}) rotate(9) translate(${-x} ${-y})`;
  for (const [origin, x, y] of [["50 88", 50, 88], ["5px -1.5", 5, -1.5], ["10% 100%", 20, 50], ["50", 50, 25], ["top", 100, 0], ["RIGHT", 200, 25], ["center", 100, 25], ["bottom left", 0, 50], ["center left", 0, 25], ["left 7", 0, 7], ["3 bottom", 3, 50]])
    assert.equal(turned(origin, "0 0 200 50"), around(x, y), origin);
  for (const bad of ["50,88", "1em 2", "1 2 3", "top 5", "5 left", "left left", "calc(1px) 2", "url(#a)", "inherit", "", "5000 1", "1 2 3 4"]) assert.equal(whyOf(svg(`<g transform="scale(2)" transform-origin="${bad}">${good}</g>`)), "not-allowed", bad);
  assert.deepEqual(read(`<g transform-origin="5 5">${good}</g>`), read(`<g>${good}</g>`), "nothing to turn");
});

test("an animated transform turns around its element's origin too", () => {
  const turn = (more = "") => `<animateTransform attributeName="transform" type="scale" values="1;3" dur="1s"${more}/>`;
  const shape = (more) => `<rect width="9" height="9" fill="#f00" transform="rotate(9)" transform-origin="50 20">${turn(more)}<animate attributeName="width" values="1;3" dur="1s"/></rect>`;
  const wrapped = (inside) => `<g transform="translate(50 20)"><g transform="${inside}"><rect width="2" height="9" fill="#f00" transform="translate(-50 -20)"></rect></g></g>`;
  assert.ok(at(shape(""), 0.5).includes(wrapped("scale(2 2)")));
  assert.ok(at(shape(` additive="sum"`), 0.5).includes(wrapped("rotate(9) scale(2 2)")));
  assert.match(moving(read(shape(""))), /<g transform="translate\(50 20\)"><g transform="rotate\(9\)"><animateTransform [^>]*><\/animateTransform><rect [^>]* transform="translate\(-50 -20\)"><animate /);
  assert.equal(whyOf(svg(`<clipPath id="c">${shape("")}</clipPath>${good}`)), "not-allowed", "a clip holds no groups");
  assert.equal(whyOf(svg(shape("").repeat(MAX_SHAPES / 2))), "too-big", "the groups count as shapes");
  assert.equal(whyOf(svg(good).replace("viewBox", `transform-origin="1 1" viewBox`)), "not-allowed", "the root has a box of its own");
});

test("a path is drawn up to its first error, and a movement whose keySplines are in error does nothing", () => {
  assert.match(at(`<path d="M0 0L5 5; M9 9"/>${good}`), /<path d="M0 0L5 5">/);
  assert.match(at(`<path d="M0 0L5 5 foo" dur="1s" repeatCount="indefinite" values="1;2"/>${good}`), /<path d="M0 0L5 5">/);
  for (const bad of ["foo", "", "L5 5", "M9999 0;"]) assert.equal(whyOf(svg(`<path d="${bad}"/>${good}`)), "not-allowed", bad);
  const eased = (splines, values = "1;2;3") => `<rect width="7"><animate attributeName="width" values="${values}" dur="1s" calcMode="spline" ${splines}/></rect>${good}`;
  for (const bad of ["0 0 1 1", "0 0 1 1;0 0 1 1;0 0 1 1", "0 0 1 1;0 0 2 1"]) assert.match(at(eased(`keySplines="${bad}"`), 0.5), /<rect width="7">/, bad);
  assert.match(at(eased(`keySplines="0,0,1,1; 0 0 1 1;"`), 0.5), /<rect width="2">/);
  // Browsers do not agree about these.
  for (const bad of ["", `keySplines="0 0 1 1 0 0 1 1"`, `keySplines="a"`]) assert.equal(whyOf(svg(eased(bad))), "not-allowed", bad);
  assert.equal(whyOf(svg(eased(`keySplines="0 0 1 1"`, "4"))), "not-allowed", "one value and a spline");
});

test("nothing dangerous comes in by any of these ways", () => {
  const evil = ["url(//evil.example/#a)", "url(#a)", "url(&#104;ttps://evil.example)", "javascript:alert(1)", "//evil.example", "image-set(x)", "u\\72l(x)", "&lt;script&gt;", "&quot; onload=&quot;x", "expression(x)", "@import x"];
  const ways = {
    "a look with a bad value": (v) => `<circle fill="#silver ${v}"/>`, "a number with a bad value": (v) => `<circle stroke-width="3; ${v}"/>`, "a word with a bad value": (v) => `<circle stroke-linecap="round; ${v}"/>`,
    "a font with a bad value": (v) => `<text font-family="Arial; ${v}">x</text>`, "a path after its error": (v) => `<path d="M0 0L5 5; ${v}"/>`,
    "an origin": (v) => `<g transform="scale(2)" transform-origin="50 ${v}"/>`, "an origin with nothing to turn": (v) => `<g transform-origin="${v}"/>`,
    "a look on an animation": (v) => BEAT.replace("<animate ", `<animate stroke-width="${v}" `), "an origin on an animation": (v) => BEAT.replace("<animate ", `<animate transform-origin="${v}" `),
    "a time on a shape": (v) => `<path d="M0 0" values="${v}"/>`, "an inherited look on a gradient": (v) => `<linearGradient id="g" color="${v}"/>`, "an inherited look on a clip": (v) => `<clipPath id="g" fill="#x ${v}"/>`,
    "splines in error": (v) => `<rect width="7"><animate attributeName="width" values="1;2;3" dur="1s" calcMode="spline" keySplines="0 0 1 1;${v}"/></rect>`,
  };
  for (const [way, code] of Object.entries(ways)) for (const v of evil) {
    const inner = code(v), text = svg(inner.startsWith("<animate") ? `<circle>${inner}</circle>${good}` : good + inner);
    assert.equal(whyOf(text), way === "an inherited look on a gradient" && v === "url(#a)" ? "taken" : "not-allowed", `${way}: ${v}`);
  }
  // An animation that is left out is read whole all the same.
  const idle = (more) => svg(`<rect width="7"><animate attributeName="width" values="1;2;3" dur="1s" calcMode="spline" keySplines="0 0 1 1" ${more}/></rect>${good}`);
  assert.equal(whyOf(idle("")), "taken");
  for (const more of [`onbegin="alert(1)"`, `href="#a"`, `xlink:href="//evil.example"`, `style="x"`, `filter="url(#a)"`, `begin="a.click"`]) {
    assert.equal(whyOf(idle(more)), "not-allowed", more);
    if (!more.startsWith("begin")) assert.equal(whyOf(svg(`<path d="M0 0;" fill="#silver" dur="1s" ${more}/>${good}`)), "not-allowed", more);
  }
  assert.equal(whyOf(svg(`<circle>${BEAT.replace("/>", ` stroke-width="1"><script>alert(1)</script></animate>`)}</circle>`)), "not-allowed");
});
