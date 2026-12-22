import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { EDGE, fitOf, LIST } from "../public/view.js";

const read = (name) => readFile(new URL(`../public/${name}`, import.meta.url), "utf8");

test("beside the open list the whole page still fits, at every desktop width", () => {
  for (const width of [900, 1280, 1440, 2560]) {
    const fit = fitOf(width);
    assert.ok(fit > 0.6 && fit < 1);
    assert.ok(Math.abs(EDGE + width * fit + LIST - width) < 1e-6);
  }
});

test("everything placed by a piece's box shrinks together, and the controls do not", async () => {
  const html = await read("index.html");
  const view = html.slice(html.indexOf(`<div id="view">`), html.indexOf("<header>"));
  for (const id of ["stage", "fx", "hello", "spots", "cut", "split"]) assert.ok(view.includes(`id="${id}"`), id);
  for (const id of ["ask", "duels", "time", "feed", "panel"]) assert.equal(view.includes(`id="${id}"`), false, id);
  const opened = view.match(/<(div|p)\b/g).length, closed = view.match(/<\/(div|p)>/g).length;
  assert.equal(opened, closed, "the view ends before the header");
});

test("the list changes the view's scale and never its size", async () => {
  const css = await read("style.css");
  const rules = [...css.matchAll(/([^{}]*#view[^{}]*)\{([^}]*)\}/g)].map(([, selector, body]) => [selector.trim(), body]);
  const open = rules.filter(([selector]) => selector.includes("[open]"));
  assert.equal(open.length, 1);
  assert.match(open[0][1], /scale:var\(--fit\)/);
  assert.equal(/width|height|inset|left|right/.test(open[0][1]), false);
  assert.match(open[0][1], /translate:var\(--edge\)/);
  assert.ok(rules.some(([selector, body]) => selector === "[dir=rtl] #view" && /transform-origin:100% 50%/.test(body)));
  assert.match(css, /body:has\(#feed\[open\]\)\{background:[^}]*var\(--ink\)/, "the backdrop is as dark as the controls");
});

test("a prompt beside a change is cut after whole lines", async () => {
  const [, body] = (await read("style.css")).match(/\n\.tag\{([^}]*)\}/);
  assert.match(body, /-webkit-line-clamp:2/);
  // Overflow shows in the padding, so a third line would peep out there. A border hides it.
  assert.match(body, /padding:0 14px;border:solid var\(--ink\);border-width:9px 0/);
});

test("in the header of a phone a short label is in the middle, in every engine", async () => {
  const [, body] = (await read("style.css")).match(/\nheader :is\(#cut-off,#room\)\{([^}]*)\}/);
  assert.match(body, /-webkit-line-clamp:3/);
  // WebKit centers clamped lines with the first, and only in a box of a set height. Chromium and Firefox do it with the second.
  for (const part of ["-webkit-box-pack:center", "align-content:center", "height:44px"]) assert.ok(body.split(";").includes(part), part);
});

test("the button of a bar above the prompt is as many rows high as there are texts beside it", async () => {
  const css = await read("style.css"), has = (rule) => assert.ok(css.includes(`\n${rule}`), rule);
  // A row without text gets a share of the button's height, so the text would sit above the middle.
  has("#again button,#held button{grid-area:1/2;");
  has("#again small:empty{display:none}");
  has("#again:has(em,small:not(:empty)) button{grid-row:1/span 2}");
  has("#again:has(em+small:not(:empty)) button{grid-row:1/span 3}");
  has("#taken .back{grid-area:1/2/3;");
  has("#taken li:not(:has(q)) .back{grid-row:1}");
});

test("on a phone the header is one bar of a fixed height, and all that is drawn on the page starts below it", async () => {
  const css = await read("style.css");
  const phone = css.match(/\n@media \(max-width:600px\)\{\n:root\{--bar:[^\n]*\n[\s\S]*?\n\}/)?.[0] ?? "";
  assert.match(phone, /\nheader\{[^}]*height:var\(--bar\)[^}]*flex-wrap:nowrap/);
  assert.match(css, /\n#view\{[^}]*inset:var\(--bar,0px\) 0 0;/);
  assert.match(css, /\n\.trial\{[^}]*inset:var\(--bar,0px\) 0 0;[^}]*height:calc\(100% - var\(--bar,0px\)\)/, "a change is tried at the size it will have");
  assert.equal(css.split("--bar:").length, 2, "nowhere else, so nothing changes in a wider window");
});

test("what is drawn over the page is measured on its own canvas: the page can be lower than the window", async () => {
  for (const name of ["fx.js", "reaction-sky.js"]) assert.equal(/inner(Width|Height)/.test(await read(name)), false, name);
});
