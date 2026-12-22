// Two people changing the same piece back and forth. Every time it changes hands between them is a round.
import { idOfEvent } from "./world.mjs";

export const TUG_MS = 10 * 60_000; // After this long without a move the count starts anew.

// Returns a function that is told every event, and answers with the tug it is part of from round 2 on: { round, from, against, job },
// where `against` is the prompt of the move before by the other one, and `job` its id.
export function createTugs() {
  const places = new Map(); // piece id, or "page/*" for moves -> { last, other, round, from, at, names }; names are what was moved, last and other are { author, prompt, jobId }

  return function follow(e) {
    const id = idOfEvent(e);
    if (e.t === "held" || e.t === "allow") return;
    if (e.t === "takedown") { for (const place of e.places) places.delete(place); return; }
    if (e.t === "wipe") { for (const key of places.keys()) if (key.startsWith(`${e.page}/`)) places.delete(key); return; }
    if (e.why || e.undo) { places.delete(id); return; } // The site did it, so nobody made a move; or a move was taken back, and there is no prompt to quote.
    const { author, prompt, jobId } = e.piece ?? e, last = { author, prompt, jobId }, had = places.get(id), names = e.t === "move" ? Object.keys(e.boxes) : null;
    const was = had && names && !names.some((name) => had.names.includes(name)) ? undefined : had; // Two moves of different things are no tug.
    const fresh = !was || e.at - was.at > TUG_MS;
    const now = !fresh && was.last.author === author ? { ...was, last, at: e.at }
      : !fresh && was.other?.author === author ? { ...was, last, other: was.last, round: was.round + 1, at: e.at }
      : { last, other: was?.last.author === author ? null : was?.last, round: was && was.last.author !== author ? 1 : 0, from: e.rev, at: e.at };
    places.set(id, { ...now, names });
    if (now.round > 1) return { round: now.round, from: now.from, against: now.other.prompt, job: now.other.jobId };
  };
}
