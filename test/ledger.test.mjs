// What a page writes down before a script runs, for the page after it: which one was running when the page went without a word.
import test from "node:test";
import assert from "node:assert/strict";
import { createHeld } from "../public/held.js";
import { createLedger, STUCK_MS } from "../public/ledger.js";

const box = () => { const it = { getItem: (k) => (Object.hasOwn(it, k) ? it[k] : null), setItem(k, v) { it[k] = String(v); }, removeItem(k) { delete it[k]; } }; for (const k of Object.keys(it)) Object.defineProperty(it, k, { enumerable: false }); return it; };
const HOUR = 3_600_000;
function browser() {
  let at = 1_000_000, ids = 0;
  const storage = box();
  return {
    storage, pass: (ms) => { at += ms; }, now: () => at,
    tab() {
      const session = box();
      return { session, open: (hidden = false) => createLedger({ storage, session, now: () => at, id: `t${++ids}`, hidden }) };
    },
  };
}

test("a page that stood still in a turn names that script to the next one, once", () => {
  const b = browser(), tab = b.tab(), page = tab.open();
  page.begin("ok"); page.end(); page.begin("bomb");
  b.pass(20_000);
  assert.deepEqual(tab.open().left, { stuck: [{ run: "bomb", tab: "t1", ms: 20_000 }], silent: null });
  assert.deepEqual(tab.open().left.stuck, []);
});

test("another tab finds it too, but not what a tab that lives is doing right now", () => {
  const b = browser(), page = b.tab().open();
  page.begin("bomb");
  b.pass(STUCK_MS - 1);
  assert.deepEqual(b.tab().open().left, { stuck: [], silent: null });
  page.end(); page.begin("bomb");
  b.pass(STUCK_MS);
  assert.deepEqual(b.tab().open().left.stuck.map((s) => s.run), ["bomb"]);
});

test("a tab that is loaded again at once was not alive, however short it was", () => {
  const b = browser(), tab = b.tab();
  tab.open().begin("bomb");
  b.pass(800);
  assert.deepEqual(tab.open().left.stuck, [{ run: "bomb", tab: "t1", ms: 800 }]);
});

test("a page that is left, hidden or put to sleep leaves nothing behind", () => {
  for (const go of [(p) => p.leave(), (p) => p.show(false)]) {
    const b = browser(), tab = b.tab(), page = tab.open();
    page.begin("game");
    go(page);
    page.begin("clock"); // Timers go on in a tab nobody sees.
    b.pass(9 * HOUR);
    assert.deepEqual(tab.open().left, { stuck: [], silent: null });
  }
  const b = browser(), tab = b.tab(), page = tab.open(true);
  page.begin("bomb");
  page.show(true);
  b.pass(9000);
  assert.deepEqual(tab.open().left.stuck.map((s) => [s.run, s.ms]), [["bomb", 9000]], "from when it could be seen");
});

test("a page that went without a word and without a turn says only that, and which script had started last", () => {
  const b = browser(), tab = b.tab(), page = tab.open();
  page.stage({ careful: false, newest: "clock" });
  b.pass(9000);
  assert.deepEqual(tab.open().left, { stuck: [], silent: { careful: false, newest: "clock" } });
  assert.deepEqual(b.tab().open().left.silent, null, "told once");
});

test("whoever closes a tab that stands still and opens another one is told as well, but not of a tab that lives, is hidden or was left", () => {
  const b = browser(), page = b.tab().open();
  page.stage({ careful: true, newest: "clock" });
  for (let i = 0; i < 20; i++) { b.pass(500); page.alive(); }
  assert.equal(b.tab().open().left.silent, null, "it lives");
  b.pass(STUCK_MS);
  assert.deepEqual([b.tab().open().left.silent, b.tab().open().left.silent], [{ careful: true, newest: "clock" }, null]);
  for (const go of [(p) => p.leave(), (p) => p.show(false)]) {
    const left = b.tab().open();
    left.stage({ careful: false, newest: "clock" });
    go(left);
    left.alive();
    b.pass(9000);
    assert.equal(b.tab().open().left.silent, null);
  }
  const old = b.tab().open();
  old.stage({ careful: false, newest: "clock" });
  b.pass(HOUR);
  assert.equal(b.tab().open().left.silent, null, "a browser that was ended long ago");
  assert.deepEqual(Object.keys(b.storage), []);
});

