// What the tokens of one answer cost, in US dollars. Rates are dollars per million tokens.
export function costOf({ inputTokens, cachedTokens, outputTokens }, rates) {
  return ((inputTokens - cachedTokens) * rates.input + cachedTokens * rates.cached + outputTokens * rates.output) / 1e6;
}
