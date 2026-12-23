// One question to the player's own model that has one answer and no place in the kitchen: a sticker or a translation.
import { cutOff, reasonOf } from "./provider-stream.js";

export const DRAW_MS = 120_000, TRANSLATE_MS = 45_000;
const WHYS = { key: "model-key", balance: "model-balance", rate: "model-rate", declined: "declined", unreachable: "model-unreachable", length: "length", other: "broken" };
// The code the player gets instead of the error's own words, which may hold anything.
export const whyOf = (err) => WHYS[reasonOf(err)];

// `ask` is that of ask.js, `chosen` the { provider, model } the question was ordered for, and { ticket, body, canned } what our server made of it.
// `onText(text)` gets all there is so far. Resolves to { text, usage }, or { why, usage } if there is no whole answer.
export async function runErrand(ask, chosen, { ticket, body, canned }, { limitMs, onText = () => {} }) {
  const signal = AbortSignal.timeout(limitMs);
  let text = "", usage = null;
  try {
    // The key goes along only with what this player has chosen.
    if (body.model !== chosen.model) throw new Error("the question is not for the model that was chosen");
    const end = await ask(chosen.provider, body, { ticket, canned, signal, onText(part) { text += part; onText(text); } });
    usage = end.usage;
    const err = cutOff(end.finish);
    if (err) throw err;
    return { text, usage };
  } catch (err) {
    console.warn(err.message);
    return { why: signal.aborted ? "timeout" : whyOf(err), usage };
  }
}
