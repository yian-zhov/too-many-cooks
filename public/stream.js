// The one connection that brings the news, opened again whenever it is cut off. The browser would do that by itself in some cases
// only: any answer but 200, such as a proxy's 502 while the server restarts, closes an EventSource for good. And where it does,
// everyone comes back at the same moment. So every failure goes through here.
// A line can also die without a word: a phone changes its network, or a proxy on the way resets a stream of HTTP/2, which WebKit was seen to
// keep to itself. The server says "beat" every 10 seconds (server/live.mjs), so a long silence is a failure, too.
// On a slow line a big message takes longer than that, and an EventSource tells nothing of its parts. So the server says its size first.
const LEAST_MS = 1000, FIRST_MS = 4000, MOST_MS = 30_000, QUIET_MS = 30_000, SLOWEST = 1; // bytes in a millisecond
const NEWS = ["shared", "mine", "react", "stickers"]; // And those that works() tells of.

// Anything from a second up to a limit that doubles with each try, so that a crowd that was cut off at once comes back spread out.
const waitMs = (tries) => LEAST_MS + Math.random() * (Math.min(MOST_MS, FIRST_MS * 2 ** tries) - LEAST_MS);

// `open()` returns a new EventSource with its listeners. `onCut(is)` tells whether the news is cut off.
export function createStream({ open, onCut }) {
  let source = null, timer = null, tries = 0; // `timer` is set only while there is no source.
  let quiet = null; // Runs out when nothing was heard for too long. It starts with the first thing that is heard.

  function hush() {
    clearTimeout(quiet);
    quiet = null;
  }
  // `coming` is the size of the next message, in bytes, if it is a big one.
  function heard(coming = 0) {
    clearTimeout(quiet);
    quiet = setTimeout(fail, QUIET_MS + coming / SLOWEST);
  }

  function start() {
    clearTimeout(timer);
    timer = null;
    hush();
    source?.close();
    source = open();
    source.addEventListener("error", fail);
    source.addEventListener("beat", ({ data }) => heard(Number(data)));
    for (const name of NEWS) source.addEventListener(name, () => heard());
  }
  function fail() {
    hush();
    source.close();
    source = null;
    timer = setTimeout(start, waitMs(tries++));
    onCut(true);
  }

  function stop() {
    hush();
    source.close();
    source = null;
    onCut(true);
  }

  const now = () => { if (timer !== null) start(); };
  addEventListener("online", now);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) now(); });

  // `works()` says that there was news. A connection that opens and brings none counts as another failure.
  return { start, stop, works() { tries = 0; heard(); onCut(false); } };
}
