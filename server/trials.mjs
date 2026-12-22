// A change waits here while its author's browser tries it, and what the browser says is put into words.
// Only the author's own prompt hangs on the answer, so it may come from the browser; its text is still a stranger's text.
export const TRIAL_MS = 25_000;
const MOST = { saw: 400, line: 400, lines: 8, check: 3000 };

const text = (value, most) => (typeof value === "string" ? value.trim().slice(0, most) : "");

// What a browser sent, or null if it is not the outcome of a trial.
export function readTrial(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.worse)) return null;
  const { check } = raw, saw = text(check?.saw, MOST.saw), error = text(check?.error, MOST.line);
  return {
    check: error ? { error } : typeof check?.ok === "boolean" && saw ? { ok: check.ok, saw } : null,
    worse: raw.worse.slice(0, MOST.lines).map((line) => text(line, MOST.line)).filter(Boolean),
  };
}

// { result, saw, fix }: "passed", "failed", "unclear" (nothing speaks against it, but no check worked) or "none" (not tried).
// `fix` is for the model and is there if it should answer once more. `check` is what it wrote itself.
export function verdictOf(trial, check) {
  if (!trial) return { result: "none", saw: "" };
  const { check: own, worse } = trial, failed = own?.ok === false;
  if (failed || worse.length) {
    const saw = [...(failed ? [own.saw] : []), ...worse].join("; ").slice(0, MOST.saw);
    const lines = [
      ...(failed ? [`- Your own check says no. It saw: ${JSON.stringify(own.saw)}`] : own?.ok ? [`- Your own check was content, and saw: ${JSON.stringify(own.saw)}`] : own?.error ? [`- Your own check is no good: ${JSON.stringify(own.error)}`] : []),
      ...worse.map((line) => `- Compared with before: ${JSON.stringify(line)}`),
    ];
    return { result: "failed", saw, fix: { kind: "failed", error: `It was played for a while in a browser, and this is what was really seen:\n${lines.join("\n")}\n${check ? `Your check was:\n${check.slice(0, MOST.check)}\n` : ""}Think about why the code does this, with these numbers. If the check asked for the wrong thing, correct the check.` } };
  }
  if (own?.ok) return { result: "passed", saw: own.saw };
  if (own?.error) return { result: "unclear", saw: "", fix: { kind: "check", error: `Nothing speaks against the change itself, but your check told us nothing: ${JSON.stringify(own.error)}\nYour check was:\n${check.slice(0, MOST.check)}` } };
  return { result: "unclear", saw: "" };
}

// `isHere(author)`: whether any browser of this person is listening.
export function createTrials({ isHere, limitMs = TRIAL_MS }) {
  const waiting = new Map(); // job id -> { author, draft, done }

  return {
    // Resolves to what readTrial says, or to null: nobody is there, nothing came in time, or `signal` says that it is off.
    ask({ jobId, author, html, check, was, box, theme, signal }) {
      if (!isHere(author)) return Promise.resolve(null);
      return new Promise((resolve) => {
        const done = (result) => { clearTimeout(alarm); waiting.delete(jobId); resolve(result); };
        const alarm = setTimeout(() => done(null), limitMs);
        signal?.addEventListener("abort", () => done(null), { once: true });
        waiting.set(jobId, { author, draft: { html, check, was, box, ...(theme && { theme }) }, done });
      });
    },
    draftFor(author, jobId) {
      const one = waiting.get(jobId);
      return one?.author === author ? one.draft : null;
    },
    // False if nobody waits for it, or not from this person.
    answer(author, jobId, raw) {
      const one = waiting.get(jobId);
      if (one?.author !== author) return false;
      one.done(readTrial(raw));
      return true;
    },
  };
}
