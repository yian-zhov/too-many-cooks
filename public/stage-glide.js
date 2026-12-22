// A frame that was moved is at its new place at once, and is seen to glide there. Only how it is painted is animated, never its size: what is inside
// is laid out once, so a canvas is not made anew sixty times a second. `translate` and `scale` leave `transform` to the effects of the page.
const GLIDE_MS = 500;

export function createGlide({ isStill }) {
  const going = new WeakMap(); // frame -> { from, to, run }
  const middle = ([x, y, w, h]) => [x + w / 2, y + h / 2];

  // The box in which a frame whose styles say `box` is seen now.
  function seenAt(outer, box) {
    const { from, to, run } = going.get(outer) ?? {}, part = run?.effect.getComputedTiming().progress ?? null; // Eased, and null once it is over.
    return part === null ? box : to.map((n, i) => from[i] + (n - from[i]) * part);
  }

  // The styles of `outer` say `to` by now. Everything is a part of its own new size, so it does not matter how large the page is shown.
  function go(outer, from, to) {
    if (from.every((n, i) => n === to[i])) return;
    going.get(outer)?.run.cancel();
    going.delete(outer);
    if (isStill()) return;
    const [a, b] = [middle(from), middle(to)], size = to.slice(2);
    const translate = size.map((n, i) => `${((a[i] - b[i]) / n) * 100}%`).join(" "), scale = size.map((n, i) => from[i + 2] / n).join(" ");
    going.set(outer, { from, to, run: outer.animate([{ offset: 0, translate, scale }], { duration: GLIDE_MS, easing: "cubic-bezier(.2,.8,.2,1)" }) });
  }

  return { seenAt, go };
}
