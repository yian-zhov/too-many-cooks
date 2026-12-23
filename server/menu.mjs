// The menu: which providers and models there are, where they are, and what they cost. The addresses are ours alone.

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
    regional: true, // It serves some countries only. https://ai.google.dev/gemini-api/docs/available-regions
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
export const menuFor = (providers) => Object.entries(providers).map(([id, { name, keyPage, regional = false, models }]) => (
  { id, name, keyPage, regional, models: models.map((m) => ({ id: m.id, name: m.name })) }));

function providerOf(name) {
  if (!Object.hasOwn(PROVIDERS, name)) throw new Error("not on the menu");
  return PROVIDERS[name];
}
export const checkOf = (provider) => providerOf(provider).check;

// Whether an order names a provider and one of its models.
export const isOnMenu = ({ provider, model }) => Object.hasOwn(PROVIDERS, provider) && PROVIDERS[provider].models.some((m) => m.id === model);

// One model as it stands on the menu, with the address of its provider. Anything else is refused.
export function choiceOf(provider, model) {
  const { baseUrl, models } = providerOf(provider), choice = models.find((m) => m.id === model);
  if (!choice) throw new Error("not on the menu");
  return { baseUrl, choice };
}
