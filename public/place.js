// Where a piece lives. Its identity, in the browser and on the server, is "page/name".
export const HOME = "home";
export const NAME = /^[a-z][a-z0-9-]{0,31}$/;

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
