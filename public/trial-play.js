// Trying a piece before it goes live: what a trial does, the same in a browser (public/trial.html) and in Node (tools/play.mjs).
// `env` is one freshly opened piece: { AsyncFunction, step, run(more), idle, breathe, errors, press, release, click, picture }.
//   AsyncFunction is the one of piece-scope.js. It is handed over, because this file is a module in the main page and a part of the script in the trial page.
//   step() lets a sixtieth of a second pass. run(more) starts the script with `more` at its end, where it can see the script's variables.
//   idle() waits for libraries. breathe() lets the browser do other things, and throws SLOW when the real time is used up.
//   picture() is { print, blank }: something that changes with what is shown, and whether every canvas is empty (null without one).
export const SLOW = "SLOW"; // Says nothing about the piece, only about the device.
const MOST_SECONDS = 60, SAW = 400, EACH = 300, ERRORS = 5;

const isName = (word) => { try { new Function(`typeof ${word}`); return true; } catch { return false; } };
// Whatever a script gives a value to. Which of these are lists shows only when it runs.
const namesIn = (code) => [...new Set([...code.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)\s*=(?![=>])/g)].map(([, name]) => name))].filter(isName);

const hook = (code, check) => `\n;trialHook({ check: ${check === null ? null : `async (trial) => {${check}\n}`}, lists: () => ({ ${
  namesIn(code).map((n) => `${n}: typeof ${n} === "undefined" ? null : ${n}`).join(", ")} }) });`;
const say = (e) => (e instanceof Error || typeof e?.message === "string" ? `${e.name}: ${e.message}` : String(e)).slice(0, EACH);

async function pass(env, seconds) {
  for (let i = Math.round(seconds * 60); i > 0; i--) {
    env.step();
    await env.breathe();
  }
}

// Resolves to what the end of the script handed out, or to null if the script never got there.
async function begin(env, code, check) {
  let inside = null;
  env.run(hook(code, check), (given) => { inside = given; }).catch((e) => env.errors.push(e));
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
  return { errors: [...new Set(env.errors.map(say))].slice(0, ERRORS), first, most, alive: a.print !== b.print || b.print !== c.print, blank: c.blank };
}

// What is clearly worse than before, in words. `before` is null for a new piece.
export function compare(before, after) {
  const had = before?.errors ?? [];
  const thrown = after.errors.filter((e) => !had.includes(e)).map((e) => `it throws ${e}`);
  if (!before) return thrown;
  return [
    ...thrown,
    ...Object.entries(before.first).filter(([name, n]) => n > 0 && after.most[name] === 0).map(([name, n]) => `the list ${name} had ${n} things in it and is empty now`),
    ...(before.blank === false && after.blank ? ["the canvas was drawn on before and stays empty now"] : []),
    ...(before.alive && !after.alive ? ["something moved before, and now nothing does, with or without keys"] : []),
  ].slice(0, 8);
}

// The whole trial. `part(kind, html, check)` opens the piece anew and resolves to what runCheck or look says,
// to { hangs: true }, or to null if there is nothing to be told. Resolves to { check, worse }, or to null if nothing came out.
export async function tryPiece({ html, check, was }, part) {
  const after = await part("look", html);
  if (after?.hangs) return { check: null, worse: ["the browser hangs: something in the code never ends"] };
  const own = check ? await part("check", html, check) : null;
  const before = was ? await part("look", was) : null;
  const known = after && (!was || (before && !before.hangs));
  if (!own && !known) return null;
  // A check that is just as happy with the version the visitor complained about cannot fail.
  const same = was && own?.ok ? await part("check", was, check) : null;
  const verdict = own?.hangs ? { error: "it never ends" } : same?.ok ? { error: `it passes on the version from before the change just as well, where it saw: ${same.saw}` } : own;
  return { check: verdict, worse: known ? compare(before, after) : [] };
}
