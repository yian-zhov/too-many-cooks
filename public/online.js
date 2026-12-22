// How many people are here now: on this page, and beside it on the whole site. This page's number runs to its new value.
// It is no live region: a screen reader reads it when asked, not each time somebody comes or goes.
const RUN_MS = 600;

// `calm()` says whether the visitor wants less motion.
export function createOnline({ $, words, calm }) {
  const make = (tag) => document.createElement(tag);
  const [dot, here, site] = [make("i"), make("span"), make("small")];
  $("online").replaceChildren(dot, here, site);
  let shown = 0, now = { people: 0, here: 0 }, run = 0;

  // The words around the number, in the order of the language, and the number on its own, so that it can be bigger.
  function draw() {
    const number = words.number(shown), text = words.t("here", { n: shown }), at = text.indexOf(number);
    const big = make("b");
    big.textContent = number;
    here.replaceChildren(text.slice(0, at), big, text.slice(at + number.length));
    site.textContent = words.t("online", { n: now.people });
  }

  function update({ people, here: goal }) {
    if (people === now.people && goal === now.here) return;
    const from = shown, first = now.people === 0, same = goal === now.here;
    now = { people, here: goal };
    $("online").hidden = false;
    if (same) return draw(); // A run that is under way goes on.
    cancelAnimationFrame(run);
    if (first || calm() || from === goal) { shown = goal; return draw(); }
    const began = performance.now();
    const step = () => {
      const part = Math.min(1, (performance.now() - began) / RUN_MS);
      shown = part === 1 ? goal : Math.round(from + (goal - from) * (1 - (1 - part) ** 3));
      draw();
      if (part < 1) run = requestAnimationFrame(step);
    };
    step();
    const way = goal > from ? 1 : -1;
    here.animate([{ transform: `translateY(${way * 5}px)` }, { transform: "none" }], { duration: RUN_MS / 2, easing: "cubic-bezier(.2,1.6,.4,1)" });
    dot.animate([{ boxShadow: "0 0 0 0 #c6ff00" }, { boxShadow: "0 0 0 12px #c6ff0000" }], { duration: RUN_MS });
  }

  return { update, retell() { if (now.people) draw(); } };
}
