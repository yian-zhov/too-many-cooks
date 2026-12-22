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
