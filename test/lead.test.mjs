// What the main page tells the guard of the stage: the beginning of a key that was typed here just before the keyboard went there.
import test from "node:test";
import assert from "node:assert/strict";
import { createLead } from "../public/lead.js";
import { createGuard } from "../public/stage-guard.js";
import * as shape from "../public/key-shape.js";
import { inputs, openWindow } from "./fake-input.mjs";

function setup() {
  const page = new EventTarget(), told = [];
  let now = 0, frame = {};
  const lead = createLead({ page, frame: () => frame, tell: (m) => told.push(m), now: () => now });
  const press = (key, own) => page.dispatchEvent(Object.assign(new Event("keydown"), { key, ctrlKey: false, metaKey: false, altKey: false, ...own }));
  return {
    told, press, type: (text) => { for (const key of text) press(key); }, wait: (ms) => { now += ms; },
    click: () => page.dispatchEvent(new Event("pointerdown")), newStage: () => { frame = {}; },
    ask: (...from) => lead.asked(from.length ? from : [0, 0]), leads: () => told.map((m) => m.lead),
  };
}

test("only the beginning of a key is told, and never a letter after it", () => {
  for (const [typed, ...lead] of [["s", "", "s"], ["sk", "", "sk"], ["sk-", "sk-", ""], ["sk-0f1e", "sk-", ""], ["A", "", "A"], ["AIz", "", "AIz"], ["AIzaFak", "AIza", ""], ["AQ", "", "AQ"], ["AQ.Ab8", "AQ.", ""], ["wasd s", "", "s"], ["wws", "", "s"], ["", "", ""], ["hello", "", ""], ["secret word", "", ""], ["0f1e", "", ""],
    ["sk-0f1e2dsk", "sk-", "sk"], ["AIzaFakeA", "AIza", "A"], ["AIzaFakesk-0", "sk-", ""]]) {
    const { told, type, ask } = setup();
    type(typed);
    ask(4, 2);
    assert.deepEqual([typed, told], [typed, [{ lead, from: [4, 2] }]]);
  }
});

test("nothing is told while the visitor types here, only once the stage asks, and once for the same letters", () => {
  const { leads, type, ask } = setup();
  type("s");
  assert.deepEqual(leads(), []);
  ask();
  ask();
  ask();
  assert.deepEqual(leads(), [["", "s"]]);
  type("k"); // One more that was still on its way here.
  assert.deepEqual(leads().length, 1);
  ask();
  ask();
  assert.deepEqual(leads(), [["", "s"], ["", "sk"]]);
});

test("what was typed some time ago, or with Ctrl, is no beginning, and a visitor who was here again takes the old one back", () => {
  const old = setup();
  old.type("sk-");
  old.wait(3000);
  old.ask();
  assert.deepEqual(old.leads(), [["", ""]]);
  const keys = setup();
  keys.press("s", { ctrlKey: true });
  keys.press("Shift");
  keys.ask();
  assert.deepEqual(keys.leads(), [["", ""]]);
  const slow = setup();
  slow.type("s");
  slow.wait(3000);
  slow.type("k");
  slow.ask();
  assert.deepEqual(slow.leads(), [["", ""]]);
  const back = setup();
  back.type("sk-");
  back.ask();
  back.wait(3000);
  back.ask();
  assert.deepEqual(back.leads(), [["sk-", ""]], "a pause on the stage takes nothing back");
  back.click();
  back.ask();
  assert.deepEqual(back.leads(), [["sk-", ""], ["", ""]]);
});

test("a new stage is told as well", () => {
  const { leads, type, ask, newStage } = setup();
  type("s");
  ask();
  newStage();
  ask();
  assert.deepEqual(leads(), [["", "s"], ["", "s"]]);
});

// Both sides together, with the way between them. Firefox under Playwright gives the main page no "blur" and the stage not always a "focus", so neither is used.
test("a key is stopped without any event about the focus, however long the messages take", () => {
  const KEY = `sk-${"0f1e2d3c4b5a69788796a5b4c3d2e1f0"}`;
  for (const n of [1, 2, 3, 6]) for (const delay of [0, 1, 3, 40]) for (const click of [true, false]) {
    const page = new EventTarget(), { win, visitor } = openWindow(), box = new inputs.HTMLInputElement(), under = [], said = [];
    let steps = 0;
    const send = (fn) => under.push([steps + delay, fn]), arrive = (all) => { while (under.length && (all || under[0][0] <= steps)) under.shift()[1](); };
    const lead = createLead({ page, frame: () => win, tell: (m) => send(() => visitor.shellSays(m)), now: () => steps * 50 });
    createGuard({ win, find: shape.keyStartIn, findRun: shape.keyRunIn, say: (m) => (m.before ? send(() => lead.asked(m.before)) : said.push(m)) });
    for (const key of KEY.slice(0, n)) page.dispatchEvent(Object.assign(new Event("keydown"), { key }));
    if (click) visitor.clicks(box);
    for (const key of KEY.slice(n)) { arrive(); visitor.press(box, key); steps++; }
    arrive(true);
    assert.deepEqual([n, delay, click, said, box.typed], [n, delay, click, [{ secret: true }], ""]);
  }
});
