// Reactions people throw at a page. They live until the next lot goes out: nothing is stored, logged or part of the history.
// Everyone on a page is sent the same bytes, written once. The more people there are, the harder it is merged.
import { NAME } from "../public/place.js";
import { createLimiter } from "./limiter.mjs";

export const MAX_HITS = 20; // in one request
export const SPOTS = 5; // places sent for one kind; the rest is only a number
export const VIEWER_BYTES = 10_000; // for one viewer in one second
export const SITE_BYTES = 5_000_000; // for all viewers together in one second: 2,500 each when they are 2,000
export const WRITES_PER_TICK = 1000; // With more viewers than this, a lot goes out every second tick, then every third...
const SITE_REQUESTS = 2000; // in one second, when everybody throws without a pause
const PER_SECOND = 10, BURST = 20; // for one person
const TICKS = 10; // in one second
const NEWS_SHARE = 0.2; // of the bytes, at most, for news of the stickers

// How long a browser collects before it sends again, in ms.
export const waitFor = (viewers) => Math.max(200, Math.ceil((viewers * 1000) / SITE_REQUESTS));

const isPercent = (n) => Number.isFinite(n) && n >= 0 && n <= 100;
const tenth = (n) => Math.round(n * 10) / 10;
const envelope = (rows) => `event: react\ndata: [${rows}]\n\n`;

// Rows of [kind, how many, x, y, x, y...]. The numbers go first, the biggest crowd before the others; what room is left
// goes to places, one for each kind before any gets a second.
function write(kinds, room) {
  let left = room - envelope("").length;
  const fits = (text) => { if (text.length > left) return false; left -= text.length; return true; };
  let rows = [...kinds].toSorted(([, a], [, b]) => b.count - a.count)
    .map(([kind, { count, spots }]) => ({ spots, text: `${JSON.stringify(kind)},${count}` })).filter(({ text }) => fits(`[${text}],`));
  for (let i = 0; i < SPOTS; i++) rows = rows.map(({ spots, text }) => ({ spots, text: spots[i] && fits(`,${spots[i]}`) ? `${text},${spots[i]}` : text }));
  return rows.length ? envelope(rows.map(({ text }) => `[${text}]`).join()) : "";
}

// `knows(kind)` says whether there is such a reaction. A kind is an id in plain ASCII, never a picture or a text. `used(kind)` is told
// of each one that is thrown. `news(room)` gives an event for all pages, of at most `room` ASCII characters, or "": it shares the budget.
export function createReactions({ knows, used = () => {}, news = () => "", now = Date.now, random = Math.random }) {
  const allows = createLimiter({ perSecond: PER_SECOND, burst: BURST, now });
  let pages = new Map(); // page -> kind -> { count, spots }
  let ticks = 0;

  const isHit = (hit) => Array.isArray(hit) && hit.length === 3 && typeof hit[0] === "string" && knows(hit[0]) && isPercent(hit[1]) && isPercent(hit[2]);

  // How many were taken, or null for a request that makes no sense.
  function add(person, body) {
    const { page, hits } = body ?? {};
    if (typeof page !== "string" || !NAME.test(page)) return null;
    if (!Array.isArray(hits) || !hits.length || hits.length > MAX_HITS || !hits.every(isHit)) return null;
    const taken = hits.filter(() => allows(person));
    if (!taken.length) return 0;
    const kinds = pages.get(page) ?? new Map();
    pages.set(page, kinds);
    for (const [kind, x, y] of taken) {
      const all = kinds.get(kind) ?? { count: 0, spots: [] };
      kinds.set(kind, all);
      // Every one has the same chance to be among the few places that are kept.
      const at = all.count < SPOTS ? all.count : Math.floor(random() * (all.count + 1));
      if (at < SPOTS) all.spots[at] = [tenth(x), tenth(y)];
      all.count++;
      used(kind);
    }
    return taken.length;
  }

  // Forgets the throws of one kind that have not gone out yet.
  function drop(kind) {
    pages = new Map([...pages].map(([page, kinds]) => [page, new Map([...kinds].filter(([k]) => k !== kind))]).filter(([, kinds]) => kinds.size));
  }

  const nothing = () => null;

  // Called every tick. Gives a function from a page to the bytes for everyone on it, or null.
  function take(viewers) {
    const beat = Math.max(1, Math.ceil(viewers / WRITES_PER_TICK));
    if (++ticks < beat) return nothing;
    const room = Math.floor((Math.min(VIEWER_BYTES, SITE_BYTES / Math.max(1, viewers)) * beat) / TICKS);
    const told = news(Math.floor(room * NEWS_SHARE));
    if (!told && !pages.size) return nothing;
    ticks = 0;
    const bytes = (text) => (text ? Buffer.from(text) : null);
    const elsewhere = bytes(told), here = new Map([...pages].map(([page, kinds]) => [page, bytes(told + write(kinds, room - told.length))]));
    pages = new Map();
    return (page) => here.get(page) ?? elsewhere;
  }

  return { add, drop, take };
}
