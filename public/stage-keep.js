// What `keep(name, init)` gives a piece's script: a place for what the visitor would miss when the script starts again,
// because someone has changed it. It stays in this browser and is never sent anywhere.
// The next version is compared with the one before it by their first values, which are made with the same dice at the same
// moment: what the source left alone stays as it is now, what it changed becomes new, what it took out goes.
const MOST_KEPT = 200_000, DEEPEST = 60; // characters, for all of one piece together
const EASY = "Only plain data can be kept: numbers, text, true, false, null, and lists and objects of these";

const kindOf = (value) => (typeof value === "function" ? "a function" : typeof value === "symbol" ? "a symbol" : `an object of the kind ${Object.getPrototypeOf(value)?.constructor?.name || "unknown"}`);
const isPlain = (value) => Array.isArray(value) || [Object.prototype, null].includes(Object.getPrototypeOf(value));
const isGroup = (value) => typeof value === "object" && value !== null;

// A copy that shares nothing with the script, and how long it would be as text. Throws at the first thing that is not plain data.
// What stands at two places is one thing in the copy, too, such as a target that is also in the list of foes.
function copyPlain(value, top) {
  const copies = new Map();
  let size = 0;
  function visit(one, path, depth) {
    size += typeof one === "string" ? one.length + 2 : 8;
    if (typeof one === "function" || typeof one === "symbol" || (isGroup(one) && !isPlain(one))) throw new TypeError(`${path} is ${kindOf(one)}. ${EASY}`);
    if (!isGroup(one)) return one;
    if (copies.has(one)) return copies.get(one);
    if (depth > DEEPEST) throw new TypeError(`${path} lies more than ${DEEPEST} levels deep`);
    const copy = Array.isArray(one) ? [] : {};
    copies.set(one, copy);
    for (const [key, { value: inside, get, set }] of Object.entries(Object.getOwnPropertyDescriptors(one))) {
      if (Array.isArray(one) && key === "length") continue;
      const place = Array.isArray(one) ? `${path}[${key}]` : `${path}.${key}`;
      if (get || set) throw new TypeError(`${place} is a getter or a setter. ${EASY}`);
      size += Array.isArray(one) ? 0 : key.length;
      if (size > MOST_KEPT) break; // The caller says so.
      Object.defineProperty(copy, key, { value: visit(inside, place, depth + 1), writable: true, enumerable: true, configurable: true });
    }
    return copy;
  }
  const copy = visit(value, top, 0);
  return { copy, size };
}

// Whether two first values say the same.
function alike(a, b) {
  if (!isGroup(a) || !isGroup(b)) return Object.is(a, b);
  const keys = Object.keys(a);
  return Array.isArray(a) === Array.isArray(b) && a.length === b.length && keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && alike(a[key], b[key]));
}

// `was` and `next` are the first values of the version before and of this one, `now` is what the first has become.
// Lists are taken item by item only while all three are equally long. Otherwise nobody can say which item is which.
export function mergeKept(was, now, next) {
  if (alike(was, next)) return now;
  if (![was, now, next].every(isGroup) || new Set([was, now, next].map(Array.isArray)).size > 1) return next;
  if (Array.isArray(next)) return was.length === next.length && now.length === next.length ? next.map((one, i) => mergeKept(was[i], now[i], one)) : next;
  const own = (key) => Object.hasOwn(was, key), left = (key) => Object.hasOwn(now, key);
  const known = Object.entries(next).flatMap(([key, one]) => {
    if (!own(key)) return [[key, one]];
    if (!left(key)) return alike(was[key], one) ? [] : [[key, one]]; // The script has deleted it since.
    return [[key, mergeKept(was[key], now[key], one)]];
  });
  const found = Object.entries(now).filter(([key]) => !own(key) && !Object.hasOwn(next, key)); // What the script has added since.
  return Object.fromEntries([...known, ...found]);
}

// `during({ seed, at }, fn)` runs `fn` with these dice while the clock stands still at `at`; `begin()` picks a seed and a moment.
// On the window of the stage, where every piece has the same Math and Date, both are put back at once.
export function createDice(win) {
  const RealDate = win.Date, { Math: math, performance: watch } = win, now = () => watch.now();
  const swap = (object, key, value) => {
    const old = Object.getOwnPropertyDescriptor(object, key);
    Object.defineProperty(object, key, { value, configurable: true, writable: true, enumerable: old?.enumerable ?? true });
    return () => (old ? Object.defineProperty(object, key, old) : delete object[key]);
  };
  return {
    begin: () => ({ seed: 1 + Math.floor(math.random() * 2147483645), at: { date: RealDate.now(), now: now() } }),
    during({ seed, at }, fn) {
      let state = seed;
      const random = () => (state = (state * 48271) % 2147483647) / 2147483647;
      const StillDate = new Proxy(RealDate, {
        construct: (Real, args, made) => Reflect.construct(Real, args.length ? args : [at.date], made),
        apply: (Real) => new Real(at.date).toString(),
        get: (Real, key) => (key === "now" ? () => at.date : Real[key]),
      });
      const back = [swap(math, "random", random), swap(watch, "now", () => at.now), swap(win, "Date", StillDate)];
      try { return fn(); } finally { back.forEach((undo) => undo()); }
    },
  };
}

// One for every start of a script. `before()` is what `leave` of the version before it gave: name -> { first, now, start }.
export function createKeep({ dice, before = () => new Map() }) {
  const open = new Map(); // name -> { first, start, size, value }, and `value` is what the script holds
  const sum = () => [...open.values()].reduce((n, { size }) => n + size, 0);

  function keep(name, init) {
    if (typeof name !== "string" || !name) throw new TypeError("keep(name, init) needs a name");
    const called = `keep(${JSON.stringify(name)})`;
    if (open.has(name)) return open.get(name).value;
    if (typeof init !== "function") throw new TypeError(`${called} needs a function that returns the first value`);
    const old = before().get(name), start = old?.start ?? dice.begin();
    const { copy: first, size } = copyPlain(dice.during(start, init), called);
    if (!isGroup(first)) throw new TypeError(`${called} needs an object or a list, such as { count: 0 }. A bare value cannot be followed when it changes`);
    if (sum() + size > MOST_KEPT) throw new RangeError(`${called} is too big: a piece can keep ${MOST_KEPT} characters in all`);
    const { copy: value } = copyPlain(old ? mergeKept(old.first, old.now, first) : first, called);
    open.set(name, { first, start, size, value });
    return value;
  }

  // What the next version starts from, and an error for everything that cannot be handed over: that begins anew.
  // `settled` says that the script got to its end. If it did not, what it has not asked for yet is passed on.
  function leave(settled) {
    const unasked = settled ? [] : [...before()].filter(([name]) => !open.has(name));
    const errors = [], left = [];
    let size = 0;
    for (const [name, { first, start, value }] of open) {
      try {
        const copied = copyPlain(value, `keep(${JSON.stringify(name)})`);
        if (size + copied.size > MOST_KEPT) throw new RangeError(`keep(${JSON.stringify(name)}) has grown too big: a piece can keep ${MOST_KEPT} characters in all`);
        size += copied.size;
        left.push([name, { first, start, now: copied.copy }]);
      } catch (e) { errors.push(e); }
    }
    return { kept: new Map([...unasked, ...left]), errors };
  }
  return { keep, leave };
}
