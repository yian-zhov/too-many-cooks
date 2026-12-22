// Trying a piece before it goes live: what a trial does, the same in a browser (public/trial.html) and in Node (tools/play.mjs).
// `env` is one freshly opened piece: { AsyncFunction, step, run(more), idle, breathe, errors, press, release, click, picture }.
//   AsyncFunction is the one of piece-scope.js. It is handed over, because this file is a module in the main page and a part of the script in the trial page.
//   step() lets a sixtieth of a second pass. run(more) starts the script with `more` at its end, where it can see the script's variables.
//   idle() waits for libraries. breathe() lets the browser do other things, and throws SLOW when the real time is used up.
//   leave(settled) is that of stage-keep.js. follow(kept), if it is there, stops this version and opens the next one, as { env, code }.
//   picture() is { print, blank }: something that changes with what is shown, and whether every canvas is empty (null without one).
export const SLOW = "SLOW"; // Says nothing about the piece, only about the device.
const MOST_SECONDS = 60, SAW = 400, EACH = 300, ERRORS = 5;

const isName = (word) => { try { new Function(`typeof ${word}`); return true; } catch { return false; } };
// Whatever a script gives a value to. Which of these are lists shows only when it runs.
export const namesIn = (code) => [...new Set([...code.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)\s*=(?![=>])/g)].map(([, name]) => name))].filter(isName);

const hook = (code, check) => `\n;trialHook({ check: ${check === null ? null : `async (trial) => {${check}\n}`}, lists: () => ({ ${
  namesIn(code).map((n) => `${n}: typeof ${n} === "undefined" ? null : ${n}`).join(", ")} }) });`;
const say = (e) => (e instanceof Error || typeof e?.message === "string" ? `${e.name}: ${e.message}` : String(e)).slice(0, EACH);

async function pass(env, seconds) {
  for (let i = Math.round(seconds * 60); i > 0; i--) {
    env.step();
    await env.breathe();
  }
}

// Resolves to what the end of the script handed out, or to null if the script never got there. `atEnd` is called at that very moment.
async function begin(env, code, check, atEnd = () => {}) {
  let inside = null;
  env.run(hook(code, check), (given) => { inside = given; atEnd(); }).catch((e) => env.errors.push(e));
  for (let i = 0; i < 120 && !inside; i++) {
    await env.idle();
    await pass(env, 1 / 60);
  }
  return inside;
}

// { ok, saw }, or { error } if the check itself is no good.
export async function runCheck(env, code, check) {
  try { new env.AsyncFunction("trial", check); } catch (e) { return { error: `it does not compile: ${e.message}` }; }
  const inside = await begin(env, code, check);
  if (!inside) return { error: `the script never got to its end, so the check could not start${env.errors.length ? `. ${say(env.errors[0])}` : ""}` };
  let left = MOST_SECONDS;
  const trial = {
    async run(seconds) {
      if (!(seconds > 0)) throw new Error("trial.run needs a number of seconds");
      if ((left -= seconds) < 0) throw new Error(`a check can let ${MOST_SECONDS} seconds pass, not more`);
      await pass(env, seconds);
    },
    press: env.press, release: env.release, click: env.click,
  };
  try {
    const { ok, saw } = await inside.check(trial) ?? {};
    if (typeof ok !== "boolean" || typeof saw !== "string" || !saw.trim()) return { error: "it did not return { ok, saw }" };
    return { ok, saw: saw.trim().slice(0, SAW) };
  } catch (e) {
    if (e === SLOW) throw e;
    return { error: `it threw ${say(e)}` };
  }
}

// The numbers in plain data by their place, such as ".foes.0.x".
function numbersIn(value, path = "", seen = new Set()) {
  if (typeof value === "number") return [[path, value]];
  if (typeof value !== "object" || value === null || seen.has(value)) return [];
  seen.add(value);
  return Object.entries(value).flatMap(([key, one]) => numbersIn(one, `${path}.${key}`, seen));
}
// Which kept things did not arrive, in words. `left` is what the version before gave, `got` what this one holds at the end of its script,
// which may have moved everything by one frame.
export function lostIn(left, got) {
  const isNew = [...got.keys()].some((name) => !left.has(name));
  return [...left].flatMap(([name, { first, now }]) => {
    const called = `keep(${JSON.stringify(name)})`;
    if (!got.has(name)) return isNew ? [`${called} has another name now, so everyone loses what was in it`] : []; // Taken out on purpose, perhaps.
    const [was, next, holds] = [first, got.get(name).first, got.get(name).now].map((value) => new Map(numbersIn(value)));
    const moved = numbersIn(now).filter(([place, n]) => was.has(place) && was.get(place) !== n && next.get(place) === was.get(place));
    const isBack = ([place, n]) => Math.abs(holds.get(place) - was.get(place)) < Math.abs(holds.get(place) - n);
    return moved.length && moved.every(isBack) ? [`${called} is put back to its first values when the script starts, so everyone loses what was in it`] : [];
  });
}

