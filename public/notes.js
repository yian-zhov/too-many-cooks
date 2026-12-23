// The bars above the prompt: two at most, and the open tray is one of them, so the page stays in sight on a phone.
// The rest wait, and come up when a line is free. Whoever has drawn something there calls fit().
const LINES = 2;

export function createNotes($) {
  return function fit() {
    const [lost, ...moreLost] = $("taken").children, [cooking, ...moreCooking] = $("mine").children;
    const wanted = [lost, $("react-hint"), $("burnt"), $("held"), cooking, $("answering"), $("again"), ...moreLost, ...moreCooking].filter((el) => el && !el.hidden);
    const tray = !$("tray").hidden, shown = new Set(wanted.slice(0, tray ? LINES - 1 : LINES));
    // From top to bottom, as they stand in the page. With the tray closed, the lowest shares its line with the button.
    const lowest = tray ? null : [...$("taken").children, $("burnt"), $("held"), ...$("mine").children, $("answering"), $("react-hint"), $("again")].findLast((el) => shown.has(el));
    for (const el of wanted) {
      el.classList.toggle("waits", !shown.has(el));
      el.classList.toggle("beside", el === lowest);
    }
  };
}
