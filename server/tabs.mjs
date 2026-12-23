// Which tabs were there and for how long, as their streams tell. A page that hangs keeps its stream until it is closed or loaded again.
// One that crashes or is closed loses it at once. So this shows whether a page that says "the one before me hung" can be right.
const KEEP_MS = 600_000;

export function createTabs({ now = Date.now } = {}) {
  const tabs = new Map(); // "viewer tab" -> { open, left }: how many streams it has, and when it lost the last one

  function forget() {
    for (const [key, { open, left }] of tabs) if (!open && now() - left > KEEP_MS) tabs.delete(key);
  }
  return {
    // Returns what to call when the stream ends.
    open(viewer, tab) {
      forget();
      const key = `${viewer} ${tab}`, it = tabs.get(key) ?? { open: 0, left: 0 };
      tabs.set(key, it);
      it.open++;
      return () => { it.open--; it.left = now(); };
    },
    // When a tab lost its last stream: Infinity while it has one, 0 for a tab nobody knows.
    lostAt(viewer, tab) {
      const it = tabs.get(`${viewer} ${tab}`);
      return it?.open ? Infinity : it?.left ?? 0;
    },
    // `ms` is how long ago it stood still, by its own clock. Returns for how long it was there after that, or 0 for a tab nobody knows.
    stoodFor(viewer, tab, ms) {
      const it = tabs.get(`${viewer} ${tab}`);
      if (!it || !Number.isFinite(ms)) return 0;
      return Math.max(0, it.open ? ms : ms - (now() - it.left));
    },
  };
}
