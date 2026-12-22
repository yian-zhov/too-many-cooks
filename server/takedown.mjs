// What the site's keeper has taken down, read from the events: pure, no I/O.
// The unit is a job id: one prompt, with every version, copy and piece of code that came of it.
export const jobOf = (e) => e.piece?.jobId ?? e.jobId;

export function applyDown(down, e) {
  if (e.t === "takedown") return new Set([...down, e.job]);
  if (e.t === "allow") return new Set([...down].filter((job) => job !== e.job));
  return down;
}
export const downIn = (events) => events.reduce(applyDown, new Set());

// The pieces that are not down.
export const without = (pieces, down) => Object.fromEntries(Object.entries(pieces).filter(([, p]) => !down.has(p.jobId)));
