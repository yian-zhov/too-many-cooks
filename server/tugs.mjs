// Two people changing the same piece back and forth. Every time it changes hands between them is a round.
import { idOfEvent } from "./world.mjs";

export const TUG_MS = 10 * 60_000; // After this long without a move the count starts anew.

// Returns a function that is told every event, and answers with the tug it is part of from round 2 on: { round, from, against, job },
// where `against` is the prompt of the move before by the other one, and `job` its id.
export function createTugs() {
  const places = new Map(); // piece id -> { last, other, round, from, at }; last and other are { author, prompt, jobId }

  return function follow(e) {
    const id = idOfEvent(e);
    if (e.t === "held" || e.t === "allow") return;
    if (e.t === "takedown") { for (const place of e.places) places.delete(place); return; }
    if (e.t === "wipe") { for (const key of places.keys()) if (key.startsWith(`${e.page}/`)) places.delete(key); return; }
    if (e.why) { places.delete(id); return; } // The site did it, so nobody made a move.
    const { author, prompt, jobId } = e.piece ?? e, last = { author, prompt, jobId }, was = places.get(id);
    const fresh = !was || e.at - was.at > TUG_MS;
    const now = !fresh && was.last.author === author ? { ...was, last, at: e.at }
      : !fresh && was.other?.author === author ? { ...was, last, other: was.last, round: was.round + 1, at: e.at }
      : { last, other: was?.last.author === author ? null : was?.last, round: was && was.last.author !== author ? 1 : 0, from: e.rev, at: e.at };
    places.set(id, now);
    if (now.round > 1) return { round: now.round, from: now.from, against: now.other.prompt, job: now.other.jobId };
  };
}
