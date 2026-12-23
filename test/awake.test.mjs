// The screen stays on while this browser works. The lock is a stand-in: the browser takes it back when the page is hidden.
import test from "node:test";
import assert from "node:assert/strict";
import { createAwake } from "../public/awake.js";

const settle = () => new Promise(setImmediate);
function open({ request = async () => {} } = {}) {
  const document = Object.assign(new EventTarget(), { hidden: false }), locks = [];
  const wakeLock = { asked: 0, async request(kind) {
    assert.equal(kind, "screen");
    wakeLock.asked++;
    await request();
    const lock = { released: false, release() { lock.released = true; } };
    locks.push(lock);
    return lock;
  } };
  const show = (is) => { document.hidden = !is; if (!is) for (const lock of locks) lock.released = true; document.dispatchEvent(new Event("visibilitychange")); return settle(); };
  return { document, wakeLock, locks, show };
}

test("it holds one lock while there is work, and lets go after it", async () => {
  const { document, wakeLock, locks } = open(), awake = createAwake({ document, wakeLock });
  awake.keep(true); awake.keep(true); await settle(); awake.keep(true); await settle();
  assert.equal(wakeLock.asked, 1);
  assert.equal(locks[0].released, false);
  awake.keep(false);
  assert.equal(locks[0].released, true);
  awake.keep(true); await settle();
  assert.equal(wakeLock.asked, 2);
});

test("it asks again when the page is seen again, not while it is hidden, and not when the work is over", async () => {
  const { document, wakeLock, locks, show } = open(), awake = createAwake({ document, wakeLock });
  awake.keep(true); await settle();
  await show(false);
  assert.equal(wakeLock.asked, 1);
  await show(true);
  assert.equal(wakeLock.asked, 2);
  assert.equal(locks[1].released, false);
  awake.keep(false);
  await show(false); await show(true);
  assert.equal(wakeLock.asked, 2);
});

test("work that ends before the lock is there leaves none behind", async () => {
  let grant;
  const { document, wakeLock, locks } = open({ request: () => new Promise((resolve) => { grant = resolve; }) }), awake = createAwake({ document, wakeLock });
  awake.keep(true); awake.keep(false);
  grant(); await settle();
  assert.deepEqual(locks.map((lock) => lock.released), [true]);
});

test("a browser that refuses, or knows no such lock, changes nothing else", async (t) => {
  let isLow = true;
  const { document, wakeLock, locks, show } = open({ async request() { if (isLow) throw new Error("the battery is low"); } }), awake = createAwake({ document, wakeLock });
  awake.keep(true); await settle();
  assert.equal(locks.length, 0);
  isLow = false;
  await show(false); await show(true);
  assert.equal(locks.length, 1);
  const warned = t.mock.method(console, "warn", () => {});
  createAwake({ document, wakeLock: undefined }).keep(true);
  assert.equal(warned.mock.callCount(), 0);
});
