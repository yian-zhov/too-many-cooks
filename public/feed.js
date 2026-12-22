// The list of what everyone asked for and what came of it. Work in progress is on top.
import { KEEP, mergeNews, mergeTugs } from "./feed-list.js";
import { nameOf } from "./place.js";
import { kindOf, sayName, tell } from "./timeline.js";

const OVER = new Set(["live", "lost"]); // These come back as a finished change.
const UNITS = [["day", 86_400_000], ["hour", 3_600_000], ["minute", 60_000], ["second", 1000]];

export function createFeed({ $, words, isMine, getJson, point, here, visit, compare, translation, flag }) {
  const going = new Map(); // job id -> li
  const rendered = new Map(); // key of an entry -> { li, state }
  const unfolded = new Set(); // keys of the tugs that are open
  const { t } = words;
  const hovers = matchMedia("(hover: hover)");
  let list = [], jobsNow = [], picked = null, loading = false;
  let epoch = 0; // Goes up when something is taken down or brought back: what was asked for before is out of date.

  function sayAgo(at) {
    const ms = Math.max(0, Date.now() - at);
    const [unit, size] = UNITS.find(([, s]) => ms >= s) ?? UNITS.at(-1);
    return new Intl.RelativeTimeFormat(words.lang, { numeric: "auto", style: "short" }).format(-Math.floor(ms / size), unit);
  }

  function pick(li, box) {
    picked?.classList.remove("picked");
    picked = li;
    li?.classList.add("picked");
    point(li && box);
  }

  function item(prompt, own, page) {
    const li = document.createElement("li");
    const [main, text, line, result, where, when] = ["button", "q", "span", "b", "u", "time"].map((tag) => document.createElement(tag));
    main.type = "button";
    text.dir = "auto";
    text.textContent = prompt;
    where.dir = "auto";
    where.textContent = nameOf(page, t);
    line.append(result, where, when);
    if (own) {
      const mark = document.createElement("em");
      mark.textContent = t("mine");
      line.append(mark);
    }
    if (prompt) main.append(text);
    main.append(line);
    li.append(main);
    return { li, main, text, result, where, when };
  }

  function pointsAt(li, main, box) {
    li.onpointerenter = (e) => { if (e.pointerType === "mouse") pick(li, box()); };
    li.onpointerleave = (e) => { if (e.pointerType === "mouse") pick(null); };
    main.onfocus = () => { if (main.matches(":focus-visible")) pick(li, box()); };
    main.onblur = () => { if (picked === li && hovers.matches) pick(null); };
  }

  // Only its place in the list is left. There is nothing to point at and nothing to compare.
  function placeholder(row) {
    const li = document.createElement("li"), line = document.createElement("span"), what = document.createElement("b"), when = document.createElement("time");
    li.dataset.kind = kindOf(row);
    what.textContent = tell(row, t);
    when.dateTime = new Date(row.at).toISOString();
    when.dataset.at = row.at;
    when.textContent = sayAgo(row.at);
    line.append(what, when);
    li.append(line);
    return li;
  }

  function finished(row) {
    if (row.down) return placeholder(row);
    const { li, main, text, result, when } = item(row.prompt ?? "", isMine(row), row.page);
    const box = () => (row.page === here() ? row.box : null); // A box means nothing on another page.
    result.textContent = tell(row, t);
    li.dataset.kind = kindOf(row);
    when.dateTime = new Date(row.at).toISOString();
    when.dataset.at = row.at;
    when.textContent = sayAgo(row.at);
    pointsAt(li, main, box);
    const look = document.createElement("button");
    look.type = "button";
    look.className = "look";
    look.textContent = t("compare");
    look.onclick = () => compare(row);
    // A mouse has already pointed, so its click opens the comparison. A finger points first and then gets a button.
    main.onclick = () => (hovers.matches ? compare(row) : pick(picked === li ? null : li, box()));
    if (row.prompt) li.append(translation(row.rev, text, row));
    li.append(look);
    return li;
  }

  // Two people changing one piece back and forth: a single entry, which unfolds into every round.
  function tug({ key, rows }) {
    const [newest] = rows, { li, main, text, result, when } = item(newest.prompt ?? "", rows.some(isMine), newest.page);
    const against = document.createElement("q"), all = document.createElement("ol");
    against.dir = "auto";
    against.className = "against";
    against.textContent = newest.tug.against ?? ""; // Missing when that prompt was taken down.
    if (newest.tug.against) main.insertBefore(against, main.lastElementChild);
    result.textContent = `${t("round", { n: newest.tug.round })} · ${sayName(newest.name, t)}`;
    li.dataset.kind = "tug";
    when.dateTime = new Date(newest.at).toISOString();
    when.dataset.at = newest.at;
    when.textContent = sayAgo(newest.at);
    pointsAt(li, main, () => (newest.page === here() ? newest.box : null));
    const show = () => { all.hidden = !unfolded.has(key); main.setAttribute("aria-expanded", !all.hidden); };
    main.onclick = () => { if (!unfolded.delete(key)) unfolded.add(key); show(); };
    all.append(...rows.map(finished));
    show();
    if (newest.prompt) li.append(translation(newest.rev, text, newest));
    li.append(all);
    return li;
  }

  // What of an entry can change once it is there.
  const stateOf = (rows) => rows.map((r) => `${r.rev}${r.down ? " gone" : ""}${r.tug?.against ? " tug" : ""}`).join();

  function drawList() {
    const shown = list.filter((row) => row.t !== "takedown" && row.t !== "allow"); // The placeholders say it already.
    const entries = mergeTugs(shown), want = new Map(entries.map((e) => [e.key, stateOf(e.rows)]));
    for (const [key, { li, state }] of rendered) if (want.get(key) !== state) { if (li === picked || li.contains(picked)) pick(null); li.remove(); rendered.delete(key); }
    let before = null;
    for (const entry of entries.toReversed()) {
      if (!rendered.has(entry.key)) {
        const li = entry.rows[0].tug ? tug(entry) : finished(entry.rows[0]);
        rendered.set(entry.key, { li, state: want.get(entry.key) });
        $("log").insertBefore(li, before);
      }
      before = rendered.get(entry.key).li;
    }
    const [newest] = shown;
    $("latest").textContent = newest ? newest.prompt ?? tell(newest, t) : "";
    $("older").hidden = !list.length || list.at(-1).rev === 1;
  }

  function drawGoing(jobs) {
    const now = jobs.filter((j) => !OVER.has(j.stage));
    const ids = new Set(now.map((j) => j.id));
    for (const [id, { li }] of going) if (!ids.has(id)) { if (picked === li) pick(null); li.remove(); going.delete(id); }
    for (const j of now) {
      if (!going.has(j.id)) {
        const made = item(j.prompt, isMine({ job: j.id }), j.page);
        pointsAt(made.li, made.main, () => made.box);
        made.main.onclick = () => (made.page === here() ? pick(made.li, made.box) : visit(made.page));
        made.li.append(flag({ kind: "job", id: j.id, text: j.prompt }, made.text));
        going.set(j.id, made);
        $("going").append(made.li);
      }
      const made = going.get(j.id);
      made.page = j.page;
      made.box = j.page === here() ? j.box : null;
      const place = nameOf(j.page, t);
      if (made.where.textContent !== place) made.where.textContent = place;
      const text = [t(`stage-${j.stage}`), j.why && t(`why-${j.why}`)].filter(Boolean).join(" · ");
      if (made.result.textContent !== text) made.result.textContent = text;
      made.li.dataset.kind = j.stage;
    }
  }

  function update(jobs, news) {
    jobsNow = jobs;
    drawGoing(jobs);
    if (!news) return;
    // Whoever is reading further down keeps what they have loaded.
    list = mergeNews(list, news, $("scroll").scrollTop > 0 ? Infinity : KEEP);
    drawList();
  }

  function retell() {
    pick(null);
    for (const made of [going, rendered]) made.clear();
    $("going").replaceChildren();
    $("log").replaceChildren();
    drawGoing(jobsNow);
    drawList();
  }

  async function older() {
    if (loading || !list.length || list.at(-1).rev === 1) return;
    loading = true;
    $("older").textContent = t("loading");
    try {
      let last, rows, asked;
      do {
        asked = epoch; last = list.at(-1).rev;
        rows = await getJson(`/history?before=${last}`);
      } while (asked !== epoch);
      if (list.at(-1).rev === last) list = [...list, ...rows.toReversed()]; // The list may have started over meanwhile.
      drawList();
    } catch {
      $("older").textContent = t("retry");
    } finally {
      loading = false;
    }
  }
  $("older").onclick = older;

  // Something was taken down or brought back. What is gone leaves the list at once, then the rows it holds are asked for again:
  // only the server knows which tugs quote that prompt, and what the rows of one that came back say.
  async function forget({ clean }) {
    const mine = ++epoch;
    list = list.map(clean).map((row) => (row.tug ? { ...row, tug: { round: row.tug.round, from: row.tug.from } } : row));
    drawList();
    if (!list.length) return;
    const fresh = new Map(), oldest = list.at(-1).rev;
    try {
      for (let before = list[0].rev + 1; before > oldest;) {
        const rows = await getJson(`/history?before=${before}`);
        if (mine !== epoch) return;
        for (const row of rows) fresh.set(row.rev, row);
        before = rows[0].rev;
      }
    } catch (e) {
      return console.warn(e.message);
    }
    list = list.map((row) => fresh.get(row.rev) ?? row);
    drawList();
  }

  new IntersectionObserver(([end]) => { if (end.isIntersecting) older(); }, { root: $("scroll"), rootMargin: "200px" }).observe($("older"));
  setInterval(() => { for (const el of $("log").querySelectorAll("time")) el.textContent = sayAgo(Number(el.dataset.at)); }, 10_000);

  $("feed").open = matchMedia("(min-width: 900px)").matches;
  return { update, retell, forget };
}