// The next version takes over, as on the stage. Resolves to what went wrong, or to null if there was no time left for it.
async function takeOver(env, settled) {
  try {
    const { kept } = env.leave(settled), { env: next, code } = env.follow(kept);
    let lost = [];
    await begin(next, code, null, () => { lost = lostIn(kept, next.leave(true).kept); });
    await pass(next, 1);
    return { errors: [...new Set([...next.errors, ...next.leave(true).errors].map(say))].slice(0, ERRORS), lost };
  } catch (e) {
    if (e !== SLOW) throw e;
    return null;
  }
}

// What can be seen of any piece without knowing it: two and a half seconds, the last one with keys held down.
export async function look(env, code) {
  const inside = await begin(env, code, null);
  const counts = () => Object.fromEntries(Object.entries(inside?.lists() ?? {}).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.length]));
  const first = counts();
  let most = first;
  async function on(seconds) {
    for (let i = 0; i < seconds * 10; i++) {
      await pass(env, 0.1);
      const now = counts();
      most = Object.fromEntries(Object.entries({ ...most, ...now }).map(([k]) => [k, Math.max(most[k] ?? 0, now[k] ?? 0)]));
    }
    return env.picture();
  }
  const a = await on(0.5), b = await on(1);
  for (const key of ["ArrowRight", "Space"]) env.press(key);
  const c = await on(1);
  const errors = [...new Set([...env.errors, ...env.leave(true).errors].map(say))].slice(0, ERRORS);
  return { ...(env.follow ? { taken: await takeOver(env, Boolean(inside)) } : {}), errors, first, most, alive: a.print !== b.print || b.print !== c.print, blank: c.blank };
}

// What is clearly worse than before, in words. `before` is null for a new piece.
export function compare(before, after) {
  const had = before?.errors ?? [];
  const thrown = after.errors.filter((e) => !had.includes(e)).map((e) => `it throws ${e}`);
  if (!before) return thrown;
  const { errors = [], lost = [] } = before.taken ?? {}, known = [...had, ...after.errors];
  return [
    ...thrown,
    ...errors.filter((e) => !known.includes(e)).map((e) => `when it takes over from the version before it throws ${e}`),
    ...lost,
    ...Object.entries(before.first).filter(([name, n]) => n > 0 && after.most[name] === 0).map(([name, n]) => `the list ${name} had ${n} things in it and is empty now`),
    ...(before.blank === false && after.blank ? ["the canvas was drawn on before and stays empty now"] : []),
    ...(before.alive && !after.alive ? ["something moved before, and now nothing does, with or without keys"] : []),
  ].slice(0, 8);
}

// For the model. Any page may be in the frame then, so nothing more is found out there.
export const RELOADS = "the code loads the page again, with location.reload(), location.href = ... or the like. All pieces share that page, so everything on it goes away and starts anew, for one click in this piece. Never do that. To play again, write a function that sets your own variables back to their first values, clears what is over and draws again, and call that";

const keeps = (html) => /\bkeep\s*\(/.test(html);
// The whole trial. `part(kind, html, check, next)` opens the piece anew and resolves to what runCheck or look says,
// to { hangs: true }, to { reloads: true }, or to null if there is nothing to be told. Resolves to { check, worse }, or to null if nothing came out.
export async function tryPiece({ html, check, was }, part) {
  const after = await part("look", html);
  if (after?.hangs) return { check: null, worse: ["the browser hangs: something in the code never ends"] };
  const own = check && !after?.reloads ? await part("check", html, check) : null;
  if (after?.reloads || own?.reloads) return { check: null, worse: [RELOADS] };
  // Once that one has been looked at, this one takes over in the same frame, if both keep something.
  const before = was ? await part("look", was, undefined, keeps(was) && keeps(html) ? html : undefined) : null;
  const known = after && (!was || (before && !before.hangs && !before.reloads));
  if (!own && !known) return null;
  // A check that is just as happy with the version the visitor complained about cannot fail.
  const same = was && own?.ok ? await part("check", was, check) : null;
  const verdict = own?.hangs ? { error: "it never ends" } : same?.ok ? { error: `it passes on the version from before the change just as well, where it saw: ${same.saw}` } : own;
  return { check: verdict, worse: known ? compare(before, after) : [] };
}
