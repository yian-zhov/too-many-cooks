// Where stickers are ordered and handed in. The maker's own browser has them drawn, so whatever it brings may be anything, and only what
// sticker-check.mjs has read gets into the pack. A fixed number is drawn at once.
import { DRAW_MS } from "../public/errand.js";
import { choiceOf } from "./menu.mjs";
import { priced } from "./prices.mjs";
import { createQuestions } from "./questions.mjs";
import { quoted } from "./runner.mjs";
import { readSticker, WHYS } from "./sticker-check.mjs";
import { newId } from "./stickers.mjs";
import { readUsage, WAY_MS } from "./tickets.mjs";

export const AT_ONCE = 20;
export const MAX_ANSWER = 24_000; // characters, words around the drawing included

// Throws what readSticker does if the answer of a model is not a drawing for the pack.
export function readDrawing(text) {
  if (text.length > MAX_ANSWER) throw Object.assign(new Error("too long"), { why: "too-big" });
  return readSticker(text);
}

// `add` puts a sticker into the pack, `demo` has the demo's answers or is null. `most` is for tests.
export function createStudio({ add, tickets, demo = null, most = AT_ONCE }) {
  const drawing = new Map(); // ticket -> { id, author, prompt, choice }

  return {
    get isFull() { return drawing.size >= most; },

    // Provider and model must be on the menu. Returns what the maker's browser needs: { id, ticket, body }, and `canned` in the demo.
    order({ author, prompt, provider, model }) {
      const id = newId(), { choice } = choiceOf(provider, model), order = { prompt };
      const ticket = tickets.give({ author, tab: null, job: id, step: "draw", size: "write", provider, limitMs: DRAW_MS + WAY_MS, onOver: () => drawing.delete(ticket) });
      drawing.set(ticket, { id, author, prompt, choice });
      return { id, ticket, body: createQuestions({ provider, model }).draw(order), ...(demo && { canned: demo.draw(order) }) };
    },

    // The drawing, once for each ticket. Returns { ok: true, usd } or { why, what, usd }; or "gone" or "bad".
    done(author, { ticket, text, usage: said }) {
      const usage = readUsage(said), one = drawing.get(ticket);
      if (tickets.authorOf(ticket) !== author || !one) return "gone";
      if (typeof text !== "string" || usage === undefined) return "bad";
      drawing.delete(ticket);
      tickets.revoke(ticket);
      const usd = usage ? priced(usage, one.choice, new Date()).usd : undefined;
      try {
        add({ id: one.id, by: author, name: one.prompt, art: readDrawing(text) });
        return { ok: true, usd };
      } catch (err) {
        if (!WHYS.includes(err.why)) throw err;
        console.warn("sticker failed", one.id, err.why, quoted(err.message));
        return { why: err.why, what: err.what || undefined, usd };
      }
    },
  };
}
