// What is let into the pack, and that it moves. A sticker is a stranger's code that ends up on the main page.
import test from "node:test";
import assert from "node:assert/strict";
import { film, FRAMES, moving, pictureOf, still } from "../public/sticker-film.js";
import { MAX_BYTES, MAX_MOVES, MAX_SHAPES, readSticker } from "../server/sticker-check.mjs";
import { drawDemo } from "../server/sticker-demo.mjs";
import { STICKER_RULES } from "../server/sticker-rules.mjs";

const SPIN = `<animateTransform attributeName="transform" type="rotate" values="0 50 50;360 50 50" dur="1s" repeatCount="indefinite"/>`;
const svg = (inner, root = "") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"${root}>${inner}</svg>`;
const good = `<g>${SPIN}<circle cx="50" cy="50" r="40" fill="#f00"/></g>`;
const whyOf = (text) => { try { readSticker(text); return "taken"; } catch (e) { return e.why ?? `threw ${e.message}`; } };

test("a drawing is found among other words, and everything that only describes it is left out", () => {
  const art = readSticker(`Here you go:\n\`\`\`svg\n${svg(`<title>x</title><!-- a wheel -->${good}`, ` width="100" height="100" class="a" role="img"`)}\n\`\`\``);
  assert.deepEqual([art.box, art.loop], [[0, 0, 100, 100], 1]);
  assert.equal(/title|wheel|class|role/.test(JSON.stringify(art)), false);
});

test("nothing that could run, load or listen gets in", () => {
  const attacks = {
    script: svg(`${good}<script>alert(1)</script>`),
    "script in another case": svg(`${good}<SCRIPT>alert(1)</SCRIPT>`),
    "script with a prefix": svg(`${good}<svg:script>alert(1)</svg:script>`),
    "event on the root": svg(good, ` onload="alert(1)"`),
    "event on a shape": svg(`${good}<rect x="1" y="1" width="9" height="9" onclick="alert(1)"/>`),
    "event in another case": svg(`${good}<rect width="9" height="9" OnBegin="alert(1)"/>`),
    "event on an animation": svg(`<circle r="4"><animate attributeName="r" values="1;9" dur="1s" onbegin="alert(1)"/></circle>`),
    foreignObject: svg(`${good}<foreignObject width="9" height="9"><b>x</b></foreignObject>`),
    "a page inside": svg(`${good}<iframe src="https://evil.example"/>`),
    image: svg(`${good}<image href="https://evil.example/x.png" width="9" height="9"/>`),
    use: svg(`${good}<use href="#a"/>`), "use elsewhere": svg(`${good}<use xlink:href="https://evil.example/#a"/>`),
    link: svg(`<a href="javascript:alert(1)">${good}</a>`),
    "a gradient elsewhere": svg(`<defs><linearGradient id="a" href="https://evil.example/#b"/></defs>${good}`),
    "a gradient elsewhere, old way": svg(`<defs><linearGradient id="a" xlink:href="//evil.example/#b"/></defs>${good}`),
    "fill elsewhere": svg(`${good}<circle r="9" fill="url(https://evil.example/x#a)"/>`),
    "fill elsewhere, hidden": svg(`${good}<circle r="9" fill="url(&#104;ttps://evil.example/#a)"/>`),
    "fill elsewhere, after a color": svg(`${good}<circle r="9" fill="red url(//evil.example/#a)"/>`),
    "clip elsewhere": svg(`${good}<circle r="9" clip-path="url(data:image/svg+xml,x#a)"/>`),
    "a style": svg(`${good}<style>@import "https://evil.example"</style>`),
    "a style attribute": svg(`${good}<circle r="9" style="fill:url(//evil.example)"/>`),
    filter: svg(`${good}<filter id="a"><feImage href="//evil.example"/></filter>`), "filter used": svg(`${good}<circle r="9" filter="url(#a)"/>`),
    mask: svg(`${good}<mask id="a"/>`), pattern: svg(`${good}<pattern id="a"/>`), "a nested svg": svg(svg(good)),
    "changing an address": svg(`<g><animate attributeName="href" values="#a;https://evil.example" dur="1s"/></g>`),
    "changing an address, old way": svg(`<g><animate attributeName="xlink:href" values="a;b" dur="1s"/></g>`),
    "changing an event": svg(`<circle r="9"><animate attributeName="onclick" values="a;b" dur="1s"/></circle>`),
    "an address among the values": svg(`<circle r="9"><animate attributeName="fill" values="#fff;url(//evil.example)" dur="1s"/></circle>`),
    set: svg(`<circle r="9"><set attributeName="fill" to="url(//evil.example)"/></circle>`),
    animateMotion: svg(`<circle r="9"><animateMotion path="M0 0L9 9" dur="1s"/></circle>`),
    "an animation that waits for another": svg(`<circle r="9"><animate attributeName="r" values="1;9" dur="1s" begin="x.click"/></circle>`),
    doctype: `<!DOCTYPE svg PUBLIC "x" "http://evil.example/x.dtd">${svg(good)}`,
    "an entity": `<!DOCTYPE svg [<!ENTITY a "boom">]>${svg(`<text>&a;</text>${good}`)}`,
    "an entity of nobody": svg(`<text>&a;</text>${good}`), "an entity without an end": svg(`<text>&amp</text><text>&lol</text>${good}`),
    "a null": svg(`<text>&#0;</text>${good}`), "half a character": svg(`<text>&#xD800;</text>${good}`),
    "a doctype inside": svg(`<!DOCTYPE svg>${good}`), CDATA: svg(`<text><![CDATA[<script>]]></text>${good}`), "an instruction": svg(`<?xml-stylesheet href="//evil.example"?>${good}`),
    "another language": `<svg xmlns="http://www.w3.org/1999/xhtml" viewBox="0 0 9 9">${good}</svg>`, "another language inside": svg(`<g xmlns="http://www.w3.org/1999/xhtml">${good}</g>`),
    "a name every object has": svg(`<constructor>${good}</constructor>`), "an attribute every object has": svg(`<g __proto__="x">${good}</g>`),
  };
  for (const [name, text] of Object.entries(attacks)) assert.equal(whyOf(text), "not-allowed", name);
});

