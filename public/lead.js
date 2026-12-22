// The beginning of a key that was typed here although it was meant for the crowd's page. Whoever clicks into a box there and types at once
// is faster than the browser: until the keyboard has moved, the first letters still come to this page. The guard of the stage goes by how a key
// begins, so it is told. It hears which of the few fixed beginnings it was, never a letter of what a visitor typed after one.
//
// The guard asks with every click and key of a visitor there. This page does not go by its own "blur": not every browser sends it.
import { leadIn } from "./key-shape.js";

const LATE_MS = 2000, MOST = 100;

export function createLead({ page, frame, tell, now = () => performance.now() }) {
  let typed = "", last = -Infinity;
  let told = null; // The stage that knows of all that was typed here.
  const isLate = () => now() - last > LATE_MS;
  page.addEventListener("keydown", ({ key, ctrlKey, metaKey, altKey }) => {
    told = null;
    if (key.length !== 1 || ((ctrlKey || metaKey) && !altKey)) return;
    typed = ((isLate() ? "" : typed) + key).slice(-MOST);
    last = now();
  }, true);
  page.addEventListener("pointerdown", () => { told = null; }, true); // The visitor was here again, so what was told before may no longer count.
  return {
    // `from` is how much had been put in on the stage by then. It goes back with the answer, because more may have come in the meantime.
    // Told also if it is nothing: then what was told before no longer counts.
    asked(from) {
      if (told === frame()) return;
      told = frame();
      tell({ lead: leadIn(isLate() ? "" : typed), from });
    },
  };
}
