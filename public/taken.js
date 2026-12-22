// Says at once when a prompt takes one of my pieces or covers some of my changes in it, and gives my version back with one click.
// It may be a prompt of my own that was written while the other one was.
// `restore(rev)` resolves to "ok" or a word for what went wrong; `isMine(row)` knows my own changes.
// `onDraw` is called after every change to what is shown.
import { nameOf } from "./place.js";
import { sayName } from "./timeline.js";

const MOST = 2; // on the screen: it must not wall off the page
const SAY = { put: "taken-changed", remove: "taken-removed", wipe: "taken-wiped" };
const AGAIN = { has: (word) => word === "too-fast" || word === "retry" || Boolean(word?.startsWith("why-")) }; // Worth another try. Anything else means there is nothing left to bring back.

const make = (tag, text = "") => Object.assign(document.createElement(tag), { textContent: text });

export function createTaken({ $, words, isMine, here, restore, onDraw }) {
  const { t } = words;
  let notes = []; // { t, page, prompt, round, lost: [{ name, rev }], places, word }, newest first; no prompt if it was taken down

  function row(note) {
    const li = make("li"), what = make("b"), prompt = make("q", note.prompt ?? ""), back = make("button", t("take-back")), close = make("button", "✕");
    const names = note.lost.map(({ name }) => sayName(name, t)).join(", ");
    const said = [note.round && t("round", { n: note.round }), note.places ? t("taken-places", { n: note.places, name: names }) : t(SAY[note.t], { name: names }), note.page !== here() && nameOf(note.page, t)];
    what.textContent = said.filter(Boolean).join(" · ");
    prompt.dir = "auto";
    back.type = close.type = "button";
    back.className = "back";
    close.className = "close";
    close.setAttribute("aria-label", t("close"));
    close.onclick = () => { notes = notes.filter((n) => n !== note); draw(); };
    back.onclick = () => bringBack(note, back);
    li.append(what, ...(note.prompt ? [prompt] : []), back, close);
    if (note.word) li.append(make("small", t(note.word)));
    return li;
  }

  function draw() {
    $("taken").replaceChildren(...notes.slice(0, MOST).map(row));
    onDraw();
  }

  async function bringBack(note, button) {
    button.disabled = true;
    let word;
    while (note.lost.length && !AGAIN.has(word)) {
      word = await restore(note.lost[0].rev);
      if (!AGAIN.has(word)) note.lost = note.lost.slice(1);
    }
    note.word = word;
    notes = notes.filter((n) => n.lost.length);
    draw();
  }

  // `taken` is what I have just lost, `news` every fresh change: a piece that is mine again needs no note.
  function update(taken, news) {
    const same = (a) => (b) => a.page === b.page && a.name === b.name;
    const mine = news.filter((r) => r.t === "put" && isMine(r));
    if (!taken.length && !mine.some((r) => notes.some((n) => n.lost.some((l) => same(r)({ page: n.page, ...l }))))) return;
    const over = [...taken, ...mine];
    const kept = notes.map((n) => Object.assign(n, { lost: n.lost.filter((l) => !over.some(same({ page: n.page, ...l }))) }));
    // One wipe is one note, however many pieces went with it. A piece that was hit several times is one note too, about its last version.
    const fresh = new Map();
    for (const { rev, name, ...what } of taken) {
      const key = what.t === "wipe" ? what.page : `${what.page}/${name}`;
      const had = fresh.get(key), one = { name, rev };
      if (what.t === "wipe") fresh.set(key, { ...what, lost: [...had?.lost ?? [], one] });
      else fresh.set(key, { ...what, places: had && what.places ? had.places && had.places + what.places : what.places, lost: [one] });
    }
    notes = [...[...fresh.values()].toReversed(), ...kept].filter((n) => n.lost.length);
    draw();
  }

  // Something was taken down. A note does not know which job its prompt was, so every note loses it; what I lost can still come back.
  function forget() {
    if (!notes.length) return;
    notes = notes.map((n) => Object.assign(n, { prompt: undefined })); // The same objects, because bringBack() may be at work on one.
    draw();
  }

  return { update, forget, retell: draw };
}
