// How often something may be done. An id costs nothing, so what costs the site something has a second limit for each address. Many people
// may share one, such as a school, so it is wider and nobody is told that they were too fast because of the others.
export const PROMPT_PACE = { author: { burst: 10, perSecond: 1 / 20 }, address: { burst: 60, perSecond: 1 / 3 } };
export const STICKER_PACE = { author: { burst: 3, perSecond: 1 / 10 }, address: { burst: 10, perSecond: 1 / 20 } };

// Lets each person do something `burst` times at once and `perSecond` times a second after that. `allows.would(person)` only looks.
export function createLimiter({ perSecond, burst, now = Date.now }) {
  const buckets = new Map(); // person -> { left, at }
  const refillMs = (burst * 1000) / perSecond;
  let sweptAt = now();

  // A bucket that has had time to fill up again is the same as none.
  function sweep() {
    if (now() - sweptAt < refillMs) return;
    sweptAt = now();
    for (const [person, { at }] of buckets) if (now() - at >= refillMs) buckets.delete(person);
  }

  function level(person) {
    const { left, at } = buckets.get(person) ?? { left: burst, at: now() };
    return Math.min(burst, left + ((now() - at) * perSecond) / 1000);
  }

  function allows(person) {
    sweep();
    const full = level(person);
    buckets.set(person, { left: full < 1 ? full : full - 1, at: now() });
    return full >= 1;
  }
  return Object.assign(allows, { would: (person) => level(person) >= 1 });
}

// Takes one from the person { author, address } and from everyone at that address, or from neither: whoever is refused takes nothing from the
// people around. Returns null, or why not.
export function createShares({ author: own, address: around }, { now } = {}) {
  const byAuthor = createLimiter({ ...own, now }), byAddress = createLimiter({ ...around, now });
  return function take({ author, address }) {
    if (!byAuthor.would(author)) return "fast";
    if (!byAddress.would(address)) return "network-busy";
    byAuthor(author);
    byAddress(address);
    return null;
  };
}
