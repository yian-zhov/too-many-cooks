// How many tokens a text takes, without a tokenizer. Code took 0.39 tokens a character with DeepSeek (measured on 2026-12-21).
// Letters outside ASCII take between 0.6 and 1. We count a little more than that, because budgets hang on it.
const MILLI_ASCII = 400, MILLI_OTHER = 1000;

export function tokensOf(text) {
  let others = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 127) others++;
  return Math.ceil(((text.length - others) * MILLI_ASCII + others * MILLI_OTHER) / 1000);
}
