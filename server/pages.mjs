// Who has changed each page and who has opened pages lately: pure, no I/O. From that it follows who may open one more, and which page
// gives up a piece when the whole site is full. A page exists as long as it has pieces; home always does and belongs to everyone.
// A person is { author, key }: a browser's public id, and the mark of the API key it paid with, or null. Whoever has either in common
// is taken for the same person, so a new browser id alone gains nothing. Marks are kept in memory only, see createKeyMark.
import { HOME, THEME } from "../public/place.js";

// Pages that only their maker has changed. Three is room to try things; whoever wants more needs one other person to join in on one.
export const MOST_OWN = 3;
// Pages one person may open within OPENED_MS, whatever becomes of them. A model takes about a minute for a page, so someone who plays never
// gets there, and it still leaves room to fill the three above twice. Changing a page that is there is not counted.
export const MOST_OPENED = 6, OPENED_MS = 10 * 60_000;
// Prompts of one person that are not done yet, in line and on the stove. The line of 300 is for everyone, so nobody may fill it alone.
export const MOST_PROMPTS = 10;
// Why something is refused. Each has its words in every language, as "why-<code>".
export const REFUSALS = ["own-pages", "pages-fast", "site-full", "server-full", "own-prompts"];
export const refused = (code) => Object.assign(new Error(code), { refusal: code });

export const isSame = (a, b) => a.author === b.author || (a.key !== null && a.key === b.key);
const isOnlyOf = (people, person) => people.every((one) => isSame(one, person));
const isOnePerson = ({ people }) => people.some((one) => isOnlyOf(people, one));

// `pages`: name -> { people, rev }: everyone who has changed it since it began, and its last change. `opened`: { author, key, at }.
export const NO_PAGES = { pages: new Map(), opened: [] };

// Follows one event. `pieces` are those after it, `keyOf(jobId)` is the mark of the key a job was paid with, or null.
export function followPages({ pages, opened }, e, pieces, keyOf) {
  const live = new Set(Object.values(pieces).map((p) => p.page)), name = e.piece?.page ?? e.page;
  const kept = new Map([...pages].filter(([page]) => live.has(page)));
  if (!["put", "remove", "move"].includes(e.t) || !live.has(name)) return { pages: kept, opened };
  const had = kept.get(name), { author, jobId } = e.piece ?? e;
  if (had && e.why) return { pages: kept, opened }; // The site's own doing.
  const person = { author, key: keyOf(jobId) };
  const people = had?.people.some((one) => one.author === person.author && one.key === person.key) ? had.people : [...had?.people ?? [], person];
  kept.set(name, { people, rev: e.rev });
  if (had || e.why || name === HOME) return { pages: kept, opened };
  return { pages: kept, opened: [...opened.filter(({ at }) => e.at - at < OPENED_MS), { ...person, at: e.at }] };
}

// Why this person may not open `page` now, or null. A page that is there is not opened. `underWay` are { author, key, page } of prompts
// that are not done yet: the pages they are about to open count as if they were there. `hasRoom()` says whether the site has room for a page.
export function refusalOf({ pages, opened }, person, page, { underWay, now, hasRoom }) {
  if (page === HOME || pages.has(page)) return null;
  const coming = new Set(underWay.filter((one) => isSame(one, person) && one.page !== HOME && one.page !== page && !pages.has(one.page)).map((one) => one.page));
  const own = [...pages].filter(([name, { people }]) => name !== HOME && isOnlyOf(people, person));
  if (own.length + coming.size >= MOST_OWN) return "own-pages";
  if (opened.filter((one) => isSame(one, person) && now - one.at < OPENED_MS).length + coming.size >= MOST_OPENED) return "pages-fast";
  return hasRoom() ? null : "site-full";
}

const APART = new Set(["background", "effects", THEME]);
export const thingsIn = (list) => list.filter((p) => !APART.has(p.name));
export const oldestOf = (list) => list.toSorted((a, b) => a.at - b.at || a.rev - b.rev)[0];

// The piece of `list` that goes so that `page` can grow, or undefined. Home and pages with people on them never give one up for another
// page. Of the others, those that one person alone has made go first, and among them the one that has waited longest for a change.
export function spareFor(page, list, { pages }, isHere) {
  const free = [...new Set(list.map((p) => p.page))].filter((name) => name !== page && name !== HOME && !isHere(name));
  const stalest = (names) => names.toSorted((a, b) => pages.get(a).rev - pages.get(b).rev)[0];
  const from = stalest(free.filter((name) => isOnePerson(pages.get(name)))) ?? stalest(free);
  const there = list.filter((p) => p.page === from);
  return oldestOf(thingsIn(there)) ?? oldestOf(there); // Backdrops go last.
}
