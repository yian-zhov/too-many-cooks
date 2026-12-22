// A browser allows a page only so many WebGL contexts and kills one without asking beyond that: Safari 16, Chrome on Android about 8.
// So there are fewer slots than that. When they run out, the piece that has had one longest becomes a still picture,
// and starts again when a slot is free or someone touches it.
export function createSlots({ max, each, freeze, revive, showMs = 1000, now = () => performance.now(), later = (fn, ms) => setTimeout(fn, ms) }) {
  let holders = []; // { owner, taken, since }, the oldest first
  let waiting = []; // { owner, grant }
  let frozen = []; // { owner, needs }
  let timer = null;

  const needs = (h) => Math.max(1, h.taken); // A slot is kept from the moment it is promised.
  const free = () => max - holders.reduce((n, h) => n + needs(h), 0);
  const hold = (owner) => { const h = { owner, taken: 0, since: now() }; holders = [...holders, h]; return h; };

  function evict(h) {
    holders = holders.filter((other) => other !== h);
    frozen = [...frozen, { owner: h.owner, needs: needs(h) }];
    freeze(h.owner);
  }
  function restart(one) {
    frozen = frozen.filter((other) => other !== one);
    while (free() < one.needs && holders.length) evict(holders[0]);
    hold(revive(one.owner));
  }

  // For code that can wait. Whoever has to go is first seen for `showMs`, so its picture is not blank.
  function reserve(owner) {
    if (holders.some((h) => h.owner === owner)) return Promise.resolve();
    const { promise, resolve } = Promise.withResolvers();
    waiting = [...waiting, { owner, grant: resolve }];
    serve();
    return promise;
  }

  function serve() {
    while (waiting.length) {
      if (free() < 1) {
        const left = holders[0].since + showMs - now();
        if (left > 0) { timer ??= later(() => { timer = null; serve(); }, left); return; }
        evict(holders[0]);
        continue;
      }
      const [first, ...rest] = waiting;
      waiting = rest;
      hold(first.owner);
      first.grant();
    }
    while (frozen.length && free() >= frozen[0].needs) restart(frozen[0]);
  }

  // For canvas.getContext, which cannot wait. False if this owner has enough.
  function take(owner) {
    const h = holders.find((one) => one.owner === owner) ?? hold(owner);
    if (h.taken >= each) return false;
    h.taken++;
    while (free() < 0) evict(holders.find((one) => one !== h));
    return true;
  }

  function wake(owner) {
    const one = frozen.find((f) => f.owner === owner);
    if (one) restart(one);
  }

  // The caller serves the others when it is done with the page.
  function leave(owner) {
    const others = (one) => one.owner !== owner;
    holders = holders.filter(others);
    waiting = waiting.filter(others);
    frozen = frozen.filter(others);
  }

  return { reserve, serve, take, wake, leave };
}

// Counts every WebGL canvas of the page. `ownerOf(canvas)` says whose it is; `keep(owner, canvas, gl)` hears of each new one.
export function countContexts({ Canvas, Offscreen, slots, ownerOf, keep }) {
  const real = Canvas.prototype.getContext, realOffscreen = Offscreen.prototype.getContext;
  const known = new WeakSet();
  Canvas.prototype.getContext = function getContext(kind, options) {
    if (!/webgl/.test(kind) || known.has(this)) return real.call(this, kind, options);
    const owner = ownerOf(this);
    if (!owner || !slots.take(owner)) {
      console.warn(owner ? `${owner.name}: too many WebGL canvases in one piece` : "WebGL needs a canvas that is in a piece");
      return null;
    }
    // Kept drawings let a stopped piece leave its last picture behind.
    const gl = real.call(this, kind, { ...options, preserveDrawingBuffer: true });
    known.add(this);
    keep(owner, this, gl);
    return gl;
  };
  Offscreen.prototype.getContext = function getContext(kind, options) {
    if (!/webgl/.test(kind)) return realOffscreen.call(this, kind, options);
    console.warn("WebGL is not available on an OffscreenCanvas here");
    return null;
  };
}
