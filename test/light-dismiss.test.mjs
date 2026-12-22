// A click outside a dialog closes it, also in a browser that does not know `closedby`.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { closeOutside } from "../public/light-dismiss.js";
import { El } from "./fake-dom.mjs";

// A dialog of 200 x 100 at (100, 100). `on` is the element an event goes to: the dialog itself, too, for whatever lies on its backdrop.
function setup(props = {}) {
  const box = Object.assign(new El("dialog"), props), field = new El("input");
  let closed = 0;
  box.append(field);
  box.getBoundingClientRect = () => ({ left: 100, top: 100, right: 300, bottom: 200, width: 200, height: 100 });
  box.addEventListener("close", () => closed++);
  closeOutside(box);
  box.showModal();
  const send = (type, x, y, on = box) => {
    const e = Object.assign(new Event(type), { clientX: x, clientY: y });
    Object.defineProperty(e, "target", { value: on });
    box.dispatchEvent(e);
  };
  return { box, field, send, closed: () => closed };
}
const OUT = [20, 20], IN = [150, 150], PADDING = [101, 101];

test("a click outside closes the dialog, once", () => {
  const { box, send, closed } = setup();
  send("pointerdown", ...OUT); send("click", ...OUT);
  assert.deepEqual([box.open, closed()], [false, 1]);
});

test("a click inside, on its padding or on something in it, does not", () => {
  const { box, field, send } = setup();
  for (const [at, on] of [[PADDING, box], [IN, box], [IN, field]]) { send("pointerdown", ...at, on); send("click", ...at, on); }
  send("pointerdown", ...OUT); send("click", 0, 0, field); // Enter in a form is a click on its button, at no place.
  assert.equal(box.open, true);
});

test("a drag across the edge does not, in either direction: the browser says the click was on the dialog", () => {
  const { box, field, send } = setup();
  send("pointerdown", ...IN, field); send("click", ...OUT);
  send("pointerdown", ...PADDING); send("click", ...OUT);
  send("pointerdown", ...OUT); send("click", ...PADDING);
  assert.equal(box.open, true);
});

test("a browser that knows `closedby` is left alone", () => {
  const { box, send } = setup({ closedBy: "any" });
  send("pointerdown", ...OUT); send("click", ...OUT);
  assert.equal(box.open, true);
});

test("every dialog that asks for it gets it", async () => {
  const read = (name) => readFile(new URL(`../public/${name}`, import.meta.url), "utf8");
  const asked = [...(await read("index.html")).matchAll(/<dialog id="([\w-]+)" closedby="any"/g)].map(([, id]) => id);
  assert.deepEqual(asked, ["panel", "works"]);
  for (const id of asked) assert.ok((await read(`${id}.js`)).includes(`closeOutside($("${id}"))`), id);
});
