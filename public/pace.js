// How long a new stage waits before it plays anything, when a piece has loaded the page of the one before again.
// A piece that does so whenever it starts must not keep the visitor's browser busy. Nobody knows which piece it was, so all of them wait.
const FIRST_MS = 1000, MOST_MS = 10_000;

export function createPace({ now = () => performance.now() } = {}) {
  let began = -Infinity, gap = 0; // The least time from one start to the next.
  return {
    begins() { began = now(); },
    // `asked`: a visitor clicked or pressed a key on that stage, as for "Play again".
    waitAfter(asked) {
      if (asked) return 0;
      const played = now() - began;
      gap = played >= MOST_MS ? 0 : Math.min(MOST_MS, gap * 2 || FIRST_MS);
      return Math.max(0, gap - played);
    },
  };
}
