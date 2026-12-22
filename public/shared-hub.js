// The stage's end of the shared data: a copy of what the server has, and the `shared` object each script gets.
// The shell uses applyFrame too, to keep a copy for a rebuilt stage.
const MAX_WAITING = 100;
const NONE = new Map();

// Returns the rooms (piece -> key -> value) after one frame from the server, and which keys it touched.
// `rooms` names the only pieces that still have data, `keys` the only keys left in a piece, `set` holds new values.
export function applyFrame(rooms, { rooms: open, keys = {}, set = [] }) {
  const next = new Map(rooms), changed = new Map();
  const touch = (piece, key) => changed.set(`${piece}\n${key}`, [piece, key]);
  const keep = (piece, left) => {
    const room = next.get(piece) ?? NONE;
    for (const key of room.keys()) if (!left.has(key)) touch(piece, key);
    next.set(piece, new Map([...room].filter(([key]) => left.has(key))));
  };
  if (open) for (const piece of rooms.keys()) if (!open.includes(piece)) { keep(piece, new Set()); next.delete(piece); }
  for (const [piece, left] of Object.entries(keys)) keep(piece, new Set(left));
  for (const piece of new Set(set.map(([name]) => name))) next.set(piece, new Map(next.get(piece)));
  for (const [piece, key, value] of set) { next.get(piece).set(key, value); touch(piece, key); }
  return { rooms: next, changed: [...changed.values()] };
}

// The frame that turns one state of the rooms into another, or null if they are the same. Scripts then hear only of what differs.
export function difference(from, to) {
  const same = (piece, key, value) => from.get(piece)?.has(key) && JSON.stringify(from.get(piece).get(key)) === JSON.stringify(value);
  const set = [...to].flatMap(([piece, room]) => [...room].filter(([key, value]) => !same(piece, key, value)).map(([key, value]) => [piece, key, value]));
  const frame = { rooms: [...to.keys()], keys: Object.fromEntries([...to].map(([piece, room]) => [piece, [...room.keys()]])), set };
  return applyFrame(from, frame).changed.length ? frame : null;
}

export const snapshot = (rooms) => ({ rooms: [], set: [...rooms].flatMap(([piece, room]) => [...room].map(([key, value]) => [piece, key, value])) });

export function createHub({ say, refuseMs = 100 }) {
  let rooms = new Map(), calls = 0;
  const scripts = new Set(); // every script that is on the page now
  const waiting = new Map(); // call id -> { owner, settle }

  // `past` is for replay: that script sees no data and cannot write any.
  function open(piece, past) {
    let on = true, pending = 0;
    const watchers = [], ears = [];
    const room = () => (past ? NONE : rooms.get(piece) ?? NONE);
    const call = (fn, ...args) => {
      if (!on) return;
      try { fn(...args); } catch (e) { console.warn(piece, e.message); }
    };

    function ask(op, key, value) {
      const { promise, resolve } = Promise.withResolvers();
      if (!on) return promise; // Never settles, so a replaced version stays stopped.
      // A refusal takes a moment, so a script that retries in a loop cannot freeze the page.
      if (past || pending >= MAX_WAITING) { setTimeout(() => { if (on) resolve(op === "call" ? undefined : false); }, refuseMs); return promise; }
      const id = ++calls;
      pending++;
      waiting.set(id, { owner: me, settle(answer) {
        pending--;
        const ok = op === "call" ? answer?.ok === true : answer === true;
        if (!ok) console.warn(piece, op, key, answer?.error ?? answer);
        resolve(op === "call" ? answer?.value : ok);
      } });
      say({ shared: { id, piece, op, key, json: JSON.stringify(value) ?? "null" } });
      return promise;
    }

    const shared = Object.freeze({
      get: (key) => structuredClone(room().get(String(key))),
      all: () => structuredClone(Object.fromEntries(room())),
      set: (key, value) => ask("set", String(key), value),
      add: (key, n = 1) => ask("add", String(key), n),
      push: (key, item) => ask("push", String(key), item),
      send: (message) => ask("send", "", message),
      // Runs a handler of the piece's own server code. Resolves to what it returns, or undefined if it could not run.
      call: (name, ...args) => ask("call", String(name), args),
      on(key, fn) {
        watchers.push([String(key), fn]);
        // At once, so a script's default for "no value yet" is drawn too.
        const known = key === "*" ? [...room().keys()] : [String(key)];
        for (const k of known.length ? known : ["*"]) call(fn, shared.get(k), k);
      },
      onMessage(fn) { ears.push(fn); },
    });
    const me = {
      piece, past,
      changed(key) { for (const [k, fn] of [...watchers]) if (k === "*" || k === key) call(fn, shared.get(key), key); },
      heard(message) { for (const fn of [...ears]) call(fn, structuredClone(message)); },
    };
    scripts.add(me);
    return {
      shared,
      stop() {
        on = false;
        scripts.delete(me);
        for (const [id, { owner }] of waiting) if (owner === me) waiting.delete(id);
      },
    };
  }

  function take(frame) {
    const { rooms: next, changed } = applyFrame(rooms, frame);
    rooms = next;
    const present = [...scripts].filter((one) => !one.past);
    for (const [piece, key] of changed) for (const one of present) if (one.piece === piece) one.changed(key);
    for (const [piece, message] of frame.say ?? []) for (const one of present) if (one.piece === piece) one.heard(message);
  }

  // Answers may name calls of a script that has left; those are dropped.
  function answer(list) {
    for (const [id, result] of list) {
      const call = waiting.get(id);
      waiting.delete(id);
      call?.settle(result);
    }
  }

  return { open, take, answer };
}
