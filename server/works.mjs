// Everything one person has made: pure, no I/O. A version is known by the change that first made it, wherever it was put back since.
import { isBad } from "./blame.mjs";
import { idOfEvent } from "./world.mjs";

// What somebody moved is a place of its own on each page, named "*". It is live while any piece still lies where that move put it.
// Places newest first, and so are the versions of each. `live` is the version that is on the page now.
// One that hung browsers is marked `down`, and so is one the keeper took down, which has no prompt any more either.
export function worksOf(events, author, pieces, bad, down) {
  const places = new Map(); // piece id -> job id -> version
  for (const e of events) {
    const by = e.piece ?? e;
    if ((e.t !== "put" && e.t !== "move") || e.why || e.undo || by.author !== author) continue;
    const { jobId, prompt, page, name = "*" } = by, id = idOfEvent(e);
    const place = places.get(id) ?? { page, name, versions: new Map() };
    places.set(id, place);
    if (!place.versions.has(jobId)) place.versions.set(jobId, { rev: e.rev, ...(!down.has(jobId) && { prompt }), at: e.at, ...((isBad(bad, by) || down.has(jobId)) && { down: true }) });
  }
  const moves = Object.values(pieces).filter((p) => p.placed).toSorted((a, b) => b.placed - a.placed); // Those that still hold, the newest first.
  const jobAt = (id, page, versions) => (id.endsWith("/*") ? moves.filter((p) => p.page === page).map((p) => events[p.placed - 1].jobId).find((job) => versions.has(job)) : pieces[id]?.jobId);
  return [...places].map(([id, { page, name, versions }]) => ({ page, name, live: versions.get(jobAt(id, page, versions))?.rev ?? null, versions: [...versions.values()].toReversed() }))
    .toSorted((a, b) => b.versions[0].rev - a.versions[0].rev);
}
