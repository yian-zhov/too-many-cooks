// Who has changed each page and who has opened pages lately: pure, no I/O. From that it follows who may open one more, and which page
// gives up a piece when the whole site is full. A page exists as long as it has pieces; home always does and belongs to everyone.
// A person is { author, address }: a browser's public id, and the mark of the address it was at, or null if that is not known. Only the id
// says who somebody is, because a whole school may share an address. But an id costs nothing, so there are limits for an address too, wide
// enough for many people. Marks are kept in memory only, see createAddressMark.
import { HOME, THEME } from "../public/place.js";

// Pages that only their maker has changed. Three is room to try things; whoever wants more needs one other person to join in on one.
export const MOST_OWN = 3;
// Pages one person may open within OPENED_MS, whatever becomes of them. A model takes about a minute for a page, so someone who plays never
// gets there, and it still leaves room to fill the three above twice. Changing a page that is there is not counted.
export const MOST_OPENED = 6, OPENED_MS = 10 * 60_000;
export const MOST_OPENED_AROUND = 60; // from one address: a school class may each open one at the same time
// Prompts of one person that are not done yet, in line and on the stove. The line of 300 is for everyone, so nobody may fill it alone.
export const MOST_PROMPTS = 10;
export const MOST_AROUND = 60; // from one address
// Why something is refused. Each has its words in every language, as "why-<code>".
export const REFUSALS = ["own-pages", "pages-fast", "site-full", "server-full", "own-prompts", "network-busy", "day-full"];
export const refused = (code) => Object.assign(new Error(code), { refusal: code });

const by = ({ author }) => (one) => one.author === author;
const around = ({ address }) => (one) => address !== null && one.address === address;
// How many in a list of { author, address } are this browser's, how many come from its address, and how many there are.
export const countOf = (list, person) => ({ author: list.filter(by(person)).length, address: list.filter(around(person)).length, site: list.length });
// Nothing is refused by this, it only says what goes first when the site is full. So here an address is taken for one person.
const isOnePerson = ({ people }) => people.some((one) => people.every((other) => by(one)(other) || around(one)(other)));

// `pages`: name -> { people, rev }: everyone who has changed it since it began, and its last change. `opened`: { author, address, at }.
export const NO_PAGES = { pages: new Map(), opened: [] };

// Follows one event. `pieces` are those after it, `address` is the mark of where it was asked for, or null.
export function followPages({ pages, opened }, e, pieces, address) {
  const live = new Set(Object.values(pieces).map((p) => p.page)), name = e.piece?.page ?? e.page;
  const kept = new Map([...pages].filter(([page]) => live.has(page)));
  if (!["put", "remove", "move"].includes(e.t) || !live.has(name)) return { pages: kept, opened };
  const had = kept.get(name), { author } = e.piece ?? e;
  if (had && e.why) return { pages: kept, opened }; // The site's own doing.
  const person = { author, address };
  const people = had?.people.some((one) => one.author === author && one.address === address) ? had.people : [...had?.people ?? [], person];
  kept.set(name, { people, rev: e.rev });
  if (had || e.why || name === HOME) return { pages: kept, opened };
  return { pages: kept, opened: [...opened.filter(({ at }) => e.at - at < OPENED_MS), { ...person, at: e.at }] };
}

// Why this person may not open `page` now, or null. A page that is there is not opened. `underWay` are { author, address, page } of prompts
// that are not done yet: the pages they are about to open count as if they were there. `hasRoom()` says whether the site has room for a page.
export function refusalOf({ pages, opened }, person, page, { underWay, now, hasRoom }) {
  if (page === HOME || pages.has(page)) return null;
  const coming = underWay.filter((one) => one.page !== HOME && one.page !== page && !pages.has(one.page)), lately = opened.filter((one) => now - one.at < OPENED_MS);
  const comingFrom = (those) => new Set(coming.filter(those).map((one) => one.page)).size;
  const own = [...pages].filter(([name, { people }]) => name !== HOME && people.every(by(person)));
  if (own.length + comingFrom(by(person)) >= MOST_OWN) return "own-pages";
  if (lately.filter(by(person)).length + comingFrom(by(person)) >= MOST_OPENED) return "pages-fast";
  if (lately.filter(around(person)).length + comingFrom(around(person)) >= MOST_OPENED_AROUND) return "network-busy";
  return hasRoom() ? null : "site-full";
}

const APART = new Set(["background", "effects", THEME]);
export const thingsIn = (list) => list.filter((p) => !APART.has(p.name));
export const oldestOf = (list) => list.toSorted((a, b) => a.at - b.at || a.rev - b.rev)[0];

// The piece of `list` that goes so that `page` can grow, or undefined. Home and pages with people on them never give one up for another
// page. Of the others, those that one person or one address alone has made go first, and among them the one that has waited longest for a change.
export function spareFor(page, list, { pages }, isHere) {
  const free = [...new Set(list.map((p) => p.page))].filter((name) => name !== page && name !== HOME && !isHere(name));
  const stalest = (names) => names.toSorted((a, b) => pages.get(a).rev - pages.get(b).rev)[0];
  const from = stalest(free.filter((name) => isOnePerson(pages.get(name)))) ?? stalest(free);
  const there = list.filter((p) => p.page === from);
  return oldestOf(thingsIn(there)) ?? oldestOf(there); // Backdrops go last.
}
