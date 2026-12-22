// What is taken down, read from the rows of the list of changes. A row that was sent once is not sent again without its words,
// so a browser has to take them out itself. A takedown and its undo are rows too: { rev, t: "takedown" | "allow", job }.
const isMark = (row) => row.t === "takedown" || row.t === "allow";
const finalMarks = (rows) => new Map(rows.filter(isMark).map((r) => [r.job, r.t]));

// `load()` resolves to the whole list. `onChange({ went, came, clean })` gets two sets of job ids and is called at once, before read() returns,
// unless rows are missing. `clean(row)` is what may still be known of a row.
export function createDown({ load, onChange }) {
  let down = new Set(), last = null, waiting = [], busy = false;

  const has = (job) => down.has(job);
  const clean = (row) => (row.job !== undefined && has(row.job) && !isMark(row) ? { rev: row.rev, t: row.t, page: row.page, at: row.at, down: true } : row);

  // `rows` follow what was read before without a gap, so the first mark of a job also tells how it was until then.
  function apply(rows) {
    const first = finalMarks(rows.toReversed()), final = finalMarks(rows);
    const turned = (t) => new Set([...final].filter(([job, end]) => end === t && first.get(job) === t).map(([job]) => job));
    const went = turned("takedown"), came = turned("allow");
    down = new Set([...down, ...went].filter((job) => !came.has(job)));
    last = rows.at(-1).rev;
    if (went.size || came.size) onChange({ went, came, clean });
  }

  // The rows at the front of `waiting` that follow each other from `last` on.
  function take() {
    const end = waiting.findIndex((row, i) => row.rev !== last + 1 + i);
    const next = end < 0 ? waiting : waiting.slice(0, end);
    waiting = waiting.slice(next.length);
    return next;
  }
  const join = (rows) => [...new Map([...rows, ...waiting].map((row) => [row.rev, row])).values()].filter((row) => row.rev > last).sort((a, b) => a.rev - b.rev);

  async function read(rows) {
    if (!rows.length) return;
    if (last === null) { // Nobody holds anything yet, so there is nobody to tell.
      down = new Set([...finalMarks(rows)].filter(([, t]) => t === "takedown").map(([job]) => job));
      last = rows.at(-1).rev;
      return;
    }
    waiting = join(rows);
    if (busy) return;
    busy = true;
    try {
      while (waiting.length) {
        const next = take();
        if (next.length) { apply(next); continue; }
        let whole;
        try { whole = await load(); } catch (e) { // This browser was away for longer than the server tells by itself.
          console.warn(e.message);
          return; // What waits is still there when the next change comes.
        }
        waiting = join(whole);
        if (waiting[0]?.rev !== last + 1) return;
      }
    } finally {
      busy = false;
    }
  }

  return { read, has, clean };
}
