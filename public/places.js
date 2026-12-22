// Which pages there are, who is on them, and the way to each. Going somewhere moves nobody else.
import { NAME, nameOf, pathOf } from "./place.js";

const WARP_MS = 1000;
const make = (tag, className = "", text = "") => Object.assign(document.createElement(tag), { className, textContent: text });

// Any words become a page name if they can: "Pet Shop" is pet-shop. Null if nothing is left of them.
export function toName(text) {
  const name = text.normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+|-+$/g, "").slice(0, 32).replace(/-+$/, "");
  return NAME.test(name) ? name : null;
}

export function createPlaces({ $, words, visit }) {
  const { t } = words;
  const rows = new Map(); // page -> { li, link, name, people }
  const [label, count] = [make("b"), make("i")];
  label.dir = "auto";
  $("pages").replaceChildren(label, count);
  let now = { page: "home", here: 0, pages: [], busy: new Set() };

  const leaveTo = (page, e) => { $("places").hidePopover(); visit(page, { at: [(100 * e.clientX) / innerWidth || 50, (100 * e.clientY) / innerHeight || 50] }); };

  function row(page) {
    const li = make("li"), link = make("a"), name = make("b"), people = make("span");
    link.href = pathOf(page);
    name.dir = "auto";
    link.onclick = (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // A new tab, as with any link.
      e.preventDefault();
      leaveTo(page, e);
    };
    link.append(name, people);
    li.append(link);
    return { li, link, name, people };
  }

  // `here` is how many people are on this page, `busy` the pages where something is being cooked.
  function draw({ page, here, pages, busy }) {
    now = { page, here, pages, busy };
    const all = pages.some(([name]) => name === page) ? pages : [...pages, [page, here]];
    label.textContent = nameOf(page, t);
    count.textContent = all.length > 1 ? words.number(all.length) : "";
    $("pages").classList.toggle("busy", [...busy].some((name) => name !== page));
    const want = new Set(all.map(([name]) => name));
    for (const [name, { li }] of rows) if (!want.has(name)) { li.remove(); rows.delete(name); }
    for (const [name, n] of all) {
      if (!rows.has(name)) { rows.set(name, row(name)); $("place-list").append(rows.get(name).li); }
      const { link, name: title, people } = rows.get(name);
      title.textContent = nameOf(name, t);
      people.textContent = t("people", { n });
      people.classList.toggle("none", n === 0);
      link.classList.toggle("busy", busy.has(name));
      if (name === page) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current");
    }
  }

  addEventListener("blur", () => $("places").hidePopover()); // A click on the stage is in another document, so it does not close the list by itself.

  $("place-new").onsubmit = (e) => {
    e.preventDefault();
    const name = toName($("place-name").value);
    $("place-rule").hidden = Boolean(name);
    if (!name) return $("place-name").focus();
    $("place-name").value = "";
    leaveTo(name, e);
  };

  // The shell's half of the change of page: a ring from where the visitor clicked, and the name of the new page.
  function warp(page, [x, y]) {
    const ring = make("i"), name = make("b", "", nameOf(page, t));
    name.dir = "auto";
    ring.style.left = `${x}%`;
    ring.style.top = `${y}%`;
    $("warp").replaceChildren(ring, name);
    setTimeout(() => { ring.remove(); name.remove(); }, WARP_MS);
  }

  return { draw, warp, retell: () => draw(now) };
}
