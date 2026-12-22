// Puts a change that began at `base` on top of the version that has gone live since. Pure, no I/O.
// server/merge.mjs brings the texts together; this says whether the result may be a piece at all. Whether it runs is for the caller to try.
import { sourceOf } from "./edits.mjs";
import { mergeFields, mergeText } from "./merge.mjs";
import { MAX_HTML, MAX_PIECE_TOKENS } from "./patch.mjs";
import { takeServerCode } from "./sandbox/extract.mjs";
import { idOfEvent } from "./world.mjs";
import { tokensOf } from "./tokens.mjs";

const linesIn = (text) => new Set(text.split("\n").map((line) => line.trim()).filter(Boolean));

// Whether a line that only the live server code had would go out to browsers now. It takes one side turning a server script into
// something else while the other one writes in it.
function leaks({ html, code }, live, patch) {
  const secret = linesIn(live.code ?? ""), open = new Set([...linesIn(live.html), ...linesIn(patch.html)]);
  return Boolean(secret.size) && [...linesIn(html)].some((line) => secret.has(line) && !open.has(line) && !linesIn(patch.code ?? "").has(line));
}

// Returns { patch, overlaps } or { error }, in words for the model.
// `overlaps` are the places where the change covers a live one. They may hold server code: browsers may only be told how many there are.
export function mixOf({ base, live, patch }) {
  const { text, overlaps } = mergeText(...[base, live, patch].map(sourceOf));
  const { html, code } = takeServerCode(text), mixed = { html: html.trim(), code };
  const whole = sourceOf(mixed);
  if (!whole.trim()) return { error: "There is nothing left of the piece." };
  if (whole.length > MAX_HTML || tokensOf(whole) > MAX_PIECE_TOKENS) return { error: "The code of both together is too long." };
  if (leaks(mixed, live, patch)) return { error: "Some server code of the other change would be in the browser's part." };
  return { patch: { ...patch, ...mergeFields(base, live, patch), ...mixed }, overlaps };
}

// The versions whose changes are in `live` and not in `base`, the oldest first. Every version says which one it began with and what was mixed into it.
export function versionsSince(events, base, live) {
  const jobs = new Set();
  for (let e = events[live.rev - 1]; e && e.rev > base.rev; e = e.base ? events[e.base - 1] : undefined) {
    for (const job of [e.piece.jobId, ...e.mixed?.with ?? []]) jobs.add(job);
  }
  jobs.delete(base.jobId);
  const id = idOfEvent({ piece: live });
  const found = events.slice(base.rev, live.rev).filter((e) => e.t === "put" && idOfEvent(e) === id && jobs.has(e.piece.jobId));
  return [...new Map(found.map((e) => [e.piece.jobId, e.piece])).values()];
}

// The jobs whose versions may hold something that came with this one: those that began with it or had it mixed in, and so on.
export function heirsOf(events, job) {
  const heirs = new Set([job]);
  for (const e of events) {
    if (e.t !== "put") continue;
    if ([events[e.base - 1]?.piece?.jobId, ...e.mixed?.with ?? []].some((from) => heirs.has(from))) heirs.add(e.piece.jobId);
  }
  heirs.delete(job);
  return heirs;
}
