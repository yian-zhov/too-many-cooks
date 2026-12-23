// Has the player's own model draw a sticker and brings the drawing to our server, which looks through it and puts it into the pack.
import { DRAW_MS, runErrand } from "./errand.js";

const TELL_MS = 250, TAIL = 60;

// `post(path, body)` resolves to a Response, `ask` is that of ask.js, and `chosen` is { provider, model }. `onNews` gets { id } and then
// { stage: "thinking" | "drawing", secs, tail } again and again. Resolves to { stage: "live", usd } or { stage: "failed", why, what, usd },
// to { error } if the server took no order, or to { lost: true } if nobody here knows whether the drawing arrived.
export async function orderSticker({ post, ask, onNews }, chosen, prompt) {
  let asked;
  try {
    const res = await post("/sticker", { prompt, ...chosen });
    asked = await res.json();
    if (!res.ok) return { error: asked.error ?? `answered ${res.status}` }; // A server in trouble gives no reason.
  } catch (e) {
    console.warn(e.message);
    return { error: "unreachable" };
  }
  onNews({ id: asked.id });
  const began = performance.now();
  let drawn = "";
  const tell = () => onNews({ stage: drawn ? "drawing" : "thinking", secs: Math.floor((performance.now() - began) / 1000), tail: drawn.slice(-TAIL) });
  tell();
  const timer = setInterval(tell, TELL_MS);
  const { text = "", usage, why } = await runErrand(ask, chosen, asked, { limitMs: DRAW_MS, onText(all) { drawn = all; tell(); } });
  clearInterval(timer);
  let end = null;
  try {
    // Also without a drawing: then somebody else gets the place, and this player hears what it cost.
    const res = await post("/sticker/done", { ticket: asked.ticket, text, usage });
    if (res.ok) end = await res.json();
  } catch (e) {
    console.warn(e.message);
  }
  if (why) return { stage: "failed", why: why === "length" ? "too-big" : why, usd: end?.usd };
  if (!end) return { lost: true };
  return end.ok ? { stage: "live", usd: end.usd } : { stage: "failed", why: end.why, what: end.what, usd: end.usd };
}
