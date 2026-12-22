// What was asked for before, and what came of it: about one piece, and by one visitor. Pure, no I/O.
import { idOf } from "../public/place.js";
import { applyBad, isBad, NOTHING_BAD } from "./blame.mjs";
import { jobOf } from "./takedown.mjs";
import { idOfEvent } from "./world.mjs";

const NEWEST = 5, NAMED = 6;

function movedIn({ boxes }) {
  const names = Object.keys(boxes), more = names.length - NAMED;
  return `moved ${names.slice(0, NAMED).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

// What a change says to the next model. Who asked is only "the visitor" or someone else.
function entryOf(e, author, bad) {
  const { prompt, page, name, author: by } = e.piece ?? e;
  const result = isBad(bad, e.piece ?? e) ? "froze browsers and was taken down" : e.t === "move" ? movedIn(e) : e.back ? "this version was brought back, without what came after it" : e.t === "put" ? "live" : e.t === "held" ? "the room voted to keep the page" : "done";
  return { prompt, mine: by === author, page, name: name ?? "*", result, at: e.at };
}

// `failures` are prompts that came to nothing: { jobId, author, prompt, page, target, why, at }. `down` are the job ids the keeper took down.
export function pastOf({ events, failures, down, author, id }) {
  const piece = [], visitor = [];
  let bad = NOTHING_BAD;
  let sameOne = true; // Until the scan meets the moment this piece was taken away.
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i], here = idOfEvent(e) === id;
    bad = applyBad(bad, e);
    if ((e.t === "remove" && here) || (e.t === "wipe" && id.startsWith(`${e.page}/`))) sameOne = false;
    if (e.t === "takedown" && down.has(e.job) && e.places.includes(id)) sameOne = false;
    if (e.why || e.undo || e.t === "takedown" || e.t === "allow" || down.has(jobOf(e))) continue; // The site's own doing, nobody's prompt, or taken down.
    const by = (e.piece ?? e).author === author;
    if (here && sameOne && piece.length < NEWEST) piece.push(entryOf(e, author, bad));
    if (by && visitor.length < NEWEST) visitor.push(entryOf(e, author, bad));
    if (visitor.length >= NEWEST && (piece.length >= NEWEST || !sameOne)) break;
  }
  const failed = failures.filter((f) => !down.has(f.jobId)).map((f) => ({ prompt: f.prompt, mine: f.author === author, page: f.page, name: f.target, result: `failed: ${f.why}`, at: f.at }));
  const newest = (list, more) => [...list, ...more].sort((a, b) => a.at - b.at).slice(-NEWEST).map(({ at, ...rest }) => rest);
  const since = piece.at(-1)?.at ?? Infinity;
  return {
    piece: newest(piece, failed.filter((f) => f.name && idOf(f.page, f.name) === id && f.at >= since)),
    visitor: newest(visitor, failed.filter((f) => f.mine)),
  };
}
