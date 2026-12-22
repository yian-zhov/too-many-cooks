// The finished changes a viewer has loaded, newest first.
export const KEEP = 200;

export function mergeNews(list, news, keep = KEEP) {
  const fresh = news.filter((r) => !list.length || r.rev > list[0].rev).toReversed();
  if (!fresh.length) return list;
  const joined = !list.length || fresh.at(-1).rev === list[0].rev + 1 ? [...fresh, ...list] : fresh;
  return joined.slice(0, keep);
}

// Puts the changes of one tug between two people together, at the place of the newest. `list` is newest first.
export function mergeTugs(list) {
  const keys = new Map(list.filter((r) => r.tug).map((r) => [r.tug.from, `tug:${r.tug.from}`]));
  const groups = new Map();
  for (const row of list) {
    const key = keys.get(row.tug?.from ?? row.rev) ?? row.rev;
    groups.set(key, [...groups.get(key) ?? [], row]);
  }
  return [...groups].map(([key, rows]) => ({ key, rows }));
}
