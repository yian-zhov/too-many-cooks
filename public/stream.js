// The one connection that brings the news, opened again whenever it is cut off. The browser would do that by itself in some cases
// only: any answer but 200, such as a proxy's 502 while the server restarts, closes an EventSource for good. And where it does,
// everyone comes back at the same moment. So every failure goes through here.
const LEAST_MS = 1000, FIRST_MS = 4000, MOST_MS = 30_000;

// Anything from a second up to a limit that doubles with each try, so that a crowd that was cut off at once comes back spread out.
const waitMs = (tries) => LEAST_MS + Math.random() * (Math.min(MOST_MS, FIRST_MS * 2 ** tries) - LEAST_MS);

// `open()` returns a new EventSource with its listeners. `onCut(is)` tells whether the news is cut off.
export function createStream({ open, onCut }) {
  let source = null, timer = null, tries = 0; // `timer` is set only while there is no source.

  function start() {
    clearTimeout(timer);
    timer = null;
    source?.close();
    source = open();
    source.addEventListener("error", fail);
  }
  function fail() {
    source.close();
    source = null;
    timer = setTimeout(start, waitMs(tries++));
    onCut(true);
  }

  function stop() {
    source.close();
    source = null;
    onCut(true);
  }

  const now = () => { if (timer !== null) start(); };
  addEventListener("online", now);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) now(); });

  // `works()` says that there was news. A connection that opens and brings none counts as another failure.
  return { start, stop, works() { tries = 0; onCut(false); } };
}
