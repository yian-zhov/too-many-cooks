// The beginning of a key that was typed here although it was meant for the crowd's page. Whoever clicks into a box there and types at once
// is faster than the browser: until the keyboard has moved, the first letters still come to this page. The guard of the stage goes by how a key
// begins, so it is told. It hears which of the few fixed beginnings it was, never a letter of what a visitor typed after one.
import { leadIn } from "./key-shape.js";

const LATE_MS = 2000, MOST = 100;

export function createLead({ page, document, frame, tell, now = () => performance.now(), later = (fn) => setTimeout(fn, 0) }) {
  let typed = "", last = -Infinity;
  const isLate = () => now() - last > LATE_MS;
  // Told each time the keyboard goes there, also if it is nothing: then what was told before no longer counts.
  function pass() {
    if (document.activeElement === frame()) tell({ lead: leadIn(isLate() ? "" : typed) });
  }
  page.addEventListener("keydown", ({ key, ctrlKey, metaKey, altKey }) => {
    if (key.length !== 1 || ((ctrlKey || metaKey) && !altKey)) return;
    typed = ((isLate() ? "" : typed) + key).slice(-MOST);
    last = now();
    pass();
  }, true);
  page.addEventListener("blur", () => later(pass)); // Only after this event is it known where the focus went.
}
