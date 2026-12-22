// Runs the server code that pieces bring. The code is written by strangers' prompts and trusted with nothing:
// it runs in an engine without any way out, in a child process that may be killed at any moment.
// Its writes come back as plain operations, which `state` applies under the page's own limits.
import { randomBytes } from "node:crypto";
import { createLimiter } from "../limiter.mjs";
import { dryRunIn, EXPLAIN } from "./dry-run.mjs";
import { createLane } from "./lane.mjs";
import { LIMITS } from "./limits.mjs";

const refuse = (error) => ({ ok: false, error });
const clock = () => performance.now();
const pageOf = (piece) => piece.split("/")[0];

// state.read(piece) gives all its [key, JSON text] pairs; state.write(piece, ops) applies [op, key, JSON text] in order
// and returns true or the reason it was refused for each.
// onStop({ piece, version, reason, error }) is called once for a piece that is stopped for what it did.
export function createSandbox({ state, onStop, onLog }) {
  const live = createLane(), trial = createLane(); // Code that hangs at its first try never touches the live pieces.
  const records = new Map(); // piece -> the version that is running
  const present = new Map(); // page -> the people on it
  const mayLog = createLimiter({ perSecond: LIMITS.linesPerSecond, burst: LIMITS.linesBurst });
  let lastId = 0, busy = false, alarm = null, closed = false, trials = Promise.resolve();

  const say = (rec, text) => { if (mayLog(rec.piece)) onLog({ piece: rec.piece, version: rec.version, text: text.slice(0, LIMITS.line) }); };

  // Each piece may use an equal share of the time. One that used more waits until it is out of debt.
  const share = () => LIMITS.budgetPerSecond / 1000 / records.size;
  function spend(rec, ms) {
    const now = clock();
    rec.left = Math.min(LIMITS.budgetBurst, rec.left + (now - rec.leftAt) * share()) - ms;
    rec.leftAt = now;
  }
  const solventAt = (rec) => (rec.left > 0 ? 0 : rec.leftAt - rec.left / share());

  // What a piece has to do next, the oldest first: { at, job, ... }, or undefined.
  function nextOf(rec) {
    if (!live.holds(rec.opened)) return { at: 0, kind: "open" };
    const todo = [...rec.timers].map(([id, { due }]) => ({ at: due, kind: "timer", id }));
    if (rec.calls.length) todo.push({ at: rec.calls[0].at, kind: "call" });
    if (rec.people.size) todo.push({ at: rec.peopleAt, kind: "people" });
    return todo.reduce((a, b) => (b.at < a?.at ? b : a), todo[0]);
  }

  function wake() {
    if (busy || closed) return;
    clearTimeout(alarm);
    const now = clock();
    let best = null, soonest = Infinity;
    for (const rec of records.values()) {
      const next = nextOf(rec);
      if (!next) continue;
      const at = Math.max(next.at, solventAt(rec));
      if (at > now) soonest = Math.min(soonest, at);
      else if (!best || rec.ranAt < best.rec.ranAt) best = { rec, next }; // Pieces take turns.
    }
    if (best) work(best.rec, best.next);
    else if (soonest < Infinity) alarm = setTimeout(wake, Math.ceil(soonest - now));
  }

  // The part of the piece's data that its engine does not know yet.
  function changes(rec) {
    const data = new Map(state.read(rec.piece));
    const set = [...data].filter(([key, json]) => rec.known.get(key) !== json);
    for (const key of rec.known.keys()) if (!data.has(key)) set.push([key, null]);
    rec.known = data;
    return set;
  }

  function jobFor(rec, { kind, id }, call) {
    if (kind === "timer") {
      const timer = rec.timers.get(id);
      timer.due = clock() + timer.ms;
      return ["timer", id];
    }
    if (kind === "people") {
      const some = [...rec.people].slice(0, LIMITS.people);
      for (const [who] of some) rec.people.delete(who);
      return ["people", some.map(([who, event]) => [event, who])];
    }
    return kind === "call" ? ["call", call.name, call.args, call.who] : ["open"];
  }

  async function work(rec, next) {
    busy = true;
    const from = clock();
    rec.ranAt = from;
    const opens = next.kind === "open";
    const call = next.kind === "call" ? rec.calls.shift() : null;
    clearTimeout(call?.timer);
    rec.current = call;
    if (opens) Object.assign(rec, { id: ++lastId, known: new Map(), timers: new Map(), names: null, listens: false, people: new Map() });
    const job = jobFor(rec, next, call);
    const text = JSON.stringify({ now: Date.now(), seed: seed(), set: changes(rec), job });
    const answer = await live.run({ id: rec.id, text, ...(opens ? { code: rec.code, ms: LIMITS.openMs } : { ms: LIMITS.runMs }) });
    busy = false;
    // A version that was replaced meanwhile leaves nothing behind.
    if (records.get(rec.piece) === rec) {
      if (answer.fail) strike(rec, answer.fail, call);
      else finish(rec, answer, call, opens);
      spend(rec, clock() - from);
    } else live.drop(rec.id);
    wake();
  }

  function finish(rec, answer, call, opens) {
    rec.opened = live.generation;
    for (const line of answer.lines) say(rec, line);
    for (const error of answer.errors) say(rec, error);
    if (opens && answer.errors.length) return end(rec, "error", answer.errors[0]);
    const results = answer.ops.length ? state.write(rec.piece, answer.ops) : [];
    answer.ops.forEach(([op, key], i) => {
      rec.known.set(key, null); // The engine has its own idea of this value now, so the next run is told the real one.
      if (results[i] !== true) say(rec, `shared.${op} ${key}: ${results[i]}`);
    });
    const now = clock();
    rec.timers = new Map(answer.timers.map(([id, ms]) => [id, rec.timers.get(id) ?? { ms, due: now + ms }]));
    rec.names = new Set(answer.names);
    if (answer.people && !rec.listens) meet(rec);
    rec.listens = answer.people;
    call?.resolve(answer.reply ?? refuse("no answer"));
  }

  function meet(rec) {
    rec.people = new Map([...present.get(pageOf(rec.piece)) ?? []].map((who) => [who, "join"]));
    rec.peopleAt = clock();
  }

  // The engine is lost and the piece starts over from its code, until it has done this too often.
  function strike(rec, reason, call) {
    rec.opened = 0;
    call?.resolve(refuse(reason));
    say(rec, EXPLAIN[reason] ?? reason);
    rec.strikes = [...rec.strikes.filter((at) => clock() - at < LIMITS.strikeMs), clock()];
    if (rec.strikes.length >= LIMITS.strikes) end(rec, reason, EXPLAIN[reason] ?? reason);
  }

  function end({ piece, version }, reason, error) {
    stop(piece);
    onStop({ piece, version, reason, error });
  }

  function stop(piece) {
    const rec = records.get(piece);
    if (!rec) return;
    records.delete(piece);
    for (const call of [rec.current, ...rec.calls]) {
      clearTimeout(call?.timer);
      call?.resolve(refuse("stopped"));
    }
    if (live.holds(rec.opened)) live.drop(rec.id);
  }

  function start(piece, code, version) {
    stop(piece);
    if (records.size >= LIMITS.pieces) return onStop({ piece, version, reason: "too-many", error: `at most ${LIMITS.pieces} pieces with server code` });
    records.set(piece, {
      piece, code, version, id: 0, opened: 0, known: new Map(), timers: new Map(), names: null, listens: false, people: new Map(), peopleAt: 0,
      calls: [], current: null, strikes: [], left: LIMITS.budgetBurst, leftAt: clock(), ranAt: 0,
    });
    wake();
  }

  // Resolves to { ok: true, value } or { ok: false, error, detail? }, never rejects.
  function call(piece, name, args, who) {
    const { promise, resolve } = Promise.withResolvers();
    const rec = records.get(piece), text = JSON.stringify(args);
    if (!rec) return Promise.resolve(refuse("no such piece"));
    if (text.length > LIMITS.args) return Promise.resolve(refuse("too big"));
    if (rec.names && !rec.names.has(name)) return Promise.resolve(refuse("no such handler"));
    if (rec.calls.length >= LIMITS.calls) return Promise.resolve(refuse("busy"));
    const mine = { name, args: text, who, resolve, at: clock() };
    // Only for a call that still waits: one that has started is over within its own time limit.
    mine.timer = setTimeout(() => {
      rec.calls = rec.calls.filter((other) => other !== mine);
      resolve(refuse("busy"));
    }, LIMITS.callWaitMs);
    rec.calls.push(mine);
    wake();
    return promise;
  }

  function note(page, who, event) {
    for (const rec of records.values()) {
      if (!rec.listens || pageOf(rec.piece) !== page) continue;
      if (!rec.people.size) rec.peopleAt = clock();
      // Someone who came and went before the piece heard of it was never there.
      if (rec.people.has(who)) rec.people.delete(who); else rec.people.set(who, event);
    }
    wake();
  }

  return {
    start, stop, call,
    // `entries` is the data the piece has already, as [key, JSON text] pairs.
    dryRun(code, entries = []) {
      const mine = trials.then(() => dryRunIn(trial, `trial-${++lastId}`, code, entries, seed));
      trials = mine;
      return mine;
    },
    // Pieces hear only of the people on their own page.
    join(page, who) {
      const here = present.get(page) ?? new Set();
      if (here.has(who)) return;
      present.set(page, here.add(who));
      note(page, who, "join");
    },
    leave(page, who) {
      const here = present.get(page);
      if (!here?.delete(who)) return;
      if (!here.size) present.delete(page);
      note(page, who, "leave");
    },
    close() {
      closed = true;
      clearTimeout(alarm);
      for (const piece of [...records.keys()]) stop(piece);
      live.close();
      trial.close();
    },
  };
}

function seed() {
  const bytes = randomBytes(16);
  return [0, 4, 8, 12].map((at) => bytes.readInt32LE(at));
}
