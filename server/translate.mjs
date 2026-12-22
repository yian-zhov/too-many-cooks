// Puts the prompt of one change into a viewer's language, with the viewer's own model. It takes the number of a change and never a text,
// so nobody can use it as a translator for anything else. The translation goes to whoever asked and is kept nowhere.
import { LIMITS_MS, MODEL_FAILURES } from "./kitchen.mjs";
import { quoted } from "./runner.mjs";
import { MAX_CHARS } from "./translate-rules.mjs";

// An error's own words may hold anything, so the viewer gets one of these codes and the words stay in the server's log.
const whyOf = (err) => (err.why ?? (err.detail === "stream ended with length" ? "bad-answer" : MODEL_FAILURES[err.kind] ?? "broken"));

// `history` holds what the public may read, from which the prompts that were taken down are gone. `limitMs` is for tests.
export function createTranslator({ history, limitMs = LIMITS_MS.plan }) {
  // "ok", "down", or "rev" if there is no such change or nobody's prompt was behind it.
  function look(rev) {
    const row = Number.isInteger(rev) ? history.rows[rev - 1] : undefined;
    if (row?.down) return "down";
    return row?.prompt ? "ok" : "rev";
  }

  // For a `rev` that is "ok". Resolves to { text, usd }, { why, usd }, or { error: "down" } if it was taken down meanwhile.
  async function translate({ rev, lang, cook }) {
    const signal = AbortSignal.timeout(limitMs);
    let answer = "", usd;
    try {
      for await (const chunk of cook.translate({ text: history.rows[rev - 1].prompt, lang, signal, onUsage: (usage) => { ({ usd } = usage); } })) answer += chunk;
      const text = answer.replace(/[\s\p{Cc}]+/gu, " ").trim();
      if (!text || text.length > MAX_CHARS) throw Object.assign(new Error("no translation"), { why: "bad-answer" });
      return look(rev) === "ok" ? { text, usd } : { error: "down" };
    } catch (err) {
      const why = signal.aborted ? "timeout" : whyOf(err);
      console.warn("translation failed", rev, why, quoted(err.message), err.detail ? quoted(err.detail) : "");
      return { why, usd };
    }
  }

  return { look, translate };
}
