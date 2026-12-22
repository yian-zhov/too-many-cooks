// Tries my own changes before they go live, in frames nobody sees. The server says that one waits, by the stage "trying";
// this fetches it, plays it and says what came out. Every part gets a frame of its own on an origin of its own, as the
// stage does, so code that never ends takes only its own part with it.
import { tryPiece } from "./trial-play.js";

const HANG_MS = 5000, PART_MS = 4000;
const BROKEN = "BROKEN"; // The trial page itself does not start, so no other part would either.

// `load(id)` resolves to { html, check, was, box, theme? } or null, `tell(id, result)` passes on what came out.
// `openFrame()` puts a hidden frame on the page, `lend(name)` resolves to the message with a library.
export function createTrials({ page = globalThis, openFrame, load, tell, lend, now = () => performance.now(), every = (fn) => { const id = setInterval(fn, 250); return () => clearInterval(id); } }) {
  const begun = new Set();
  let line = Promise.resolve();

  function play(order) {
    return new Promise((resolve, reject) => {
      const frame = openFrame();
      let beat = now(), started = false, loads = 0;
      const close = () => { page.removeEventListener("message", hear); stop(); frame.remove(); };
      const end = (result) => { close(); resolve(result); };
      const again = () => end({ reloads: true });
      frame.onload = () => { if (++loads > 1) again(); };
      async function hear({ source, data }) {
        if (source !== frame.contentWindow || !data) return;
        beat = now();
        if (data.broken && !started) { close(); reject(BROKEN); return; }
        if (data.leaves) { again(); return; }
        if (data.ready && !started) { started = true; source.postMessage({ ...order, ms: PART_MS }, "*"); }
        if (typeof data.lib === "string") { const message = await lend(data.lib); frame.contentWindow?.postMessage(message, "*"); }
        if (Object.hasOwn(data, "part")) end(data.part);
      }
      page.addEventListener("message", hear);
      // A frame that never got ready ran nobody's code.
      const stop = every(() => { if (now() - beat > HANG_MS) end(started ? { hangs: true } : null); });
    });
  }

  async function run(id) {
    const draft = await load(id);
    if (!draft) return; // Another tab was faster, or the time is up.
    const { box, theme } = draft;
    const outcome = await tryPiece(draft, (kind, html, check, next) => play({ kind, html, check, next, box, theme })).catch((e) => { if (e !== BROKEN) throw e; return null; });
    await tell(id, outcome); // null: not tried.
  }

  // `mine` are my prompts as the server tells them. A second answer to the same prompt is another draft.
  return function update(mine) {
    for (const { id, stage, draft } of mine) {
      if (stage !== "trying" || begun.has(draft)) continue;
      begun.add(draft);
      line = line.then(() => run(id)).catch((e) => console.warn(e.message));
    }
  };
}

// The same, in the main page.
export const trialsFor = ({ newFrame, post, lend, draftAt }) => createTrials({
  lend,
  load: async (id) => { const res = await fetch(draftAt(id)); return res.ok ? res.json() : null; },
  tell: (id, result) => post("/tried", { id, result }),
  openFrame() {
    const it = Object.assign(newFrame("/trial"), { className: "trial", inert: true });
    document.body.append(it);
    return it;
  },
});
