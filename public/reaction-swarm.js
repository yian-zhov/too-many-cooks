// The reactions in the air: how many, for how long, and where each is at a given moment. It draws nothing.
export const MOST = { desktop: 180, phone: 80, calm: 40 }; // at once, by device; "calm" is reduced motion
const COMBOS = { desktop: 6, phone: 3, calm: 3 };
const FADE = 520, HURRY = 160, COMBO_MS = 1200, SLOW_FRAME = 22, LEAST = 0.2;
const RAIN_SHARE = 0.4; // of what is in the air
const FILL_MS = 1200; // how long a storm takes to fill the screen; all at once, it would come and go in waves

const between = (random, from, to) => from + random() * (to - from);

function flyer(random, kind, x, y, born, more = {}) {
  const side = random() < 0.5 ? -1 : 1;
  return {
    kind, x, y, born, end: born + between(random, 2000, 3000), size: between(random, 0.8, 1.2),
    // Near the top there is less room to rise.
    rise: between(random, 100, 210) * (0.35 + 0.65 * Math.min(1, y / 40)), drift: between(random, -26, 26),
    sway: side * between(random, 8, 24), pace: between(random, 2.4, 4.2), phase: between(random, 0, 6.28),
    tilt: between(random, -0.45, 0.45), spin: between(random, -0.35, 0.35), hue: between(random, 0, 360), ...more,
  };
}

// Offsets in pixels, `fall` in percent of the page's height. Null before it is born and after it has gone.
export function poseOf(p, t, calm) {
  const age = t - p.born, left = p.end - t;
  if (age < 0 || left <= 0) return null;
  const out = Math.min(1, left / FADE);
  if (calm) return { dx: 0, dy: 0, fall: 0, sx: p.size, sy: p.size, angle: 0, alpha: Math.min(1, (age + 1) / 200, out) };
  const s = age / 1000, swing = p.sway * (Math.sin(s * p.pace + p.phase) - Math.sin(p.phase));
  if (p.rain) {
    const part = age / (p.end - p.born);
    return { dx: swing, dy: 0, fall: 118 * (0.4 * part + 0.6 * part * part), sx: p.size, sy: p.size, angle: p.tilt + p.spin * s * 6, alpha: 0.9 * out };
  }
  const pop = 1 - Math.exp(-7 * s) * Math.cos(14 * s); // A spring: past its size, and back.
  const jelly = 0.2 * Math.exp(-4.5 * s) * Math.sin(20 * s);
  const size = p.size * pop * (1 + 0.5 * (1 - out)); // It swells as it dissolves.
  return {
    dx: p.drift * s + swing, dy: -(p.rise * (1 - Math.exp(-2.2 * s)) + 24 * s), fall: 0, sx: size * (1 + jelly), sy: size * (1 - jelly),
    angle: p.tilt * pop + p.spin * s + 0.16 * (Math.sin(s * p.pace + p.phase) - Math.sin(p.phase)), alpha: out,
  };
}

// `device()` is "desktop", "phone" or "calm".
export function createSwarm({ device, random = Math.random }) {
  let flyers = [], combos = [];
  let quality = 1, slow = 16, last = null, shownAt = 0, turn = 0;
  const most = () => Math.round(MOST[device()] * quality);

  // Rain and the others each have their share, so neither can keep the other out.
  function letIn(p) {
    const share = Math.floor(most() * (p.rain ? RAIN_SHARE : 1 - RAIN_SHARE));
    if (flyers.length < most() && flyers.filter((f) => Boolean(f.rain) === Boolean(p.rain)).length < share) flyers = [...flyers, p];
  }

  // Mine always gets in, if need be instead of the oldest. The number counts it when the server does.
  function toss(kind, x, y, t) {
    flyers = [...flyers.slice(Math.max(0, flyers.length - most() + 1)), flyer(random, kind, x, y, t, { own: true, size: between(random, 1.1, 1.35) })];
  }

  const anywhere = () => [between(random, 4, 96), between(random, 12, 92)];

  // The place farthest from the numbers already there, away from the edges so that all of it can be read.
  function placeFor(spots) {
    const room = ([x, y]) => Math.min(Infinity, ...combos.map((c) => Math.hypot(c.x - x, c.y - y)));
    return spots.map(([x, y]) => [Math.min(80, Math.max(12, x)), Math.min(72, Math.max(16, y))]).toSorted((a, b) => room(b) - room(a))[0];
  }

  function count({ kind, count: n, spots, unplaced }, t) {
    if (combos.some((c) => c.kind === kind)) combos = combos.map((c) => (c.kind === kind ? { ...c, count: c.count + n, hit: t } : c));
    else if (unplaced > 0 && combos.length < COMBOS[device()]) {
      const [x, y] = placeFor([...spots, ...Array.from({ length: 4 }, anywhere)]);
      combos = [...combos, { kind, x, y, count: n, born: t, hit: t }];
    }
  }

  // What the server merged, without mine: rows of { kind, count, spots, unplaced }. It is spread out again over the
  // time until the next lot, so it does not arrive in beats. Those without a place get one here: anywhere, or as rain.
  function show(news, t) {
    // Each time another kind goes first, so none is always left at the door.
    const first = turn++ % Math.max(1, news.length), rows = [...news.slice(first), ...news.slice(0, first)];
    const gap = Math.min(400, Math.max(100, t - shownAt)), calm = device() === "calm";
    shownAt = t;
    const soon = () => t + random() * gap;
    for (const row of rows) count(row, t);
    for (const { kind, spots } of rows) for (const [x, y] of spots) letIn(flyer(random, kind, x, y, soon()));
    let extra = Math.ceil((most() * gap) / FILL_MS);
    for (let i = 0; extra > 0 && rows.some((r) => r.unplaced > i); i++) {
      for (const { kind } of rows.filter((r) => r.unplaced > i)) {
        if (extra-- <= 0) break;
        const rain = !calm && random() < RAIN_SHARE;
        letIn(rain ? flyer(random, kind, random() * 100, -8, soon(), { rain, size: between(random, 0.5, 0.9) }) : flyer(random, kind, ...anywhere(), soon()));
      }
    }
  }

  // Called once a frame. Sustained slow frames cost numbers first; those too many hurry to their end.
  function step(t) {
    if (last !== null) {
      const frame = Math.min(50, Math.max(0, t - last));
      slow = slow * 0.95 + frame * 0.05;
      quality = Math.max(LEAST, Math.min(1, quality + (slow > SLOW_FRAME ? -0.02 : 0.004)));
    }
    last = t;
    flyers = flyers.filter((p) => p.end > t);
    const over = flyers.length - most();
    if (over > 0) flyers = flyers.map((p, i) => (i < over ? { ...p, end: Math.min(p.end, t + HURRY) } : p));
    combos = combos.filter((c) => t - c.hit < COMBO_MS);
    if (!flyers.length && !combos.length) last = null; // The next frame may be minutes away; that is not a slow one.
  }

  return {
    toss, show, step,
    dropOthers() { flyers = flyers.filter((p) => p.own); combos = []; },
    drop(kind) { flyers = flyers.filter((p) => p.kind !== kind); combos = combos.filter((c) => c.kind !== kind); },
    clear() { flyers = []; combos = []; last = null; },
    get flyers() { return flyers; }, get combos() { return combos; }, get idle() { return !flyers.length && !combos.length; },
  };
}

// 1 for as long as the crowd keeps going, then down to 0.
export const comboFade = (c, t) => Math.min(1, (COMBO_MS - (t - c.hit)) / 300);
