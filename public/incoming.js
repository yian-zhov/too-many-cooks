// The server sends everything only once, and then what is new of it.
// This puts every message back together with what came before it on the same stream.
import { filledIn } from "./place.js";
import { applyDelta } from "./text-delta.js";

export function createIncoming() {
  let held = { pieces: [], jobs: [], previews: [], duels: [], pages: [], gone: [] };
  let texts = new Map(); // job id -> the HTML written so far
  const by = (key, list) => new Map(list.map((one) => [one[key], one]));

  // `pieces` lists all that is on the page: { rev } for one that is held already, { rev, box, placed } if it was only moved, one with its `html`, or one with `from`, the rev
  // of the version that is held, and `delta`, which makes its text out of that one's. The server knows what it has sent on this
  // stream, so `from` is always held.
  const whole = (old, { from, delta, ...piece }) => ({ ...piece, html: applyDelta(old.get(from).html, delta) });

  // `jobs` holds what is new of each job, `order` the ids of those that are shown.
  // `drafts` holds [job id, how much of the text to keep, what follows it], `pages` [name, people, or null if it is gone].
  return function read({ drafts = [], news, pieces, jobs = [], order, pages, ...fields }) {
    const before = held;
    held = { ...held, ...fields };
    if (pieces) { const old = by("rev", before.pieces); held.pieces = pieces.map((p) => (p.delta ? whole(old, p) : filledIn(p, old))); }
    if (jobs.length || order) {
      const old = by("id", before.jobs), fresh = by("id", jobs);
      held.jobs = (order ?? [...old.keys()]).map((id) => ({ ...old.get(id), ...fresh.get(id) }));
    }
    if (pages) held.pages = [...new Map([...before.pages, ...pages])].filter(([, n]) => n !== null);
    texts = new Map(held.previews.map(({ id }) => [id, texts.get(id) ?? ""]));
    for (const [id, keep, more] of drafts) texts.set(id, texts.get(id).slice(0, keep) + more);
    return { ...held, ...(news && { news }), previews: held.previews.map((p) => ({ ...p, html: texts.get(p.id) })) };
  };
}
