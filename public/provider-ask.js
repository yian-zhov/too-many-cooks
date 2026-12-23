// What is asked of the two providers with a key: an answer, or whether the key is any good. How the request gets there is given as `send`:
// { provider, path, method, headers, body, ticket, signal } to a Response. In the browser that is sealed-fetch.js, in ask-worker.js.
import { bearer, httpError, ModelError, readAnswer } from "./provider-stream.js";

// The host is fixed in the TLS library, see tls/src/lib.rs. `check` generates nothing and costs nothing.
export const WAYS = {
  // Tells a bad key and an empty account apart. https://api-docs.deepseek.com/api/get-user-balance
  deepseek: { chat: "/v1/chat/completions", check: "/user/balance", isEmpty: (body) => !body.is_available },
  gemini: { chat: "/v1beta/openai/chat/completions", check: "/v1beta/openai/models" },
};
export const CHECK_MS = 15_000;

// The tunnel broke, or did not come about. Nothing is wrong with the question, so it can be asked again. `opened`: this ticket is used up.
export class LineError extends Error {
  constructor(message, { opened }) {
    super(message);
    this.name = "LineError";
    this.kind = "lost";
    this.opened = opened;
  }
}

// Calls onText with each part of the answer and resolves to { usage, finish }, see readAnswer.
export async function askProvider(send, { provider, body, apiKey, ticket, signal, onText }) {
  const headers = { "content-type": "application/json", ...bearer(apiKey) };
  const answer = readAnswer(await send({ provider, path: WAYS[provider].chat, method: "POST", headers, body: JSON.stringify(body), ticket, signal }), apiKey);
  for (;;) {
    const { value, done } = await answer.next();
    if (done) return value;
    onText(value);
  }
}

// Resolves to { valid: true } or { valid: false, kind }.
export async function checkKey(send, { provider, apiKey, ticket, signal = AbortSignal.timeout(CHECK_MS) }) {
  const { check, isEmpty } = WAYS[provider];
  try {
    const res = await send({ provider, path: check, method: "GET", headers: bearer(apiKey), ticket, signal });
    const body = await res.text();
    if (res.status === 400) throw new ModelError("key", { status: 400 }); // The key is all we sent.
    if (!res.ok) throw httpError(res.status, body, apiKey);
    if (isEmpty?.(JSON.parse(body))) throw new ModelError("balance");
    return { valid: true };
  } catch (err) {
    return { valid: false, kind: err instanceof ModelError ? err.kind : "other" };
  }
}
