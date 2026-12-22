// Whose code it is, when it hangs, throws or breaks. Pure, no I/O.
// A version that changes only a color goes on with the script of the one before it, on the screen too (public/stage-morph.js). So what a
// browser script does is put down to its `run`: the job that last changed it at that place. Browsers are told it with every piece.
import { sameScripts } from "../public/stage-morph.js";

// `live` is what stands at its place now, if anything. A version that is brought back has a run already.
export const runOf = (piece, live) => (live && sameScripts(live.html, piece.html) ? live.run : piece.run ?? piece.jobId);

// What was taken down for what it did. An event with `hung` names a run, and with it goes every version of that run, whatever its
// color. One with `bad` names a single version by its job id: its server code broke, or the event is from before there were runs.
export const NOTHING_BAD = { runs: new Set(), jobs: new Set() };
export function applyBad(bad, { hung, bad: job }) {
  if (hung) return { ...bad, runs: new Set([...bad.runs, hung]) };
  return job ? { ...bad, jobs: new Set([...bad.jobs, job]) } : bad;
}
export const isBad = (bad, { run, jobId }) => bad.runs.has(run) || bad.jobs.has(jobId);
