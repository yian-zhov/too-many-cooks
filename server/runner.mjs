// Runs the server code of the pieces that are live: joins the page, its shared data and the sandbox.
import { withoutKeys } from "../public/key-shape.js";
import { idOf } from "../public/place.js";
import { createLimiter } from "./limiter.mjs";
import { createSandbox } from "./sandbox/index.mjs";

// What a piece did itself. "down" and "too-many" are the site's own trouble, so the piece stays.
const ITS_FAULT = new Set(["timeout", "memory", "stack", "crash", "error", "bad-output"]);

// Strangers write this text: nothing in it may move the cursor, start a new line or turn the reading direction. It holds no API key either.
export const quoted = (text) => JSON.stringify(typeof text === "string" ? withoutKeys(text) : text).replace(/[\p{C}\p{Zl}\p{Zp}]/gu, (c) => `\\u{${c.codePointAt(0).toString(16)}}`);

// `quarantine(jobId)` takes a piece down. Each piece may log a little; the limit here is for all of them together.
export function createRunner({ data, quarantine, log = console.log }) {
  const mayLog = createLimiter({ perSecond: 10, burst: 100 });
  const running = new Set();
  const visits = new Map(); // "page\nperson" -> open tabs
  const sandbox = createSandbox({
    state: { read: data.read, write: data.serverWrite },
    onLog({ piece, text }) { if (mayLog("everyone")) log("piece", piece, quoted(text)); },
    onStop({ piece, version, reason, error }) {
      log("server code stopped", piece, version, reason, quoted(error));
      if (ITS_FAULT.has(reason)) quarantine(version);
    },
  });

  function stop(id) {
    running.delete(id);
    sandbox.stop(id);
  }
  function start({ page, name, code, jobId }) {
    const id = idOf(page, name);
    stop(id);
    if (!code) return;
    running.add(id);
    sandbox.start(id, code, jobId);
  }

  return {
    start,
    // Follows the page, once the shared data has done so.
    apply(event) {
      if (event.t === "put") start(event.piece);
      if (event.t === "takedown") event.places.forEach(stop);
      if (event.t === "remove") stop(idOf(event.page, event.name));
      if (event.t === "wipe") for (const id of [...running]) if (id.startsWith(`${event.page}/`)) stop(id);
    },
    // Tries code against the data its piece has now.
    dryRun: (id, code) => sandbox.dryRun(code, data.read(id)),
    call: sandbox.call,
    // Someone with several tabs on a page is there once. Returns what to do when this tab closes.
    visit(page, who) {
      const key = `${page}\n${who}`;
      visits.set(key, (visits.get(key) ?? 0) + 1);
      sandbox.join(page, who);
      return () => {
        const left = visits.get(key) - 1;
        if (left) return visits.set(key, left);
        visits.delete(key);
        sandbox.leave(page, who);
      };
    },
    close: sandbox.close,
  };
}
