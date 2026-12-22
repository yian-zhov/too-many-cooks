// Drawn over the stage, from the boxes the server knows: a frame around one piece, and prompts beside fresh changes.
const MAX_TAGS = 4, TAG_MS = 4200;

// A few of the fresh changes, my own first, then the newest. A crowd must not paper over the page.
export function chooseTags(rows, free, isMine) {
  const last = new Map(rows.filter((r) => r.tug).map((r) => [r.tug.from, r.rev])); // Of a tug only the newest round.
  return rows.filter((r) => r.prompt && r.box && r.t !== "held" && (!r.tug || last.get(r.tug.from) === r.rev))
    .toSorted((a, b) => isMine(b) - isMine(a) || b.rev - a.rev).slice(0, free);
}

export function createSpots(layer, { isMine, t }) {
  const frame = document.createElement("div");
  frame.className = "frame";
  frame.hidden = true;
  layer.append(frame);
  let tags = [];

  function point(box) {
    frame.hidden = !box;
    if (!box) return;
    const [x, y, w, h] = box;
    Object.assign(frame.style, { left: `${x}%`, top: `${y}%`, width: `${Math.min(w, 100 - x)}%`, height: `${Math.min(h, 100 - y)}%` });
  }

  const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

  // Both prompts and the round.
  function fight(el, { page, name, prompt, tug }) {
    el.classList.add("tug");
    el.dataset.piece = `${page}/${name}`;
    el.replaceChildren(...[["b", t("round", { n: tug.round })], ["q", prompt], ["q", tug.against]].filter(([, text]) => text).map(([tag, text]) => {
      const part = document.createElement(tag);
      part.dir = "auto";
      part.textContent = text;
      return part;
    }));
  }
  function drop(el) { tags = tags.filter((t) => t !== el); el.remove(); }

  function announce(rows) {
    const fought = new Set(rows.filter((r) => r.tug).map((r) => `${r.page}/${r.name}`));
    tags.filter((el) => fought.has(el.dataset.piece)).forEach(drop); // The newest round takes the place of the one before.
    for (const row of chooseTags(rows, MAX_TAGS - tags.length, isMine)) {
      const el = document.createElement("p"), [x, y, w, h] = row.box;
      el.className = isMine(row) ? "tag own" : "tag";
      el.dir = "auto";
      el.textContent = row.prompt;
      if (row.tug) fight(el, row);
      el.style.setProperty("--x", `${Math.min(100, x + w / 2)}%`);
      el.style.setProperty("--y", `${Math.min(100, h > 60 ? y + h / 2 : y)}%`);
      layer.append(el);
      const clash = () => tags.find((t) => overlaps(t.getBoundingClientRect(), el.getBoundingClientRect()));
      for (let i = 1; i <= MAX_TAGS && clash(); i++) el.style.setProperty("--down", `${i * 46}px`);
      if (clash()) { el.remove(); continue; }
      tags = [...tags, el];
      setTimeout(() => drop(el), TAG_MS);
    }
  }

  function clear() { tags.forEach((el) => el.remove()); tags = []; point(null); }

  return { point, announce, clear };
}
