// Lets each person do something `burst` times at once and `perSecond` times a second after that.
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

  return function allows(person) {
    sweep();
    const { left, at } = buckets.get(person) ?? { left: burst, at: now() };
    const full = Math.min(burst, left + ((now() - at) * perSecond) / 1000);
    buckets.set(person, { left: full < 1 ? full : full - 1, at: now() });
    return full >= 1;
  };
}
