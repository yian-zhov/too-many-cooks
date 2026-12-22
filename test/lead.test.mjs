// What the main page tells the guard of the stage: the beginning of a key that was typed here just before the keyboard went there.
import test from "node:test";
import assert from "node:assert/strict";
import { createLead } from "../public/lead.js";

function setup() {
  const page = new EventTarget(), frame = {}, document = { activeElement: null }, told = [], due = [];
  let now = 0;
  createLead({ page, document, frame: () => frame, tell: (m) => told.push(m), now: () => now, later: (fn) => due.push(fn) });
  const press = (key, own) => page.dispatchEvent(Object.assign(new Event("keydown"), { key, ctrlKey: false, metaKey: false, altKey: false, ...own }));
  return {
    told, press, type: (text) => { for (const key of text) press(key); }, wait: (ms) => { now += ms; },
    leave(to = frame) { document.activeElement = to; page.dispatchEvent(new Event("blur")); due.splice(0).forEach((fn) => fn()); },
    back() { document.activeElement = null; },
  };
}

test("only the beginning of a key is told, and never a letter after it", () => {
  for (const [typed, ...lead] of [["s", "", "s"], ["sk", "", "sk"], ["sk-", "sk-", ""], ["sk-0f1e", "sk-", ""], ["A", "", "A"], ["AIz", "", "AIz"], ["AIzaFak", "AIza", ""], ["AQ", "", "AQ"], ["AQ.Ab8", "AQ.", ""], ["wasd s", "", "s"], ["wws", "", "s"], ["", "", ""], ["hello", "", ""], ["secret word", "", ""], ["0f1e", "", ""],
    ["sk-0f1e2dsk", "sk-", "sk"], ["AIzaFakeA", "AIza", "A"], ["AIzaFakesk-0", "sk-", ""]]) {
    const { told, type, leave } = setup();
    type(typed);
    leave();
    assert.deepEqual([typed, told], [typed, [{ lead }]]);
  }
});

test("a letter that still comes here after the keyboard has left is told as well", () => {
  const { told, type, leave } = setup();
  leave();
  type("sk");
  assert.deepEqual(told, [{ lead: ["", ""] }, { lead: ["", "s"] }, { lead: ["", "sk"] }]);
});

test("what was typed some time ago, or with Ctrl, or before the focus went elsewhere, is no beginning", () => {
  const old = setup();
  old.type("sk-");
  old.wait(3000);
  old.leave();
  assert.deepEqual(old.told, [{ lead: ["", ""] }]);
  const keys = setup();
  keys.press("s", { ctrlKey: true });
  keys.press("Shift");
  keys.leave();
  assert.deepEqual(keys.told, [{ lead: ["", ""] }]);
  const other = setup();
  other.type("s");
  other.leave({});
  assert.deepEqual(other.told, []);
  const slow = setup();
  slow.type("s");
  slow.wait(3000);
  slow.type("k");
  slow.leave();
  assert.deepEqual(slow.told, [{ lead: ["", ""] }]);
});
