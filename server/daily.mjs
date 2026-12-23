// How much the history may grow in one day (UTC), by each browser, by each address and by everyone together. It is kept for good and all of it
// is in memory, and nothing else stops someone who pays for no model. What is counted is what a change adds to the log: its code, its notes
// and what else is said about it. After a restart what a browser and the site have used is read from the log; addresses are not in it and begin anew.
export const DAY_MS = 86_400_000;
export const MOST_DAILY = { author: 2_000_000, address: 20_000_000, site: 200_000_000 };
export const dayOf = (at) => Math.floor(at / DAY_MS);

export function createDaily({ most = MOST_DAILY, now = Date.now } = {}) {
  let day, authors, addresses, site;
  function turnTo(today) {
    if (day === today) return;
    day = today;
    [authors, addresses, site] = [new Map(), new Map(), 0];
  }
  const more = (map, who, bytes) => map.set(who, (map.get(who) ?? 0) + bytes);
  const isOver = (map, who, limit) => (map.get(who) ?? 0) >= limit;

  return {
    // `address` is the mark of where it was asked for, or null if that is not known. What the site does by itself is nobody's.
    add(e, address) {
      const { author } = e.piece ?? e;
      if (e.why || !author) return;
      turnTo(dayOf(e.at));
      const bytes = Buffer.byteLength(JSON.stringify(e));
      more(authors, author, bytes);
      if (address !== null) more(addresses, address, bytes);
      site += bytes;
    },
    // Whether this person has to wait for the next day. Asked before a change is paid for. One that was let in still lands, so the limits
    // can be passed by what is being cooked at that moment.
    isUsedUp({ author, address }) {
      turnTo(dayOf(now()));
      return isOver(authors, author, most.author) || isOver(addresses, address, most.address) || site >= most.site;
    },
  };
}
