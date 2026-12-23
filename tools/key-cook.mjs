// The cook with a key of its own, for the eval. On the site it is there only until the players' browsers ask the providers themselves.
import { bearer, cutOff, httpError, ModelError, readAnswer } from "../public/provider-stream.js";
import { checkOf, choiceOf } from "../server/menu.mjs";
import { priced } from "../server/prices.mjs";
import { createQuestions } from "../server/questions.mjs";

// A cook for one player's key. Provider and model must be on the menu, and the address always comes from it.
// The calls take an order, whose parts server/context.mjs explains, with `signal` and `onUsage`. onUsage is called once,
// when the stream has ended and the provider reported its token counts. `effort` replaces how deep "deep" is, for tools/eval-run.mjs.
export function createKeyCook({ provider, model, apiKey, effort }) {
  const headers = { "content-type": "application/json", ...bearer(apiKey) };
  const { baseUrl, choice } = choiceOf(provider, model), questions = createQuestions({ provider, model, effort });

  async function* chat(body, { signal, onUsage }) {
    const res = await fetch(`${baseUrl}/chat/completions`, { method: "POST", signal, headers, body: JSON.stringify(body) });
    const { usage, finish } = yield* readAnswer(res, apiKey);
    if (usage) onUsage?.(priced(usage, choice, new Date()));
    const err = cutOff(finish);
    if (err) throw err;
  }

  return {
    // Resolves to the text that server/triage.mjs reads.
    async triage(order) {
      let text = "";
      for await (const part of chat(questions.triage(order), order)) text += part;
      return text;
    },
    // Yields the text that server/sticker-check.mjs reads.
    draw: (order) => chat(questions.draw(order), order),
    // Yields the text that server/translate.mjs reads.
    translate: (order) => chat(questions.translate(order), order),
    // Yields the text that server/patch.mjs reads.
    write: (order) => chat(questions.write(order), order),
  };
}

// Asks the provider about the key without generating anything. Returns { valid: true } or { valid: false, kind, message }.
export async function checkKey({ provider, apiKey, timeoutMs = 8_000 }) {
  const { url, isEmpty } = checkOf(provider);
  try {
    const res = await fetch(url, { headers: bearer(apiKey), signal: AbortSignal.timeout(timeoutMs) });
    const body = await res.text();
    if (res.status === 400) throw new ModelError("key", { status: 400 }); // The key is all we sent.
    if (!res.ok) throw httpError(res.status, body, apiKey);
    if (isEmpty?.(JSON.parse(body))) throw new ModelError("balance");
    return { valid: true };
  } catch (err) {
    const { kind, message } = err instanceof ModelError ? err : new ModelError("other");
    return { valid: false, kind, message };
  }
}
