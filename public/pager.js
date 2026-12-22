// Turns the page to past moments. Only the newest call gets an answer: earlier ones are aborted and get null.
// forget() throws away what the viewer holds, and the answer that is on its way.
// load(rev, page, from, signal) resolves to pieces, where one the viewer already holds from moment `from` is just { rev }, or { rev, box, placed } if it lay elsewhere.
import { filledIn } from "./place.js";

export function createPager(load) {
  let latest = new AbortController();
  const NOTHING = { rev: null, page: null, pieces: [] };
  let held = NOTHING;

  async function turn(revs, page) {
    latest.abort();
    const mine = (latest = new AbortController());
    const { rev: from, pieces } = held.page === page ? held : { rev: null, pieces: [] };
    const known = new Map(pieces.map((p) => [p.rev, p]));
    try {
      const moments = await Promise.all(revs.map((rev) => load(rev, page, from, mine.signal)));
      if (mine.signal.aborted) return null;
      const full = moments.map((moment) => moment.map((p) => filledIn(p, known)));
      if (revs.length) held = { rev: revs.at(-1), page, pieces: full.at(-1) };
      return full;
    } catch (e) {
      if (mine.signal.aborted) return null;
      throw e;
    }
  }
  return Object.assign(turn, { forget() { latest.abort(); held = NOTHING; } });
}
