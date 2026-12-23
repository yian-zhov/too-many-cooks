// The question that puts the prompt of one change into a viewer's language, for the viewer's own model. It takes the number of a change and
// never a text, so nobody can use it as a translator for anything else. The translation never comes here: what another browser says that a
// prompt means could be anything.
import { TRANSLATE_MS } from "../public/errand.js";
import { choiceOf } from "./menu.mjs";
import { ratesFor } from "./prices.mjs";
import { createQuestions } from "./questions.mjs";
import { WAY_MS } from "./tickets.mjs";

// `history` holds what the public may read, from which the prompts that were taken down are gone. `demo` has the demo's answers or is null.
export function createTranslator({ history, tickets, demo = null }) {
  return {
    // "ok", "down", or "rev" if there is no such change or nobody's prompt was behind it.
    look(rev) {
      const row = Number.isInteger(rev) ? history.rows[rev - 1] : undefined;
      if (row?.down) return "down";
      return row?.prompt ? "ok" : "rev";
    },

    // For a `rev` that is "ok", and a provider and model on the menu. `rates` say what the answer will cost, see public/cost.js.
    question({ author, rev, lang, provider, model }) {
      const order = { text: history.rows[rev - 1].prompt, lang };
      const ticket = tickets.give({ author, tab: null, job: `rev ${rev}`, step: "translate", size: "plan", provider, limitMs: TRANSLATE_MS + WAY_MS });
      return { ticket, body: createQuestions({ provider, model }).translate(order), rates: ratesFor(choiceOf(provider, model).choice, new Date()), ...(demo && { canned: demo.translate(order) }) };
    },
  };
}
