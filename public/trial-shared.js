// The `shared` of a trial: empty at first, for this one run, and known to nobody else. Server code does not run in a trial.
export function createTrialShared() {
  const values = new Map(), ears = [], messages = [];
  const copy = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
  async function put(key, value) {
    if (value === null) values.delete(key); else values.set(key, copy(value));
    for (const [wanted, fn] of [...ears]) if (wanted === key || wanted === "*") fn(copy(values.get(key)), key);
    return true;
  }
  return Object.freeze({
    get: (key) => copy(values.get(key)),
    all: () => copy(Object.fromEntries(values)),
    set: put,
    add: (key, n) => put(key, (Number(values.get(key)) || 0) + n),
    push: (key, item) => put(key, [...(Array.isArray(values.get(key)) ? values.get(key) : []), item].slice(-100)),
    on(key, fn) {
      ears.push([key, fn]);
      if (key !== "*") fn(copy(values.get(key)), key);
      else if (values.size) for (const [name, value] of [...values]) fn(copy(value), name);
      else fn(undefined, "*");
    },
    onMessage: (fn) => { messages.push(fn); },
    send: async (message) => { for (const fn of [...messages]) fn(copy(message)); return true; },
    call: async () => undefined,
  });
}
