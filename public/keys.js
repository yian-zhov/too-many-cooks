// The player's own keys, one per provider, and the model they chose. Kept in this browser only.
// Always read from storage, so a key deleted in one tab is gone in all of them.
const keyOf = (provider) => `key.${provider}`;

export function createKeys({ providers, storage }) {
  // A model that has left the menu gives way to the default, the first one.
  function choice() {
    const saved = JSON.parse(storage.getItem("model") ?? "{}");
    const provider = providers.find((p) => p.id === saved.provider) ?? providers[0];
    return { provider, model: provider.models.find((m) => m.id === saved.model) ?? provider.models[0] };
  }

  // The same as the server wants it.
  function picked() {
    const { provider, model } = choice();
    return { provider: provider.id, model: model.id };
  }

  return {
    choice, picked,
    choose: (provider, model) => storage.setItem("model", JSON.stringify({ provider, model })),
    has: (provider) => storage.getItem(keyOf(provider)) !== null,
    save: (provider, key) => storage.setItem(keyOf(provider), key),
    // All of them, only to see that none leaves this browser by another way than of().
    all: () => providers.map(({ id }) => storage.getItem(keyOf(id))).filter((key) => key !== null),
    forget: (provider) => storage.removeItem(keyOf(provider)),
    // The saved key of a provider or null, for ask.js.
    of: (provider) => storage.getItem(keyOf(provider)),
    // What goes with everything that is asked of the model, or null without a key. The key stays here.
    chosen() {
      const { provider } = choice();
      return storage.getItem(keyOf(provider.id)) === null ? null : picked();
    },
  };
}
