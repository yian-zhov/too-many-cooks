// Everyone's stickers, above the tray: the field where one is made, how that gets on, and the pack to pick from.
import { orderSticker } from "./sticker-order.js";
import { moving, pictureOf, still } from "./sticker-film.js";

const REFRESH_MS = 15_000, SPREAD_MS = 5_000; // While the pack is open. Browsers do not all ask at the same moment.
const CURSOR = 48;
const REFUSED = { fast: "too-fast", "network-busy": "why-network-busy", busy: "sticker-busy", full: "full", key: "key-bad" };
const KEY_TROUBLE = { "model-key": "key-bad", "model-balance": "key-empty" };
const OWN_WHYS = new Set(["unreadable", "too-big", "not-allowed", "still"]); // The rest are those of a prompt.

const make = (tag, text = "") => Object.assign(document.createElement(tag), { textContent: text });

// `load(path)` gets JSON, `post(body)` sends an order, `order()` is the model and key or null, `askKey({ word, ready })` opens the panel.
// `reactions()` is the tray this belongs to. `mine` is { has(id), add(id) }, and `calm()` says whether motion is unwelcome.
// `report(thing)` opens the form about one sticker, `onGone(ids)` is told which were taken down.
export function createStickers({ $, words, load, post, order, askKey, reactions, mine, calm, report, onGone }) {
  const { t } = words;
  const cells = new Map(); // id -> { el, img, uses, by, art }
  let open = false, rev = null, timer = null, asked = 0, empty = false;
  let busy = false, said = null; // { word, values, wrong, key, usd } about my last order
  let gone = new Set(), flagging = false; // the ids that were taken down, and whether the next click reports a sticker
  let news = null; // the newest line about the one being drawn

  // The pictures are fetched when they come into sight.
  const seen = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) if (isIntersecting) { seen.unobserve(target); artOf(target.dataset.kind); }
  }, { root: $("pack-list"), rootMargin: "80px" });

  function artOf(id) {
    const cell = cells.get(id);
    cell.art ??= load(`/sticker/${id}`).then((art) => {
      cell.img.src = pictureOf(calm() ? still(art, 0) : moving(art));
      return art;
    });
    cell.art.catch((e) => { cell.art = null; console.warn(e.message); });
    return cell.art;
  }

  async function choose(id, detail) {
    try {
      const art = await artOf(id);
      if (open && cells.has(id)) reactions().choose(id, still(art, 0, CURSOR), detail);
    } catch {
      say({ word: "retry", wrong: true });
    }
  }

  const byWhom = ({ id, by }) => (mine.has(id) ? t("mine") : t("sticker-by", { name: by }));

  function cellFor(sticker) {
    const { id, name } = sticker, old = cells.get(id);
    if (old) return old;
    const el = make("button"), img = make("img"), title = make("span", name), by = make("small"), uses = make("b");
    el.type = "button"; el.dataset.kind = id; el.tabIndex = -1;
    img.alt = ""; img.width = img.height = 56;
    title.dir = "auto";
    el.append(img, title, by, uses);
    el.onclick = ({ detail }) => {
      stopAt(el);
      if (!flagging) return choose(id, detail);
      setFlagging(false);
      report({ kind: "sticker", id, text: name });
    };
    const cell = { el, img, uses, by, art: null };
    cells.set(id, cell);
    seen.observe(el);
    return cell;
  }

  function drawPicked() {
    const { picked } = reactions();
    for (const [id, { el }] of cells) el.setAttribute("aria-pressed", id === picked);
  }

  const buttons = () => [...$("pack-list").children];
  function stopAt(el) { for (const b of buttons()) b.tabIndex = b === el ? 0 : -1; }

  function drawList({ stickers: listed }) {
    const stickers = listed.filter(({ id }) => !gone.has(id)); // The server's list may be a little older than the news.
    const there = new Set(stickers.map(({ id }) => id));
    for (const id of cells.keys()) if (!there.has(id)) { cells.delete(id); reactions().drop(id); }
    const list = stickers.map((sticker) => {
      const cell = cellFor(sticker);
      cell.sticker = sticker;
      cell.by.textContent = byWhom(sticker);
      cell.uses.textContent = `×${words.number(sticker.uses)}`;
      return cell.el;
    });
    const before = buttons().find((b) => b.tabIndex === 0);
    // Someone who walks the list with the keyboard must not lose their place.
    if (list.length !== buttons().length || list.some((el, i) => el !== buttons()[i])) {
      const at = document.activeElement;
      $("pack-list").replaceChildren(...list);
      if (list.includes(at)) at.focus();
    }
    if (list.length) stopAt(list.includes(before) ? before : list[0]);
    empty = !list.length;
    drawPicked();
  }

  async function refresh() {
    clearTimeout(timer);
    timer = null;
    const turn = ++asked;
    try {
      const pack = await load("/stickers");
      if (turn !== asked) return;
      rev = pack.rev;
      drawList(pack);
    } catch (e) {
      console.warn(e.message);
      if (turn === asked && !busy) say({ word: "retry", wrong: true });
    }
    draw();
  }

  function draw() {
    $("pack").hidden = !open;
    $("pack-open").setAttribute("aria-expanded", open);
    $("sticker-make").disabled = busy;
    $("pack-none").hidden = !empty;
    $("sticker-bar").hidden = !busy;
    $("pack-flag").hidden = !cells.size;
    $("pack-flag").setAttribute("aria-pressed", flagging);
    const word = busy ? wordFor(news) : said && t(said.word, said.values);
    if ($("sticker-say").textContent !== (word ?? "")) $("sticker-say").textContent = word ?? ""; // Said aloud, so only when it changes.
    $("sticker-say").dataset.kind = !busy && said?.wrong ? "wrong" : "";
    const usd = !busy && typeof said?.usd === "number" ? t("cost", { usd: words.dollars(said.usd) }) : "";
    $("sticker-more").textContent = busy && news?.secs !== undefined ? `${words.seconds(news.secs)} ${news.tail.replace(/\s+/g, " ")}` : usd;
    $("sticker-key").hidden = busy || !said?.key;
  }
  function wordFor(line) {
    if (line?.stage === "queued") return t("ahead", { n: line.ahead });
    return t(line?.stage === "drawing" ? "sticker-drawing" : "stage-thinking");
  }
  function say(next) { said = next; draw(); }
  function setFlagging(on) { flagging = on; say(on ? { word: "report-pick" } : null); }

  function sayWhy({ why, what, usd }) {
    say({ word: OWN_WHYS.has(why) ? `sticker-${why}` : `why-${why}`, values: { what: what ?? "" }, wrong: true, key: KEY_TROUBLE[why], usd });
  }

  async function submit() {
    const prompt = $("sticker-ask").value.trim();
    if (busy) return;
    if (!prompt) return $("sticker-ask").focus();
    const how = order();
    if (!how) return askKey({ word: null, ready: submit });
    busy = true; said = news = null;
    draw();
    let id = null;
    const end = await orderSticker(() => post({ prompt, ...how }), (line) => {
      if (line.id) mine.add((id = line.id));
      if (line.stage) news = line;
      draw();
    });
    busy = false;
    if (end.error) {
      say({ word: REFUSED[end.error] ?? "retry", wrong: true, key: end.error === "key" ? "key-bad" : undefined });
    } else if (end.lost) say({ word: "sticker-lost", wrong: true });
    else if (end.stage === "failed") return sayWhy(end);
    else {
      if ($("sticker-ask").value.trim() === prompt) $("sticker-ask").value = "";
      say({ word: "sticker-done", usd: end.usd });
    }
    if (!open || end.error) return;
    await refresh();
    // Mine is in my hand at once, unless I have picked something else meanwhile.
    if (end.stage === "live" && cells.has(id) && !reactions().picked) await choose(id, 1);
  }

  function show(on) {
    if (on === open) return;
    open = on;
    if (flagging) setFlagging(false);
    clearTimeout(timer);
    timer = null;
    draw();
    if (on) refresh();
  }

  $("pack-open").onclick = ({ detail }) => {
    show(!open);
    if (open && !detail) $("sticker-ask").focus(); // On a phone this would bring up its keyboard over the pack.
  };
  $("pack-flag").onclick = () => setFlagging(!flagging);
  $("sticker-form").onsubmit = (e) => { e.preventDefault(); return submit(); };
  $("sticker-key").onclick = () => askKey({ word: said.key, ready: submit });

  // One stop for Tab; the arrow keys move inside, by rows as they are laid out now.
  $("pack-list").onkeydown = (e) => {
    const all = buttons(), at = all.indexOf(e.target), ahead = document.documentElement.dir === "rtl" ? -1 : 1;
    const top = all[0]?.offsetTop, later = all.findIndex((b) => b.offsetTop > top), row = later < 0 ? all.length : later;
    const way = { ArrowRight: ahead, ArrowLeft: -ahead, ArrowDown: row, ArrowUp: -row, Home: -at, End: all.length - 1 - at }[e.key];
    if (way === undefined || at < 0) return;
    e.preventDefault();
    const next = all[Math.min(all.length - 1, Math.max(0, at + way))];
    stopAt(next);
    next.focus();
  };

  draw();
  return {
    drawPicked, hide: () => show(false),
    // `ids` are all that are down now, on every message.
    gone(ids) {
      const now = new Set(ids), went = ids.filter((id) => !gone.has(id)), came = [...gone].some((id) => !now.has(id));
      gone = now;
      if (went.length) {
        for (const id of went) if (cells.has(id)) { cells.get(id).el.remove(); cells.delete(id); }
        if (buttons().length && !buttons().some((b) => b.tabIndex === 0)) stopAt(buttons()[0]);
        onGone(went);
        draw();
      }
      if (came && open) refresh();
    },
    // The new counts from the server. When the pack itself has changed, an open one is fetched again a little later.
    onNews({ rev: now, uses }) {
      if (!open) return;
      for (const [id, n] of uses) {
        const cell = cells.get(id);
        if (!cell?.sticker) continue;
        cell.sticker = { ...cell.sticker, uses: n };
        cell.uses.textContent = `×${words.number(n)}`;
      }
      if (now !== rev) timer ??= setTimeout(refresh, REFRESH_MS + Math.random() * SPREAD_MS);
    },
    retell() {
      for (const { sticker, by, uses } of cells.values()) { by.textContent = byWhom(sticker); uses.textContent = `×${words.number(sticker.uses)}`; }
      draw();
    },
  };
}
