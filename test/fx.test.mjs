// Where the comet of a prompt is drawn, on a canvas that only writes down circles.
import test from "node:test";
import assert from "node:assert/strict";

let frame = null, heads = [];
const g = new Proxy({}, { get: (own, name) => own[name] ?? (name === "measureText" ? () => ({ width: 10 }) : name === "arc" ? (x, y, r) => { if (r === 8) heads.push([x, y]); } : () => {}) });
Object.assign(globalThis, { matchMedia: () => ({ matches: false }), devicePixelRatio: 1, addEventListener() {}, requestAnimationFrame(next) { frame = next; } });
const { createFx } = await import("../public/fx.js");

test("a prompt that is being written circles its place, and one whose author has left waits at the bottom", () => {
  const fx = createFx({ clientWidth: 1000, clientHeight: 800, getContext: () => g });
  let now = performance.now();
  const headOf = (stage) => {
    fx.update([{ id: "j1", stage, box: [0, 0, 10, 10], chars: 0, tail: "", prompt: "a cat" }], 0);
    for (let i = 0; i < 400; i++) frame(now += 16);
    return heads.at(-1);
  };
  const [x, y] = headOf("writing");
  assert.ok(x < 150 && y < 150, `${x} ${y}`);
  for (const stage of ["away", "queued"]) assert.ok(headOf(stage)[1] > 600, stage);
  assert.ok(headOf("thinking")[1] < 150, "it goes on once the author is back");
});
