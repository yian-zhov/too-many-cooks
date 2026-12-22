// Tries a piece's server code once before it goes live: the top of it, a visitor who comes and goes, and one turn of every timer.
import { LIMITS } from "./limits.mjs";

// Written for the model that has to fix the code.
export const EXPLAIN = {
  timeout: `took too long: at most ${LIMITS.openMs} ms to start and ${LIMITS.runMs} ms for each run, and no loop may wait for something`,
  memory: "used too much memory: about 10 MB is free",
  stack: "nested too deep",
  crash: "crashed the engine",
  "bad-output": "broke a built-in object such as Object.prototype or JSON",
};

const VISITOR = "visitor";

// Resolves to { ok: true, handlers } or { ok: false, reason, error }.
export async function dryRunIn(lane, id, code, entries, seed) {
  if (code.length > LIMITS.code) return { ok: false, reason: "code", error: `server code is too long: at most ${LIMITS.code} characters` };
  const run = (set, job, more) => lane.run({ id, text: JSON.stringify({ now: Date.now(), seed: seed(), set, job }), ...more });
  const problem = ({ fail, errors }) => (fail ? { ok: false, reason: fail, error: EXPLAIN[fail] ?? "the sandbox could not run" }
    : errors.length ? { ok: false, reason: "error", error: errors[0] } : null);

  const verdict = await tryAll();
  lane.drop(id);
  return verdict;

  async function tryAll() {
    const opened = await run(entries, ["open"], { code, ms: LIMITS.openMs });
    if (problem(opened)) return problem(opened);
    const visit = (event) => (opened.people ? [["people", [[event, VISITOR]]]] : []);
    const jobs = [...visit("join"), ...opened.timers.map(([timer]) => ["timer", timer]), ...visit("leave")];
    for (const job of jobs) {
      const wrong = problem(await run([], job, { ms: LIMITS.runMs }));
      if (wrong) return wrong;
    }
    return { ok: true, handlers: opened.names };
  }
}
