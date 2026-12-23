// What a model is asked at each step: the whole body of the request, ready to be sent by whoever holds a key.
// The player's browser and tools/key-cook.mjs both send these, so the eval tries what players get.
import { triageMessages, writeMessages } from "./context.mjs";
import { choiceOf } from "./menu.mjs";
import { stickerMessages } from "./sticker-rules.mjs";
import { MAX_TRANSLATION_TOKENS, translateMessages } from "./translate-rules.mjs";

// Room for a piece of MAX_PIECE_TOKENS, and for as much thinking again and more: answers with thinking took up to 18,700 tokens on 2026-12-21.
// Checked on 2026-12-21: DeepSeek allows 393,216, both Gemini models 65,536.
export const MAX_OUTPUT_TOKENS = 20_000, MAX_THINKING_OUTPUT_TOKENS = 48_000;
// A plan is under 300 tokens. "planTokens" on the menu is for a model that cannot plan without thinking.
export const MAX_PLAN_TOKENS = 700;
// A sticker may have 8,000 bytes, which is about 5,000 tokens of numbers. A model that cannot do without thinking gets its "planTokens" on top.
export const MAX_STICKER_TOKENS = 6_000;

// Provider and model must be on the menu. The orders are those of a cook, whose parts server/context.mjs explains.
// `effort` replaces how deep "deep" is, for tools/eval-run.mjs.
export function createQuestions({ provider, model, effort }) {
  const { choice } = choiceOf(provider, model), { quick, planTokens } = choice;
  const deep = effort ? { ...choice.deep, reasoning_effort: effort } : choice.deep;
  const body = (messages, most, how) => ({ model: choice.id, stream: true, stream_options: { include_usage: true }, max_tokens: most, ...how, messages });
  return {
    triage: (order) => body(triageMessages(order), planTokens ?? MAX_PLAN_TOKENS, quick),
    write: (order) => (order.plan.think ? body(writeMessages(order), MAX_THINKING_OUTPUT_TOKENS, deep) : body(writeMessages(order), MAX_OUTPUT_TOKENS, quick)),
    draw: ({ prompt }) => body(stickerMessages(prompt), MAX_STICKER_TOKENS + (planTokens ?? 0), quick),
    translate: ({ text, lang }) => body(translateMessages(text, lang), MAX_TRANSLATION_TOKENS + (planTokens ?? 0), quick),
  };
}
