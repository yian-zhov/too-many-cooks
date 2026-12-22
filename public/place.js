// Where a piece lives. Its identity, in the browser and on the server, is "page/name".
// What is on a page is named by `rev` and `placed` together: the version of a piece, and the move that put it where it is, if one did.
export const HOME = "home";
export const NAME = /^[a-z][a-z0-9-]{0,31}$/;
// The special piece that holds a page's theme: one style sheet for the insides of every piece on it. NAME allows no "@", so no other piece has this name.
export const THEME = "@theme";

export const isSame = (a, b) => a?.rev === b?.rev && a?.placed === b?.placed;
// A piece as the server sends it, with what the browser has of it by its rev: whole, or { rev } if nothing is new, or { rev, box, placed } if it was
// only moved. That one is a new object, without `placed` if no move holds it there any more.
export function filledIn(sent, held) {
  if (sent.name) return sent;
  if (!sent.box) return held.get(sent.rev);
  const { placed: _, ...piece } = held.get(sent.rev);
  return { ...piece, ...sent };
}

export const idOf = (page, name) => `${page}/${name}`;
export const pathOf = (page) => (page === HOME ? "/" : `/p/${page}`);

// The page an address stands for, or null.
export function pageOf(path) {
  if (path === "/") return HOME;
  const name = /^\/p\/([^/]+)$/.exec(path)?.[1];
  return NAME.test(name ?? "") ? name : null;
}

// A page's name for people. Only "home" is ours; the others are the crowd's words.
export const nameOf = (page, t) => (page === HOME ? t("page-home") : page);
