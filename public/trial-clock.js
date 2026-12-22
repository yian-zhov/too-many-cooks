// Time that passes only when it is told to, with the same dice every time. A trial in a browser puts these names on its
// window, tools/play.mjs hands them to the script. `onError` hears of what a timer throws; the others go on, as in a browser.
export const FRAME_MS = 1000 / 60;
const EPOCH = Date.UTC(2026, 0, 1), RealDate = Date;

export function createClock({ onError }) {
  let now = 0, ids = 0, seed = 1, tell = onError;
  const due = new Map(); // id -> { at, fn, every }
  const later = (fn, ms, every) => { due.set(++ids, { at: now + Math.max(1, Number(ms) || 0), fn, every }); return ids; };
  const stop = (id) => { due.delete(id); };

  class TrialDate extends RealDate {
    constructor(...args) { super(...(args.length ? args : [EPOCH + now])); }
    static now() { return EPOCH + now; }
  }

  return {
    names: {
      requestAnimationFrame: (fn) => later(() => fn(now), FRAME_MS - 0.01), cancelAnimationFrame: stop,
      setTimeout: (fn, ms, ...rest) => later(() => fn(...rest), ms), clearTimeout: stop,
      setInterval: (fn, ms, ...rest) => later(() => fn(...rest), ms, Math.max(1, Number(ms) || 0)), clearInterval: stop,
      Date: TrialDate,
    },
    now: () => now,
    random: () => (seed = (seed * 48271) % 2147483647) / 2147483647,
    // For the `keep` of a script that gets these names one by one. On a window, createDice in stage-keep.js does it.
    dice: {
      begin: () => ({ seed: 1, at: now }),
      during(start, fn) {
        const back = [now, seed];
        [now, seed] = [start.at, start.seed];
        try { return fn(); } finally { [now, seed] = back; }
      },
    },
    // The version that ran has stopped, and another goes on at this moment.
    pass(onErrorNow) { due.clear(); tell = onErrorNow; },
    // A sixtieth of a second. What is started meanwhile is for the next one.
    step() {
      now += FRAME_MS;
      const ready = [...due].filter(([, t]) => t.at <= now);
      for (const [id, t] of ready) {
        if (!due.has(id)) continue; // One before it has called it off.
        if (t.every) due.set(id, { ...t, at: t.at + t.every }); else due.delete(id);
        try { t.fn(); } catch (e) { tell(e); }
      }
    },
  };
}
