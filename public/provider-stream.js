// What a provider answers: the text as it comes, the tokens it took, why it ended, and what went wrong.
// For whoever holds a key: the player's browser, and the eval. It needs nothing but what browsers and Node both have.
const MESSAGES = {
  key: "the model refused the API key",
  balance: "the model account is out of credit",
  rate: "the model is rate limiting us",
  declined: "the model declined",
  unreachable: "the provider cannot be reached",
  other: "the model request failed",
};

// The message is fixed text. "detail" is the provider's own words, for whoever looks for the cause, and exists only for kind "other":
// key errors are where providers echo parts of the key. "finish" is why the provider ended an answer early, if it said so.
export class ModelError extends Error {
  constructor(kind, { status, detail, finish } = {}) {
    super(status ? `${MESSAGES[kind]} (${status})` : MESSAGES[kind]);
    this.name = "ModelError";
    this.kind = kind;
    this.status = status;
    this.detail = detail;
    this.finish = finish;
  }
}

const KINDS = { 401: "key", 403: "key", 402: "balance", 429: "rate" };

export function httpError(status, body, apiKey) {
  // Gemini also reports a bad key as a 400. https://aistudio.google.com/docs/api-errors
  const badKey = status === 400 && /API_KEY_INVALID|pass a valid API key/i.test(body);
  const kind = badKey ? "key" : KINDS[status] ?? "other";
  return new ModelError(kind, { status, detail: kind === "other" ? body.replaceAll(apiKey, "[key]").slice(0, 500) : undefined });
}

// fetch quotes a malformed header value in its error, and that value is the key.
export function bearer(apiKey) {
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

// Yields the text of a streamed answer and returns { usage, finish }: `usage` is null if the provider did not say, `finish` is "stop" for a
// whole answer, see cutOff. Whoever stops reading ends the request. The stream is read by hand because not every browser can loop over one.
export async function* readAnswer(res, apiKey) {
  if (!res.ok) throw httpError(res.status, await res.text(), apiKey);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "", usage = null, finish = null, isDone = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        const data = line.startsWith("data:") ? line.slice(5).trim() : "";
        if (!data) continue;
        if (data === "[DONE]") { isDone = true; continue; }
        const chunk = readChunk(data), part = chunk.choices?.[0];
        usage = chunk.usage ?? usage;
        finish = part?.finish_reason ?? finish;
        if (part?.delta?.content) yield part.delta.content;
      }
    }
  } finally {
    await reader.cancel().catch(() => {}); // A stream that broke has thrown already, and only says the same thing here.
  }
  return { usage: usage && readUsage(usage), finish: finish ?? (isDone ? "stop" : null) };
}

// The error of an answer that is not whole, or null. Half a piece must not reach the page.
export const cutOff = (finish) => (finish === "stop" ? null : new ModelError("other", { detail: `stream ended with ${finish ?? "no finish"}`, finish }));

// Why there is no answer, in the only words a browser may tell the server.
export const END_ERRORS = ["key", "balance", "rate", "length", "declined", "unreachable", "other"];
const ENDS = { length: "length", content_filter: "declined" };
export const reasonOf = (err) => (err instanceof ModelError ? ENDS[err.finish] ?? err.kind : "other");
// The other way round, for the server: the error that a cook with a key of its own would have thrown.
export const errorFor = (reason) => (reason === "length" ? cutOff("length") : new ModelError(reason));