// Firefox ends the script when such a page is left, and only then tells the page that it is.
test("a page that stood still until the moment it is left keeps what it wrote", () => {
  const FIRST = { nothing() {}, "a timer": (p) => p.alive(), "the end of the turn": (p) => p.end(), both(p) { p.end(); p.alive(); } }; // What still runs before that.
  for (const first of Object.values(FIRST)) for (const inTurn of [true, false]) for (const next of ["same", "new"]) {
    const b = browser(), tab = b.tab(), page = tab.open();
    page.stage({ careful: false, newest: "clock" });
    if (inTurn) page.begin("bomb");
    page.alive();
    b.pass(9000);
    first(page);
    b.pass(3);
    page.leave(); page.show(false); page.end(); page.alive(); // As they come on the way out.
    const { stuck, silent } = (next === "same" ? tab : b.tab()).open().left;
    assert.deepEqual([stuck, silent], inTurn ? [[{ run: "bomb", tab: "t1", ms: 9003 }], null] : [[], { careful: false, newest: "clock" }]);
  }
});

test("a page that was only busy for a while, or that is seen again, leaves nothing behind", () => {
  const b = browser(), tab = b.tab(), page = tab.open();
  page.stage({ careful: false, newest: "clock" });
  page.begin("heavy");
  b.pass(2000);
  page.leave();
  assert.deepEqual(tab.open().left, { stuck: [], silent: null });
  const other = b.tab(), kept = other.open();
  kept.stage({ careful: false, newest: "clock" });
  kept.begin("slow");
  b.pass(9000);
  kept.show(false); // Another tab was picked meanwhile. The page goes on.
  kept.end(); kept.alive();
  b.pass(9000);
  assert.deepEqual(b.tab().open().left, { stuck: [], silent: null });
  const third = b.tab(), slow = third.open();
  slow.stage({ careful: false, newest: "clock" });
  slow.begin("slow");
  b.pass(4000);
  slow.end(); slow.alive();
  b.pass(1000);
  slow.leave();
  assert.deepEqual(third.open().left, { stuck: [], silent: null }, "it came to an end by itself");
});

test("a tab that stood still in a turn is told by that alone", () => {
  const b = browser(), page = b.tab().open();
  page.stage({ careful: false, newest: "clock" });
  page.begin("bomb");
  b.pass(9000);
  const { stuck, silent } = b.tab().open().left;
  assert.deepEqual([stuck.map((s) => s.run), silent], [["bomb"], null]);
});

test("a storage with something else in it does no harm", () => {
  const b = browser(), tab = b.tab();
  for (const [i, text] of ["", "{", "5", "[]", "[5,5]", "null"].entries()) { b.storage[`turn.x${i}`] = text; b.storage[`life.x${i}`] = text; }
  tab.session.life = "{";
  assert.deepEqual(tab.open().left, { stuck: [], silent: null });
  assert.deepEqual(Object.keys(b.storage), []);
});

test("a script is held back for a day in this browser, or until the visitor wants it again", () => {
  const b = browser(), open = () => createHeld({ storage: b.storage, now: b.now });
  const held = open();
  held.add("bomb"); held.add("other");
  assert.deepEqual([held.has("bomb"), open().has("bomb"), held.has("next version")], [true, true, false]);
  open().free(["bomb"]);
  assert.deepEqual([open().has("bomb"), open().has("other")], [false, true]);
  b.pass(25 * HOUR);
  assert.equal(open().has("other"), false);
  for (const text of ["{", "5", "[5]", "null"]) { b.storage.held = text; assert.equal(open().has("x"), false); }
});
