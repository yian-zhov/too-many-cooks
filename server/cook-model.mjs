import { triageMessages, writeMessages } from "./context.mjs";
import { costOf, ratesFor } from "./prices.mjs";
import { stickerMessages } from "./sticker-rules.mjs";
import { MAX_TRANSLATION_TOKENS, translateMessages } from "./translate-rules.mjs";

// The real cook. Players bring their own key and pick a model from this menu; the addresses are ours alone.
// Room for a piece of MAX_PIECE_TOKENS, and for as much thinking again and more: answers with thinking took up to 18,700 tokens on 2026-12-21.
// Checked on 2026-12-21: DeepSeek allows 393,216, both Gemini models 65,536.
export const MAX_OUTPUT_TOKENS = 20_000, MAX_THINKING_OUTPUT_TOKENS = 48_000;
// A plan is under 300 tokens. "planTokens" on the menu is for a model that cannot plan without thinking.
export const MAX_PLAN_TOKENS = 700;
// A sticker may have 8,000 bytes, which is about 5,000 tokens of numbers. A model that cannot do without thinking gets its "planTokens" on top.
export const MAX_STICKER_TOKENS = 6_000;

// The first provider is the default, and so is the first model of each. "keyPage" is where a player gets a key.
// "quick" turns thinking off, or as low as the model allows. "deep" is for bugs and rules. Prices are US dollars per million tokens; output includes thinking tokens.
// Checked on 2026-12-21:
// gemini: thinking cannot be turned off; Flash-Lite has minimal, low, medium and high, 3.8 Flash low, medium and high. https://aistudio.google.com/docs/thinking
//         https://aistudio.google.com/docs/pricing
// deepseek: thinks at "high" unless told not to; there are also "low" and "max". https://api-docs.deepseek.com/guides/thinking_mode
//         https://api-docs.deepseek.com/quick_start/pricing
//         Flash thinks at "low": measured on 2026-12-21 with real calls and trials, the mushroom case ten times. From "high" to "low" the median
//         went from 121 s to 63 s, the slowest from 160 s to 115 s, the mean cost from $0.043 to $0.023. Judged apart, "low" held 10 of 10 times,
//         and 3 of 3 for a longer level.
// The other models, the same day in the same way, the mushroom case and the longer level three times each:
//         gemini-3.8-flash thinks at "low": it held 6 of 6 times, median 18.7 s, mean cost $0.021. "medium" held 4 of 6, median 83.7 s;
//         at "high" 5 of 6 were not done after 160 s.
//         gemini-3.5-flash-lite stays at "high", which held 3 of 6 times.
//         deepseek-v4-pro thinks at "low": 5 of 6 were done within 160 s and all 5 held, median 115 s, mean cost $0.042. At "high" none of 6 was done.
export const PROVIDERS = {
  deepseek: {
    name: "DeepSeek", keyPage: "https://platform.deepseek.com/api_keys",
    baseUrl: "https://api.deepseek.com/v1",
    // Tells a bad key and an empty account apart. https://api-docs.deepseek.com/api/get-user-balance
    check: { url: "https://api.deepseek.com/user/balance", isEmpty: (body) => !body.is_available },
    models: [
      {
        id: "deepseek-flash", name: "DeepSeek Flash", quick: { thinking: { type: "disabled" } }, deep: { thinking: { type: "enabled" }, reasoning_effort: "low" },
        price: { input: 0.15, cached: 0.003, output: 0.6 },
        peakPrice: { input: 0.3, cached: 0.006, output: 1.2 },
      },
      {
        id: "deepseek-v4-pro", name: "DeepSeek V4 Pro", quick: { thinking: { type: "disabled" } }, deep: { thinking: { type: "enabled" }, reasoning_effort: "low" },
        price: { input: 0.66, cached: 0.022, output: 1.98 },
        peakPrice: { input: 1.32, cached: 0.044, output: 3.96 },
      },
    ],
  },
  gemini: {
    name: "Google Gemini", keyPage: "https://aistudio.google.com/api-keys",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    check: { url: "https://generativelanguage.googleapis.com/v1beta/openai/models" },
    models: [
      {
        id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite", quick: { reasoning_effort: "minimal" }, deep: { reasoning_effort: "high" },
        price: { input: 0.3, cached: 0.03, output: 2.5 },
      },
      {
        id: "gemini-3.8-flash", name: "Gemini 3.8 Flash", quick: { reasoning_effort: "low" }, deep: { reasoning_effort: "low" }, planTokens: 3000,
        price: { input: 0.75, cached: 0.075, output: 3.75 },
        nextPrice: { from: "2027-01-01", input: 1.5, cached: 0.15, output: 7.5 },
      },
    ],
  },
};

// The part of the menu that the page shows.
export const menuFor = (providers) => Object.entries(providers).map(([id, { name, keyPage, models }]) => (
  { id, name, keyPage, models: models.map((m) => ({ id: m.id, name: m.name })) }));

const MESSAGES = {
  key: "the model refused the API key",
  balance: "the model account is out of credit",
  rate: "the model is rate limiting us",
  other: "the model request failed",
};

