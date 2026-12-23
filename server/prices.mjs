// What a request costs, from the rates on the menu.

// DeepSeek's peak hours: 01:00-04:00 and 06:00-10:00 UTC, Monday to Friday.
// Chinese public holidays are off-peak too; we ignore that, so cost on those days is overstated.
export function isPeak(date) {
  const day = date.getUTCDay(), hour = date.getUTCHours();
  return day >= 1 && day <= 5 && ((hour >= 1 && hour < 4) || (hour >= 6 && hour < 10));
}

export function ratesFor({ price, peakPrice, nextPrice }, date) {
  if (nextPrice && date >= new Date(nextPrice.from)) return nextPrice;
  return peakPrice && isPeak(date) ? peakPrice : price;
}

// Rates are US dollars per million tokens.
export function costOf({ inputTokens, cachedTokens, outputTokens }, rates) {
  return ((inputTokens - cachedTokens) * rates.input + cachedTokens * rates.cached + outputTokens * rates.output) / 1e6;
}

// The tokens of one call with their price, by the rates of a model on the menu.
export const priced = (usage, choice, date) => ({ ...usage, usd: costOf(usage, ratesFor(choice, date)) });
