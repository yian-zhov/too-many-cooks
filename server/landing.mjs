// How a change gets onto the page when others may have changed the same piece since it began.
// What it left alone stays as it is live, what it touched becomes new. For each piece one change lands after the other.
import { idOf } from "../public/place.js";
import { mergeBox, mergeText } from "./merge.mjs";
import { sourceOf } from "./edits.mjs";
import { mixOf, versionsSince } from "./mix.mjs";

// `fault(patch)` resolves to what is wrong with the code, or to null.
export function createLanding({ world, fault }) {
  const lines = new Map(); // piece id -> the end of its line
  // Mixing two long versions can take a tenth of a second, in which nobody is sent anything. So there is one for each turn of the event loop.
  let turns = Promise.resolve();
  const nextTurn = () => (turns = turns.then(() => new Promise((resolve) => { setImmediate(resolve); })));

  const placeOf = ({ page, target }) => idOf(page, target);
  // Whether the piece still has the code it had then. It may not be there at all, and it may have been moved.
  const isSameCode = (place, live) => world.pieces[place]?.rev === live?.rev;
  const isStill = (place, live) => isSameCode(place, live) && world.pieces[place]?.placed === live?.placed;

  // Whose change stood at each overlap: that of the first version that already had there what is live now.
  async function ownersOf(overlaps, versions, { base, patch }) {
    const older = [];
    if (overlaps.length) for (const version of versions.slice(0, -1)) {
      await nextTurn();
      older.push({ jobId: version.jobId, overlaps: mergeText(...[base, version, patch].map(sourceOf)).overlaps });
    }
    const has = (list, { was, lost, won }) => list.some((o) => o.was === was && o.lost === lost && o.won === won);
    return overlaps.map((o) => older.find((version) => has(version.overlaps, o))?.jobId ?? versions.at(-1).jobId);
  }

  // Puts a change on top of what is live now. `base` is the version the model was shown, or undefined.
  // Resolves to { patch, live, mixed }, or to { error, live } if the two do not go together. There is no `mixed` if nothing was in the way.
  // `onMix(jobs)` is told whose code is in it, before anything is waited for. `signal` ends it.
  async function fit({ patch, base, signal, onMix }) {
    const place = placeOf(patch);
    for (;;) {
      signal.throwIfAborted();
      const live = world.pieces[place];
      if (!live || !base) return { patch, live };
      if (live.rev === base.rev) return { patch: live.placed === base.placed ? patch : { ...patch, box: mergeBox(base.box, live.box, patch.box) }, live }; // At most it was moved.
      await nextTurn();
      signal.throwIfAborted();
      if (!isStill(place, live)) continue;
      const versions = versionsSince(world.events, base, live), jobs = versions.map((v) => v.jobId), mix = mixOf({ base, live, patch });
      onMix(jobs);
      const error = mix.error ?? await fault(mix.patch);
      const over = error ? [] : await ownersOf(mix.overlaps, versions, { base, patch });
      if (!isStill(place, live)) continue;
      return error ? { error, live } : { patch: mix.patch, live, mixed: { with: jobs, over } };
    }
  }

  function inLine(place, task) {
    const turn = (lines.get(place) ?? Promise.resolve()).then(task), end = turn.then(() => {}, () => {});
    lines.set(place, end);
    end.then(() => { if (lines.get(place) === end) lines.delete(place); });
    return turn;
  }

  // Brings a change to the page: `put({ patch, base, mixed })` does it, at once. `base` is a rev or null.
  // Resolves to { error, live } if it does not go together with what is live, unless `last`: then nobody is left to put it right, and the
  // change takes the whole piece, which stays where it lies unless the change has moved it. That is a rule of the game, and whoever loses the
  // piece is told and can take it back.
  const land = (change, { last, put }) => inLine(placeOf(change.patch), async () => {
    for (;;) {
      const { error, live, patch = change.patch, mixed } = await fit(change);
      change.signal.throwIfAborted();
      if (!isStill(placeOf(patch), live)) continue;
      if (error && !last) return { error, live };
      put({ patch: error ? { ...patch, box: mergeBox(change.base.box, live.box, patch.box) } : patch, base: change.base?.rev ?? null, ...(mixed && { mixed }) });
      return {};
    }
  });

  return { fit, land, isSameCode };
}
