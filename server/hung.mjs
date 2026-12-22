// Who says that a script hung their browser, and when that is enough to take it down for everyone: half of the people who are here.
// Here is whoever has a stream of news open, on any page and in however many tabs: one person, one vote. Votes and people are counted from
// the same list, because an id costs nothing: a vote under a name that is made up says nothing until somebody of that name is here.
// A page that hung votes as soon as it was loaded again, a moment before its stream is open. So a vote waits, and is counted when they come.
const WAIT_MS = 600_000, MOST_WAITING = 5000; // For how long and of how many people who are not here.

// `isLive(run)` says whether that script is on the site, `takeDown(run)` takes it off.
export function createHung({ isLive, takeDown, now = Date.now }) {
  const here = new Map(); // viewer -> { streams, runs }
  const waiting = new Map(); // viewer -> { left, runs }, the oldest first

  // Without those that have gone from the site: there are never more than it has pieces.
  const still = (runs) => new Set([...runs].filter(isLive));

  function forget() {
    for (const [viewer, { left }] of waiting) {
      if (waiting.size <= MOST_WAITING && now() - left < WAIT_MS) return;
      waiting.delete(viewer);
    }
  }
  function wait(viewer, runs) {
    waiting.delete(viewer); // It goes to the end of the line.
    if (runs.size) waiting.set(viewer, { left: now(), runs });
    forget();
  }
  function count(run) {
    const votes = [...here.values()].filter(({ runs }) => runs.has(run)).length;
    if (votes < here.size / 2) return;
    takeDown(run);
    for (const { runs } of [...here.values(), ...waiting.values()]) runs.delete(run); // Should it be brought back, it starts anew.
  }

  return {
    vote(viewer, run) {
      if (!isLive(run)) return;
      const one = here.get(viewer), runs = still(one?.runs ?? waiting.get(viewer)?.runs ?? []).add(run);
      if (!one) return wait(viewer, runs);
      one.runs = runs;
      count(run);
    },
    // Returns what to call when the stream ends.
    open(viewer) {
      forget();
      const one = here.get(viewer) ?? { streams: 0, runs: still(waiting.get(viewer)?.runs ?? []) };
      one.streams++;
      here.set(viewer, one);
      waiting.delete(viewer);
      one.runs.forEach(count);
      return () => {
        if (--one.streams) return;
        here.delete(viewer);
        wait(viewer, still(one.runs));
      };
    },
    get size() { return waiting.size + here.size; },
  };
}