// The message is shown to everyone, so it is fixed text. "detail" is the provider's own words, for operators,
// and exists only for kind "other": key errors are where providers echo parts of the key.
export class ModelError extends Error {
  constructor(kind, { status, detail } = {}) {
    super(status ? `${MESSAGES[kind]} (${status})` : MESSAGES[kind]);
    this.name = "ModelError";
    this.kind = kind;
    this.status = status;
    this.detail = detail;
  }
}

const KINDS = { 401: "key", 403: "key", 402: "balance", 429: "rate" };

function httpError(status, body, apiKey) {
  // Gemini also reports a bad key as a 400. https://aistudio.google.com/docs/api-errors
  const badKey = status === 400 && /API_KEY_INVALID|pass a valid API key/i.test(body);
  const kind = badKey ? "key" : KINDS[status] ?? "other";
  return new ModelError(kind, { status, detail: kind === "other" ? body.replaceAll(apiKey, "[key]").slice(0, 500) : undefined });
}

// fetch quotes a malformed header value in its error, and that value is the key.
function bearer(apiKey) {
  if (typeof apiKey !== "string" || !/^[\x21-\x7e]+$/.test(apiKey)) throw new ModelError("key");
  return { authorization: `Bearer ${apiKey}` };
}

// Thinking tokens are billed as output but may sit outside completion_tokens, so output is total minus prompt.
const readUsage = (u) => ({
  inputTokens: u.prompt_tokens,
  cachedTokens: u.prompt_tokens_details?.cached_tokens ?? 0,
  outputTokens: u.total_tokens - u.prompt_tokens,
});

function readChunk(data) {
  try {
    return JSON.parse(data);
  } catch {
    throw new ModelError("other", { detail: "the stream was not JSON" }); // The parser's own message quotes the stream.
  }
}

function providerOf(name) {
  if (!Object.hasOwn(PROVIDERS, name)) throw new Error("not on the menu");
  return PROVIDERS[name];
}

// A cook for one player's key. Provider and model must be on the menu, and the address always comes from it.
// Both calls take an order, whose parts server/context.mjs explains, with `signal` and `onUsage`. onUsage is called once,
// when the stream has ended and the provider reported its token counts. `effort` replaces how deep "deep" is, for tools/eval-run.mjs.
export function createKeyCook({ provider, model, apiKey, effort }) {
  const headers = { "content-type": "application/json", ...bearer(apiKey) };
  const { baseUrl, models } = providerOf(provider);
  const choice = models.find((m) => m.id === model);
  if (!choice) throw new Error("not on the menu");
  const deep = effort ? { ...choice.deep, reasoning_effort: effort } : choice.deep;

  async function* chat({ messages, most, how, signal, onUsage }) {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST", signal, headers,
      body: JSON.stringify({ model: choice.id, stream: true, stream_options: { include_usage: true }, max_tokens: most, ...how, messages }),
    });
    if (!res.ok) throw httpError(res.status, await res.text(), apiKey);
    let buffer = "", usage = null, finish = null, done = false;
    for await (const text of res.body.pipeThrough(new TextDecoderStream())) {
      buffer += text;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        const data = line.startsWith("data:") ? line.slice(5).trim() : "";
        if (!data) continue;
        if (data === "[DONE]") { done = true; continue; }
        const chunk = readChunk(data);
        const part = chunk.choices?.[0];
        usage = chunk.usage ?? usage;
        finish = part?.finish_reason ?? finish;
        if (part?.delta?.content) yield part.delta.content;
      }
    }
    if (usage) {
      const counts = readUsage(usage);
      onUsage?.({ ...counts, usd: costOf(counts, ratesFor(choice, new Date())) });
    }
    // Half a piece must not reach the page.
    if (finish ? finish !== "stop" : !done) throw new ModelError("other", { detail: `stream ended with ${finish ?? "no finish"}` });
  }

  return {
    // Resolves to the text that server/triage.mjs reads.
    async triage({ signal, onUsage, ...order }) {
      let text = "";
      for await (const part of chat({ messages: triageMessages(order), most: choice.planTokens ?? MAX_PLAN_TOKENS, how: choice.quick, signal, onUsage })) text += part;
      return text;
    },
    // Yields the text that server/sticker-check.mjs reads.
    draw: ({ prompt, signal, onUsage }) => chat({ messages: stickerMessages(prompt), most: MAX_STICKER_TOKENS + (choice.planTokens ?? 0), how: choice.quick, signal, onUsage }),
    // Yields the text that server/translate.mjs reads.
    translate: ({ text, lang, signal, onUsage }) => chat({ messages: translateMessages(text, lang), most: MAX_TRANSLATION_TOKENS + (choice.planTokens ?? 0), how: choice.quick, signal, onUsage }),
    // Yields the text that server/patch.mjs reads.
    write: ({ signal, onUsage, ...order }) => chat({
      messages: writeMessages(order), signal, onUsage,
      ...(order.plan.think ? { most: MAX_THINKING_OUTPUT_TOKENS, how: deep } : { most: MAX_OUTPUT_TOKENS, how: choice.quick }),
    }),
  };
}

// Asks the provider about the key without generating anything. Returns { valid: true } or { valid: false, kind, message }.
export async function checkKey({ provider, apiKey, timeoutMs = 8_000 }) {
  const { url, isEmpty } = providerOf(provider).check;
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