test("a name that SVG does not have is left out, as browsers do, and one that means something is refused", () => {
  const odd = svg(good.replace("<circle ", `<circle center="50 50" strokeWidth="3" inkscape:label="x" `).replace("<animateTransform ", `<animateTransform center="50" `));
  assert.deepEqual(readSticker(odd), readSticker(svg(good)));
  for (const name of ["style", "filter", "mask", "transform-origin", "marker-end", "mix-blend-mode", "pathLength", "tabindex", "src", "href", "xlink:href", "evil:href", "xml:base", "onload", "ONLOAD", "onmadeup", "__proto__"]) assert.equal(whyOf(svg(good.replace("<circle ", `<circle ${name}="#a" `))), "not-allowed", name);
  for (const name of ["accumulate", "by", "end", "href", "onend"]) assert.equal(whyOf(svg(good.replace("<animateTransform ", `<animateTransform ${name}="1" `))), "not-allowed", `${name} on an animation`);
});

test("what is no drawing is told apart from one that is not allowed", () => {
  assert.equal(whyOf("I would rather not."), "declined");
  for (const text of ["<svg", svg("<g>"), svg("<g></b>"), svg(`<circle r=4 />`), svg(`<circle r="4" r="5"/>`), svg("words"), svg("a < b"), `<svg viewBox="0 0 9 9"/></svg>`, `<svgx></svgx></svg>`]) assert.equal(whyOf(text), "unreadable", text);
  for (const box of ["", ` viewBox="0 0 0 9"`, ` viewBox="0 0 9"`, ` viewBox="0 0 99999 9"`]) assert.equal(whyOf(`<svg${box}>${good}</svg>`), "not-allowed", box);
});

test("size, number and time have an end", () => {
  assert.equal(whyOf(svg(good + `<circle r="1"/>`.repeat(MAX_SHAPES))), "too-big");
  assert.equal(whyOf(svg(`${good}<path d="M0 0${"L1 1".repeat(MAX_BYTES / 4)}"/>`)), "too-big");
  assert.equal(whyOf(svg(`<g>${SPIN.replace(" repeatCount=\"indefinite\"", "").repeat(MAX_MOVES + 1)}</g>`)), "too-big");
  assert.equal(whyOf(svg(`${"<g>".repeat(20)}${good}${"</g>".repeat(20)}`)), "too-big");
  assert.equal(whyOf(svg(`${good}<text>${"x".repeat(100)}</text>`)), "too-big");
  assert.equal(whyOf(svg(`<circle><animate attributeName="r" values="${"1;2;".repeat(20)}" dur="1s"/></circle>`)), "too-big");
  for (const bad of [`r="1e9"`, `r="99999"`, `r="NaN"`, `r="calc(1px)"`, `stroke-dasharray="0"`, `stroke-dasharray="-1 9"`, `stroke-dasharray="0.0001"`, `transform="rotate(9) url(x)"`, `transform="scale(1e8)"`]) assert.equal(whyOf(svg(`${good}<circle ${bad}/>`)), "not-allowed", bad);
  for (const dur of ["60s", "0s", "0.01s", "indefinite", "", "-1s"]) assert.equal(whyOf(svg(good.replace(`dur="1s"`, `dur="${dur}"`))), "not-allowed", dur);
  for (const bad of [`keyTimes="0;0.5"`, `keyTimes="0.2;1"`, `keyTimes="1;0"`, `calcMode="spline"`, `calcMode="x"`, `additive="x"`]) assert.equal(whyOf(svg(good.replace("dur=", `${bad} dur=`))), "not-allowed", bad);
  assert.equal(whyOf(svg(good.replace("dur=", `calcMode="spline" keySplines="0 0 2 1" dur=`))), "still", "a browser drops the only movement there is");
  const began = performance.now();
  for (const text of [svg(`<circle r="${"1".repeat(7000)}!"/>`), svg(`<path d="M${"1 ".repeat(3500)}!"/>`), svg(`<g transform="${"scale(1)".repeat(800)}!"/>`), `<svg ${"a ".repeat(3500)}</svg>`, svg("<!--".repeat(1500)), svg(`<g ${"a=\"\" ".repeat(1000)}!`)]) assert.notEqual(whyOf(text), "taken");
  assert.ok(performance.now() - began < 1000, "no text keeps the server busy");
});

