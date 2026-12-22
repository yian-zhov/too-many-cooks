// The vote on wiping a page: two answers and the seconds that are left. `cast(page, side)` sends the viewer's choice
// and resolves to whether it counted.
export function createVotes({ $, t, cast }) {
  const picks = new Map(); // page -> the side that counts
  let duels = [];

  function box(d) {
    const el = document.createElement("div");
    el.className = "duel"; el.dataset.page = d.page;
    const make = (side, text) => {
      const b = document.createElement("button");
      b.type = "button"; b.dir = "auto"; b.textContent = text; b.dataset.side = side;
      b.onclick = async () => { if (await cast(d.page, side)) { picks.set(d.page, side); draw(); } };
      return b;
    };
    el.append(make("a", t("keep")), document.createElement("i"), make("b", d.prompt));
    return el;
  }

  function draw() {
    const live = new Set(duels.map((d) => d.page));
    for (const page of picks.keys()) if (!live.has(page)) picks.delete(page);
    for (const el of [...$("duels").children]) if (!live.has(el.dataset.page)) el.remove();
    for (const d of duels) {
      let el = [...$("duels").children].find((e) => e.dataset.page === d.page);
      if (!el) $("duels").append(el = box(d));
      el.querySelector("i").textContent = Math.max(0, Math.ceil((d.until - Date.now()) / 1000));
      for (const b of el.querySelectorAll("button")) b.setAttribute("aria-pressed", picks.get(d.page) === b.dataset.side);
    }
  }
  setInterval(draw, 250);

  return { update(next) { duels = next; draw(); }, retell() { $("duels").replaceChildren(); draw(); } };
}
