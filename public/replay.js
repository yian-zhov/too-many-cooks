// Past moments: the timeline with its marks, before and after, and the whole story in half a minute.
import { createPager } from "./pager.js";
import { nameOf, THEME } from "./place.js";
import { changedNames, kindOf, pickMarks, planSteps, sayName, tell } from "./timeline.js";

const MARK_PX = 26, THUMB_PX = 22, DRAG_MS = 60;

export function createReplay({ $, here, words, getJson, onView, onSplit, translation }) {
  const [what, prompt, when] = $("what").children;
  const { t, number } = words;
  const turn = createPager((rev, page, from, signal) => getJson(`/at?rev=${rev}&page=${page}${from === null ? "" : `&from=${from}`}`, signal));
  let rows = [], at = 0, open = false, entry = null;
  let view = null, comparing = false, run = null, drag = null;
  let epoch = 0; // Goes up when something is taken down or brought back: a list that was asked for before is out of date.
  let told = null; // The change whose prompt can be translated here.

  // Only where the story stands still: while it plays, the next step comes before a translation could.
  function offer(row) {
    const next = run || !row?.prompt ? null : row.rev;
    if (next === told) return;
    told = next;
    $("what-more").replaceChildren(...(next ? [translation(next, prompt, row)] : []));
  }

  function label() {
    const row = rows[at - 1];
    what.textContent = row ? tell(row, t) : t("start");
    what.dataset.kind = row ? kindOf(row) : "";
    prompt.textContent = row?.prompt ?? "";
    when.textContent = [row && nameOf(row.page, t), `${number(at)} / ${number(rows.length)}`, row && new Date(row.at).toLocaleString(words.lang, { dateStyle: "short", timeStyle: "short" })].filter(Boolean).join(" · ");
    offer(row);
    $("seek").value = at;
    $("seek").setAttribute("aria-valuetext", `${when.textContent} ${what.textContent} ${prompt.textContent}`);
    $("prev").disabled = at <= 0;
    $("next").disabled = at >= rows.length;
    $("compare").disabled = at <= 0;
    $("compare").setAttribute("aria-pressed", comparing);
    $("play").textContent = t(run ? "stop" : "play");
  }

  function notice(key) { what.textContent = t(key); what.dataset.kind = ""; prompt.textContent = when.textContent = ""; offer(null); }

  // Code that was taken down is not sent. A sign stands in its place, but not for a theme, which would dress every piece as one.
  function shown(p) {
    if (!p.down) return p;
    if (p.name === THEME) return { ...p, html: "" };
    const sign = document.createElement("p");
    sign.textContent = `🚫 ${sayName(p.name, t)}`;
    return { ...p, html: `<style>:host{display:grid;place-items:center;outline:3px dashed #0b0b0f;outline-offset:-3px;background:#fffc}p{margin:0;padding:.5em 1em;border-radius:99px;background:#0b0b0f;color:#c6ff00;font:800 14px system-ui}</style>${sign.outerHTML}` };
  }

  async function go(n) {
    at = Math.max(0, Math.min(rows.length, n));
    label();
    const both = comparing && at > 0;
    const page = rows[at - 1]?.page ?? here(); // The story moves to wherever the change was.
    let pages;
    try { pages = await turn(both ? [at - 1, at] : [at], page); } catch {
      stop();
      return notice("retry");
    }
    if (!pages) return; // Someone has moved on.
    const [before, after] = [pages[0], pages.at(-1)];
    const changed = both ? changedNames(before, after) : [];
    view = { page, pieces: before.map(shown), after: after.filter((p) => changed.includes(p.name)).map(shown), changed };
    $("cut").hidden = !changed.length;
    onView();
  }

  function stop() { run = null; $("play").textContent = t("play"); }

  async function play() {
    const mine = (run = {});
    comparing = false;
    const { steps, stepMs } = planSteps(rows, at >= rows.length ? 0 : at);
    const began = performance.now();
    // Time leads. On a slow network steps are left out, so the end still comes when promised.
    for (let i = 0; run === mine && i < steps.length;) {
      await go(steps[i]);
      const due = Math.floor((performance.now() - began) / stepMs);
      i = Math.max(i + 1, Math.min(steps.length - 1, due));
      await new Promise((r) => setTimeout(r, Math.max(0, began + i * stepMs - performance.now())));
    }
    if (run === mine) { stop(); label(); }
  }

  function drawMarks() {
    const width = $("marks").clientWidth;
    if (!open || !rows.length || !width) return;
    $("marks").replaceChildren(...pickMarks(rows, MARK_PX / (width - THUMB_PX)).map((m) => {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.kind = m.kind;
      b.style.left = `calc(${THUMB_PX / 2}px + (100% - ${THUMB_PX}px) * ${m.at})`;
      b.title = [tell(m.row, t), m.row.prompt].filter(Boolean).join("\n");
      b.setAttribute("aria-label", b.title);
      b.onclick = () => { stop(); go(m.rev); };
      return b;
    }));
  }
  addEventListener("resize", drawMarks);

  // The whole list, as it is after the last takedown.
  async function freshList() {
    let list, asked;
    do { asked = epoch; list = await getJson("/history"); } while (asked !== epoch);
    return list;
  }

  // Shows the moment after change `rev`, or the latest one. The list is fetched again when it is too old to hold it.
  async function enter(rev = null, compare = false) {
    stop();
    comparing = compare;
    if (!open || rev > rows.length) {
      const mine = (entry = {});
      open = true;
      $("time").hidden = false;
      notice("loading");
      let list;
      try { list = await freshList(); } catch {
        if (mine === entry) notice("retry");
        return;
      }
      if (mine !== entry) return;
      entry = null;
      rows = list;
      $("seek").max = rows.length;
      drawMarks();
    }
    await go(rev ?? rows.length);
  }

  // Something was taken down or brought back. What is gone leaves at once; its rows stay, because the place of a row is its number.
  async function forget({ clean }) {
    const mine = ++epoch;
    turn.forget();
    if (!open || entry) return; // Closed there is nothing left, and a list on its way is asked for again.
    rows = rows.map(clean);
    drawMarks();
    if (run) label(); else go(at);
    try {
      const list = await getJson("/history");
      if (mine !== epoch || !open || entry) return;
      rows = list;
    } catch (e) {
      return console.warn(e.message);
    }
    $("seek").max = rows.length;
    label();
    drawMarks();
  }

  function leave() {
    stop();
    clearTimeout(drag);
    drag = entry = view = null;
    open = comparing = false;
    turn([], null);
    rows = [];
    notice("start");
    $("marks").replaceChildren();
    $("seek").removeAttribute("aria-valuetext");
    $("time").hidden = $("cut").hidden = true;
    onView();
  }

  $("seek").oninput = (e) => {
    stop();
    at = Number(e.target.value);
    label();
    drag ??= setTimeout(() => { drag = null; go(at); }, DRAG_MS);
  };
  $("prev").onclick = () => { stop(); go(at - 1); };
  $("next").onclick = () => { stop(); go(at + 1); };
  $("compare").onclick = () => { stop(); comparing = !comparing; go(at); };
  $("play").onclick = () => { if (run) { stop(); label(); } else play(); };
  $("split").oninput = (e) => { $("cut").style.setProperty("--at", `${e.target.value}%`); onSplit(); };

  function retell() { offer(null); if (open && !entry) { label(); drawMarks(); } }

  // The whole story from the empty page on.
  async function tellAll() {
    await enter(0);
    if (open && !entry) play();
  }

  return { enter, leave, tellAll, retell, forget, get at() { return at; }, get open() { return open; }, get view() { return view && { ...view, split: Number($("split").value) }; } };
}