test("a drawing that stands still is refused", () => {
  assert.equal(whyOf(svg(`<circle r="4"/>`)), "still");
  assert.equal(whyOf(svg(`<circle r="4"><animate attributeName="r" values="4;4;4" dur="1s"/></circle>`)), "still");
});

test("every moment is a picture of its own in which nothing moves by itself, and the round closes", () => {
  const art = readSticker(svg(good)), pictures = film(art, 128);
  assert.equal(pictures.length, FRAMES);
  assert.equal(new Set(pictures).size, FRAMES, "no two alike");
  assert.ok(pictures.every((p) => !p.includes("<animate")));
  assert.match(still(art, 0), /transform="rotate\(0 50 50\)"/);
  assert.match(still(art, 0.25), /transform="rotate\(90 50 50\)"/);
  assert.equal(still(art, 1), still(art, 0));
  assert.match(moving(art), /<animateTransform attributeName="transform" type="rotate" additive="replace" values="0 50 50;360 50 50"[^>]* repeatCount="indefinite">/);
});

const at = (shape, t) => still(readSticker(svg(shape)), t);
test("the pictures follow the rules by which browsers animate", () => {
  const circle = (attrs, more = "") => `<circle r="4"${more}><animate dur="1s" ${attrs}/></circle>`;
  assert.match(at(circle(`attributeName="r" values="0;10;0"`), 0.25), / r="5"/);
  assert.match(at(circle(`attributeName="r" values="0;10;0" keyTimes="0;0.2;1"`), 0.1), / r="5"/);
  assert.match(at(circle(`attributeName="r" values="1;2" calcMode="discrete"`), 0.49), / r="1"/);
  assert.match(at(circle(`attributeName="r" values="1;2" calcMode="discrete"`), 0.5), / r="2"/);
  assert.match(at(circle(`attributeName="r" values="0;10" calcMode="spline" keySplines="0.5 0 0.5 1"`), 0.5), / r="5"/);
  assert.match(at(circle(`attributeName="r" values="0;10" calcMode="spline" keySplines="0.5 0 0.5 1"`), 0.1), / r="0\.\d+"/);
  assert.match(at(circle(`attributeName="r" to="8"`), 0.5), / r="6"/, "from its own value");
  assert.match(at(circle(`attributeName="r" values="0;10" begin="-0.5s"`), 0), / r="5"/);
  assert.match(at(circle(`attributeName="r" values="0;10" begin="250ms"`), 0.5), / r="2.5"/);
  assert.match(at(circle(`attributeName="fill" values="#000;#ff8000"`), 0.5), / fill="rgb\(128,64,0\)"/);
  assert.match(at(`<path d="M0 0"><animate attributeName="d" values="M0 0L10-10;M10,0 L20 10" dur="1s"/></path>`, 0.5), / d="M5 0L15 0"/);
  assert.match(at(`<g transform="translate(5 5)"><animateTransform attributeName="transform" type="scale" values="1;3" dur="1s" additive="sum"/><circle r="4"/></g>`, 0.5), /transform="translate\(5 5\) scale\(2 2\)"/);
  assert.match(at(`<g transform="translate(5 5)"><animateTransform attributeName="transform" type="translate" values="1;3" dur="1s"/><circle r="4"/></g>`, 0.5), /transform="translate\(2 0\)"/);
});

test("a stranger's words stay words", () => {
  const art = readSticker(svg(`${good}<text font-family="Arial, 'x'">&lt;script&gt; &amp; &#x2764; ' "</text>`));
  for (const text of [still(art, 0), moving(art)]) {
    assert.equal(/<script/.test(text), false);
    assert.ok(text.includes("&#60;script&#62; &#38; \u2764 '"));
  }
  assert.match(pictureOf(still(art, 0)), /^data:image\/svg\+xml,[\w.!~*'()%-]+$/);
});

test("the demo's sticker passes, and the model is told of every element that may be used", async () => {
  let text = "";
  for await (const part of drawDemo({ prompt: "cat", pace: 0 })) text += part;
  assert.equal(whyOf(text), "taken");
  for (const tag of "g defs path circle ellipse rect line polyline polygon text clipPath linearGradient radialGradient stop animate animateTransform".split(" ")) assert.match(STICKER_RULES, new RegExp(`\\b${tag}\\b`));
});
