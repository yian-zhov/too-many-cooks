// What the keeper reads, made of elements. Everything strangers wrote goes in as text, never as HTML.
export const REASONS = { illegal: "Illegal", privacy: "Someone's privacy", scam: "Scam", other: "Something else" };

// A name with a dash, and "role", are attributes; all others are properties.
export function el(tag, set = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(set)) if (/-|^role$/.test(name)) node.setAttribute(name, value); else node[name] = value;
  node.append(...kids);
  return node;
}
// In its own direction, so that it cannot reorder the words around it.
const theirs = (tag, text, set = {}) => el(tag, { className: "theirs", dir: "auto", ...set }, text);

export const titleOf = (text) => text || "(its text was not kept)";
const when = (at) => new Date(at).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });
const people = (n) => (n === 1 ? "1 person" : `${n} people`);
const why = (reasons) => Object.entries(reasons).map(([reason, n]) => `${REASONS[reason]}: ${n}`).join(", ");
const state = ({ state: now, count }) => ({ down: "Taken down", ignored: "Ignored", open: count ? "Waiting" : "Not down" })[now];
const from = ({ kind, page }) => (kind === "sticker" ? ["Sticker"] : ["Prompt", ...(page ? [`page ${page}`] : [])]);

export const rowId = ({ kind, id }) => `row-${kind}-${id}`;
export const versionId = (id) => `version-${id}`;

export function row(item, { current, open }) {
  const { count, reasons, at, text } = item;
  return el("li", {}, el("button", { type: "button", id: rowId(item), onclick: open, ...(current && { "aria-current": "true" }) },
    theirs("b", titleOf(text)),
    el("span", {}, [people(count), why(reasons)].filter(Boolean).join(" \u00b7 ")),
    el("small", {}, [...from(item), ...(at ? [when(at)] : []), state(item)].join(" \u00b7 "))));
}

export const facts = (item) => [...from(item), state(item), item.count ? `Reported by ${people(item.count)}` : "Nobody has reported it"].join(" \u00b7 ");

const button = (text, onclick, set) => el("button", { type: "button", onclick, ...set }, text);
// Down or not is the one thing to change. Ignoring needs a report that nobody has looked at.
export function actions({ state: now, count }, act, set) {
  if (now === "down") return [button("Undo the takedown", () => act("allow"), set)];
  return [button("Take down", () => act("takedown"), { className: "danger", ...set }), ...(now === "open" && count ? [button("Ignore", () => act("ignore"), set)] : [])];
}

const section = (title, ...kids) => el("section", {}, el("h3", {}, title), ...kids);
const list = (...kids) => el("ul", { role: "list" }, ...kids);
const fold = (title, text) => el("details", {}, el("summary", {}, title), theirs("pre", text, { tabIndex: 0, role: "region", "aria-label": title }));

function version(v, { act, open }) {
  const id = versionId(v.id), about = { "aria-describedby": id };
  return el("li", {}, theirs("p", titleOf(v.prompt), { id, tabIndex: -1 }),
    el("small", {}, [`${v.name} on page ${v.page}`, when(v.at), v.state === "down" ? "Taken down" : v.live ? "On the page now" : "Replaced since"].join(" \u00b7 ")),
    el("div", { className: "buttons" }, button("Look at it", () => open(v.id), about), ...actions({ state: v.state, count: 0 }, (action) => act(v.id, action), about)));
}

// The later versions that began with this one or had it mixed in. They stand above the preview, because each needs a decision of its own.
export function holders({ versions = [] }, does) {
  const those = versions.filter((v) => v.holds);
  return those.length ? [section("Later versions that may still hold some of it", el("p", {}, "They began with this one or were merged with it. Taking this one down leaves them up."), list(...those.map((v) => version(v, does))))] : [];
}
export const stillUp = ({ versions = [] }) => versions.filter((v) => v.holds && v.state !== "down").length;

// Everything below the preview.
export function more({ kind, count, reasons, notes, html, code, pieces, moved = [], data, versions }, does) {
  const reported = count ? [section("Reasons", list(...Object.entries(reasons).map(([reason, n]) => el("li", {}, `${REASONS[reason]}: ${n}`))))] : [];
  const noted = notes.length ? [section("What they wrote", list(...notes.map(({ reason, note, at }) => el("li", {}, theirs("p", note), el("small", {}, `${REASONS[reason]} \u00b7 ${when(at)}`)))))] : [];
  if (kind === "sticker") return [...reported, ...noted];
  const others = versions.filter((v) => !v.holds);
  return [
    ...reported, ...noted,
    ...(pieces.length ? [section("Where it went", list(...pieces.map(({ page, name, live }) => el("li", {}, `${name} on page ${page} \u00b7 ${live ? "there now" : "not there now"}`))))] : []),
    ...(moved.length ? [section("What it moved", list(...moved.map((name) => el("li", {}, name))))] : []),
    ...(others.length ? [section("Other versions of the same piece", el("p", {}, "Each is taken down by itself."), list(...others.map((v) => version(v, does))))] : []),
    ...(html === null ? [] : [fold("Code", html)]),
    ...(code ? [fold("Server code", code)] : []),
    ...(data.length ? [fold("Shared data", data.map(([piece, key, json]) => `${piece}  ${key} = ${json}`).join("\n"))] : []),
  ];
}
