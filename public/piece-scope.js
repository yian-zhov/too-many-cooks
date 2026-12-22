// What a piece's script gets instead of the real timers, document and window:
// everything it starts or listens to there ends with the piece.
// `resume(fn, delay)` decides when a timer that is due may call back, `made(canvas)` hears of canvases the script creates.
export function createScope(win, { resume = (fn) => fn(), made = () => {} } = {}) {
  const life = new AbortController();
  const stops = new Set();

  const timer = (start, stop, repeats) => (fn, delay, ...rest) => {
    if (life.signal.aborted) return 0;
    let id, due = false;
    const off = () => stop.call(win, id);
    id = start.call(win, (...a) => {
      if (!repeats) stops.delete(off);
      if (due) return; // The tick before this one has not had its turn yet.
      due = true;
      resume(() => { due = false; fn(...a); }, delay);
    }, delay, ...rest);
    stops.add(off);
    return id;
  };
  const timers = {
    requestAnimationFrame: timer(win.requestAnimationFrame, win.cancelAnimationFrame, false),
    setTimeout: timer(win.setTimeout, win.clearTimeout, false),
    setInterval: timer(win.setInterval, win.clearInterval, true),
  };

  // Looks like the target, but its listeners carry the piece's signal. `swaps` replaces single properties.
  function guard(target, swaps) {
    const handlers = new Map(); // "onkeydown" -> { fn, off }
    const own = Object.defineProperties({
      addEventListener(type, fn, options) {
        const o = typeof options === "object" && options ? options : { capture: Boolean(options) };
        target.addEventListener(type, fn, { ...o, signal: o.signal ? AbortSignal.any([o.signal, life.signal]) : life.signal });
      },
    }, Object.getOwnPropertyDescriptors(swaps)); // Copied as getters, because window refers to itself.
    function setHandler(name, fn) {
      handlers.get(name)?.off.abort();
      handlers.delete(name);
      if (typeof fn !== "function") return;
      const off = new AbortController();
      handlers.set(name, { fn, off });
      own.addEventListener(name.slice(2), (e) => { if (fn.call(target, e) === false) e.preventDefault(); }, { signal: off.signal });
    }
    return new Proxy({}, {
      get(_, key) {
        if (Object.hasOwn(own, key)) return own[key];
        if (handlers.has(key)) return handlers.get(key).fn;
        const value = target[key];
        // Methods need the real target as `this`. Constructors, which have a prototype, must stay as they are.
        return typeof value === "function" && !Object.hasOwn(value, "prototype") ? value.bind(target) : value;
      },
      set(_, key, value) {
        if (typeof key === "string" && /^on[a-z]+$/.test(key)) setHandler(key, value);
        else target[key] = value;
        return true;
      },
      has: (_, key) => key in target,
      getPrototypeOf: () => Object.getPrototypeOf(target),
    });
  }

  const maker = (method) => (...args) => {
    const el = win.document[method](...args);
    if (el.localName === "canvas") made(el);
    return el;
  };
  const document = guard(win.document, { createElement: maker("createElement"), createElementNS: maker("createElementNS") });
  const window = guard(win, {
    ...timers, document,
    get window() { return window; }, get self() { return window; }, get globalThis() { return window; },
  });

  return {
    names: {
      ...timers, document, window, self: window, globalThis: window,
      addEventListener: window.addEventListener, removeEventListener: window.removeEventListener,
    },
    stop() { life.abort(); stops.forEach((off) => off()); stops.clear(); },
  };
}

// Everything a piece's script is given, by name. This is the only list. Only the effects get `page` and `pieces`.
export const given = (scope, { root, shared, keep, use, go, page, pieces }) => ({ ...scope.names, root, shared, keep, use, go, page, pieces });

export const AsyncFunction = (async () => {}).constructor;

// The inner block lets a script declare a name it was given, such as `const self`.
// Its last line names the script in the stack of every error it causes, whenever that is.
// It takes all of `names` as one object. A list of them would go through methods that a piece can change, and with them what counts its time.
const isOwn = Object.hasOwn;
function compile(names, code, jobId = "") {
  let list = "";
  for (const name in names) if (isOwn(names, name)) list += `${name},`;
  return new AsyncFunction(`var {${list}} = arguments[0]; {${code}\n}\n//# sourceURL=piece:${jobId}`); // As parameters they would be slower.
}
// Which version an error comes from, or undefined.
export const jobIn = (error) => /\bpiece:([\w-]+)/.exec(error?.stack)?.[1];

// Runs a script up to its first await at once. The promise ends with the script's top level. `count` is that of stage-pulse.js.
export async function runIn(names, code, jobId, count = (names, code) => ({ names, code })) {
  const all = count(names, code);
  await compile(all.names, all.code, jobId)(all.names);
}

// Throws if the stage could not compile this script. Nothing is run.
export function checkScript(code) {
  compile(given(createScope({ document: {} }), {}), code);
}
