// What a piece's server code finds around it. This runs inside the engine, in the same world as the crowd's code,
// so nothing here protects the page: the main process checks all that comes out. It only makes good code work.
function guest(LIMITS) {
  const { parse, stringify } = JSON;
  const room = new Map(); // key -> JSON text, as the page had it when this run began, plus this run's own writes
  const handlers = new Map(), timers = new Map(), ears = { join: [], leave: [] };
  let ops = [], opsSize = 0, lines = [], errors = [], fail, reply, clock = 0, lastTimer = 0;
  let a = 0, b = 0, c = 0, d = 0;

  function describe(e) {
    const text = e instanceof Error ? `${e.name}: ${e.message}` : `thrown: ${String(e)}`;
    const line = /server\.js:(\d+)/.exec(e?.stack ?? "")?.[1];
    return (line ? `${text.slice(0, LIMITS.line - 20)} (line ${line})` : text).slice(0, LIMITS.line);
  }
  function failed(e) {
    if (e instanceof Error && e.name === "InternalError" && e.message === "out of memory") fail = "memory";
    const text = describe(e);
    if (errors.length < LIMITS.lines) errors.push(text);
    return text;
  }

  const show = (x) => (typeof x === "string" ? x : stringify(x) ?? String(x));
  function log(...things) {
    if (lines.length < LIMITS.lines) lines.push(things.map(show).join(" ").slice(0, LIMITS.line));
  }

  function write(op, key, json, max = LIMITS.value) {
    if (op !== "send" && (!key || key.length > LIMITS.key)) { log(`shared.${op}: bad key`); return false; }
    if (json.length > max) { log(`shared.${op} ${key}: too big`); return false; }
    if (ops.length >= LIMITS.ops || opsSize + json.length > LIMITS.opsSize) throw new Error(`too many writes in one run, at most ${LIMITS.ops}`);
    ops.push([op, key, json]);
    opsSize += json.length;
    return true;
  }
  const get = (key) => { const json = room.get(String(key)); return json === undefined ? undefined : parse(json); };
  const shared = Object.freeze({
    get,
    all: () => Object.fromEntries([...room].map(([key, json]) => [key, parse(json)])),
    set(key, value) {
      const json = stringify(value) ?? "null";
      if (!write("set", String(key), json)) return false;
      if (json === "null") room.delete(String(key)); else room.set(String(key), json);
      return true;
    },
    add(key, n = 1) {
      const sum = (get(key) ?? 0) + n;
      if (typeof n !== "number" || !Number.isFinite(sum)) { log(`shared.add ${key}: not a number`); return false; }
      if (!write("add", String(key), String(n))) return false;
      room.set(String(key), String(sum));
      return true;
    },
    push(key, item) {
      const list = get(key) ?? [], json = stringify(item) ?? "null";
      if (!Array.isArray(list)) { log(`shared.push ${key}: not a list`); return false; }
      if (!write("push", String(key), json)) return false;
      room.set(String(key), stringify([...list, parse(json)].slice(-100)));
      return true;
    },
    send: (message) => write("send", "", stringify(message) ?? "null", LIMITS.message),
  });

  const needFunction = (fn, usage) => { if (typeof fn !== "function") throw new TypeError(`use ${usage}`); };
  function every(ms, fn) {
    needFunction(Number.isFinite(ms) ? fn : null, "every(milliseconds, function)");
    if (timers.size >= LIMITS.timers) throw new Error(`at most ${LIMITS.timers} timers with every() at a time`);
    const id = ++lastTimer;
    timers.set(id, { ms: Math.min(Math.max(LIMITS.timerMs, ms), LIMITS.timerMaxMs), fn });
    return () => { timers.delete(id); };
  }
  function on(event, fn) {
    if (event !== "join" && event !== "leave") throw new TypeError(`on() knows only "join" and "leave"`);
    needFunction(fn, `on("${event}", function)`);
    ears[event].push(fn);
  }
  function handle(name, fn) {
    needFunction(typeof name === "string" && name && name.length <= LIMITS.key ? fn : null, `handle("name", function)`);
    if (!handlers.has(name) && handlers.size >= LIMITS.handlers) throw new Error(`at most ${LIMITS.handlers} handlers`);
    handlers.set(name, fn);
  }

  // sfc32. Seeded anew for every run, so nobody can work out later numbers from earlier ones.
  function part() {
    const t = (a + b + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = ((c << 21) | (c >>> 11)) + t | 0;
    return (t >>> 0) / 2 ** 32;
  }
  const random = (n) => (n === undefined ? part() : Math.floor(part() * n));
  Math.random = () => part();

  const names = { shared, every, on, handle, random, now: () => clock, log, console: { log, info: log, warn: log, error: log, debug: log } };
  for (const [name, value] of Object.entries(names)) Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });

  // Runs one function of the piece. It may be async, as long as it is done when the promise jobs run out.
  function call(fn, args, done = () => {}) {
    try {
      const result = fn(...args);
      if (typeof result?.then === "function") Promise.resolve(result).then(done).catch((e) => { reply = { error: "failed", detail: failed(e) }; });
      else done(result);
    } catch (e) {
      reply = { error: "failed", detail: failed(e) };
    }
  }
  function answer(value) {
    const json = stringify(value) ?? "null";
    reply = json.length > LIMITS.answer ? { error: "answer too big" } : { json };
  }

  const steps = {
    begin(text) {
      const { now, seed, set, job } = parse(text);
      clock = now;
      [a, b, c, d] = seed;
      for (const [key, json] of set) if (json === null) room.delete(key); else room.set(key, json);
      ops = []; opsSize = 0; lines = []; errors = []; fail = undefined; reply = undefined;
      const [kind, ...rest] = job;
      if (kind === "timer" && timers.has(rest[0])) call(timers.get(rest[0]).fn, []);
      if (kind === "people") for (const [event, who] of rest[0]) for (const fn of ears[event]) call(fn, [who]);
      if (kind === "call") {
        const [name, args, who] = rest;
        reply = { error: "no answer" };
        if (handlers.has(name)) call(handlers.get(name), [who, ...parse(args)], answer);
        else reply = { error: "no such handler" };
      }
    },
    threw(e) { failed(e); },
    end: () => stringify({
      ops, lines, errors, fail, reply,
      timers: [...timers].map(([id, { ms }]) => [id, ms]), names: [...handlers.keys()], people: ears.join.length + ears.leave.length > 0,
    }),
  };
  return (step, x) => steps[step](x);
}

export const guestSource = (limits) => `(${guest})(${JSON.stringify(limits)})`;
