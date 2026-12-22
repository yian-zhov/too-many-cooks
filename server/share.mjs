// Links to one change and to the whole replay, and what a chat app shows of them. It reads the tags without running anything.
import { createWords } from "../public/i18n.js";
import { HOME, nameOf } from "../public/place.js";
import { tell } from "../public/timeline.js";
import { escape } from "./language.mjs";

// What the shell opens for a path: { page, rev }, { page, play }, null for an ordinary page, or undefined if there is no such change.
export function sharedAt(path, rows) {
  if (path === "/play") return { page: HOME, play: true };
  if (!path.startsWith("/s/")) return null;
  const rev = /^\/s\/([1-9]\d{0,8})$/.exec(path)?.[1], row = rows[rev - 1];
  return row && { page: row.page, rev: row.rev };
}

// The marks that keep a name in its reading direction are for the page. Some chat apps draw them as boxes.
const plain = (text) => text.replace(/[\u2066-\u2069]/g, "");

export function tagsFor(shared, rows, words, url) {
  const { t, number } = createWords(words), change = shared?.rev && rows[shared.rev - 1];
  // What was taken down, and the takedown itself, look like a link to the site.
  const row = change?.down || ["takedown", "allow"].includes(change?.t) ? null : change;
  const title = row?.prompt ? `${row.prompt} · ${t("title")}` : t("title");
  const text = row ? `${tell(row, t)} · ${nameOf(row.page, t)}` : shared?.play ? `${t("play")} · ${number(rows.length)}` : t("hello");
  const tags = { "og:type": "website", "og:url": url, "og:title": title, "og:description": plain(text), "og:site_name": t("title") };
  return Object.entries(tags).map(([name, value]) => `<meta property="${name}" content="${escape(value)}">`).join("\n");
}
