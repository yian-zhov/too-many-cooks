// Everything I have made, and the way back for each version of it.
// `restore(rev, page?)` resolves to "ok" or a word for why not.
import { closeOutside } from "./light-dismiss.js";
import { nameOf } from "./place.js";
import { sayName } from "./timeline.js";

const AGAIN = { has: (word) => word === "too-fast" || word === "retry" || Boolean(word?.startsWith("why-")) }; // For any other answer the fresh list says what is so.
const make = (tag, text = "", className = "") => Object.assign(document.createElement(tag), { textContent: text, className });

export function createWorks({ $, words, here, load, restore }) {
  const { t } = words;
  let places = null, asked = 0;

  function button(word, act) {
    const el = make("button", t(word));
    el.type = "button";
    el.onclick = async () => {
      el.disabled = true;
      const answer = await act();
      if (AGAIN.has(answer)) { el.disabled = false; $("works-say").textContent = t(answer); } else await refresh();
    };
    return el;
  }

  const titleOf = ({ name }) => (name === "*" ? t("piece-layout") : sayName(name, t)); // "*" is where I have put things on that page.

  function version(place, { rev, prompt, at, down }) {
    const el = make("div", "", "version"), text = make("q", prompt ?? ""), when = make("time", new Date(at).toLocaleString(words.lang, { dateStyle: "short", timeStyle: "short" }));
    text.dir = "auto";
    if (prompt === undefined) { // Taken down by the site, which does not say more.
      el.append(when, make("b", t("change-gone")));
      return el;
    }
    el.append(text, when);
    if (down) el.append(make("b", t("change-taken-down", { name: titleOf(place) })));
    else {
      if (rev === place.live) el.append(make("b", t("works-live")));
      else el.append(button("put-back", () => restore(rev)));
      if (place.page !== here() && place.name !== "*") el.append(button("put-here", () => restore(rev, here())));
    }
    return el;
  }

  function item(place) {
    const li = make("li"), [newest, ...older] = place.versions, title = make("h2", `${titleOf(place)} · ${nameOf(place.page, t)}`);
    title.dir = "auto";
    li.append(title, version(place, newest));
    if (older.length) {
      const more = make("details");
      more.append(make("summary", t("works-older", { n: older.length })), ...older.map((v) => version(place, v)));
      li.append(more);
    }
    return li;
  }

  function draw() {
    if (!places) return;
    $("works-say").textContent = places.length ? "" : t("works-none");
    $("works-list").replaceChildren(...places.map(item));
  }

  async function refresh() {
    const mine = ++asked;
    try {
      const list = await load();
      if (mine !== asked) return;
      places = list;
      draw();
    } catch {
      if (mine === asked) $("works-say").textContent = t("retry");
    }
  }

  // The list is thrown away, and asked for again if it is open.
  function forget() {
    asked++;
    places = null;
    $("works-list").replaceChildren();
    if (!$("works").open) return;
    $("works-say").textContent = t("loading");
    refresh();
  }

  closeOutside($("works"));
  $("my-work").onclick = () => {
    $("works").showModal();
    forget();
  };

  return { retell: draw, forget };
}
