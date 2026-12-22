// What turns one text into another, for the server and the browser: pure functions, no I/O.
// Positions are UTF-16 indexes, as in slice(). Also holds the comparison that server/merge.mjs is built on.
//
// Cost for texts of N characters together: O(N log N) for reading them and for the anchors, and at most so many steps of the
// search in between, whatever the texts are. A stretch too different to be compared within that counts as one change:
// the result is then longer, never wrong.

export const WORK = 4_000_000; // steps of one differ in a merge, some tens of milliseconds
export const DELTA_WORK = 20_000; // and in a delta, which is made between two updates of everyone: more steps hardly make it shorter

// Lines with their line breaks. Joined they are the text.
export const linesOf = (text) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

// Words, numbers, spaces, line breaks, and every other character by itself. Han, kana and Thai have no spaces between
// words, so there every character counts as one. Never cuts a surrogate pair. Joined they are the text.
const WORD = /\d+\.\d+\w*|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}])[\p{L}\p{M}\p{N}_$])+|\r\n|[ \t]+|[^]/gu;
export const wordsOf = (text) => text.match(WORD) ?? [];

// A change says: old[from, to) became new[start, end).
const change = (from, to, start, end) => ({ from, to, start, end });

// The same number for the same token, in both lists.
function numbered(a, b) {
  const ids = new Map();
  const idOf = (token) => {
    if (!ids.has(token)) ids.set(token, ids.size);
    return ids.get(token);
  };
  return { a: Int32Array.from(a, idOf), b: Int32Array.from(b, idOf), kinds: ids.size };
}

// Pairs of places [in a, in b] of tokens that are there exactly once on both sides: the longest run in the same order.
function anchorsOf({ a, b, kinds }, { from, to, start, end }) {
  const timesA = new Int32Array(kinds), timesB = new Int32Array(kinds), placeB = new Int32Array(kinds);
  for (let i = from; i < to; i++) timesA[a[i]]++;
  for (let j = start; j < end; j++) { timesB[b[j]]++; placeB[b[j]] = j; }
  const tops = []; // tops[n]: the pair with the smallest place in b that ends a run of n + 1
  for (let i = from; i < to; i++) {
    if (timesA[a[i]] !== 1 || timesB[a[i]] !== 1) continue;
    const j = placeB[a[i]];
    let lo = 0, hi = tops.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (tops[mid].j < j) lo = mid + 1; else hi = mid; }
    tops[lo] = { i, j, before: tops[lo - 1] };
  }
  const run = [];
  for (let at = tops.at(-1); at; at = at.before) run.push([at.i, at.j]);
  return run.reverse();
}

// The stretch without what is the same at its beginning and its end.
function trimmed({ a, b }, { from, to, start, end }) {
  let head = 0, tail = 0;
  const most = Math.min(to - from, end - start);
  while (head < most && a[from + head] === b[start + head]) head++;
  while (tail < most - head && a[to - 1 - tail] === b[end - 1 - tail]) tail++;
  return change(from + head, to - tail, start + head, end - tail);
}

// Myers' greedy search for the fewest deletions and insertions. rows[d][i] is how far d of them get on diagonal 2i - d.
// `changes` is null if `limit` steps were not enough.
function search({ a, b }, { from, to, start, end }, limit) {
  const n = to - from, m = end - start, least = Math.abs(n - m);
  if ((least * least) / 2 > limit) return { steps: 0, changes: null };
  const rows = [];
  let steps = 0;
  for (let d = 0; ; d++) {
    const row = new Int32Array(d + 1), last = rows[d - 1];
    rows.push(row);
    for (let i = 0; i <= d; i++) {
      if (steps >= limit) return { steps, changes: null };
      steps++;
      let x = d === 0 ? 0 : i === 0 ? last[0] : i === d ? last[d - 1] + 1 : Math.max(last[i - 1] + 1, last[i]);
      let y = x - (2 * i - d);
      while (x < n && y < m && a[from + x] === b[start + y] && steps < limit) { x++; y++; steps++; }
      row[i] = x;
      if (x === n && y === m) return { steps, changes: walkBack(rows, i, { from, start, n, m }) };
    }
  }
}

function walkBack(rows, found, { from, start, n, m }) {
  const steps = []; // single deletions and insertions, last first
  let x = n, y = m, i = found;
  for (let d = rows.length - 1; d > 0; d--) {
    const last = rows[d - 1], down = i === 0 || (i < d && last[i - 1] < last[i]);
    const diagonal = 2 * i - d;
    x = down ? last[i] : last[i - 1] + 1; // where the snake of this row began
    y = x - diagonal;
    steps.push(down ? change(x, x, y - 1, y) : change(x - 1, x, y, y));
    if (!down) i--;
  }
  return steps.reverse().map((s) => change(from + s.from, from + s.to, start + s.start, start + s.end));
}

// Changes that touch become one.
function joined(changes) {
  const out = [];
  for (const c of changes) {
    const last = out.at(-1);
    if (last && last.to === c.from && last.end === c.start) out[out.length - 1] = change(last.from, c.to, last.start, c.end);
    else out.push(c);
  }
  return out;
}

// All that one differ compares shares `work` steps, and no stretch takes more than half of what is left, so one hopeless
// stretch does not use up what the others need. The same calls in the same order always give the same changes.
export function createDiffer(work) {
  let spent = 0;

  function between(tokens, stretch) {
    const gap = trimmed(tokens, stretch);
    if (gap.from === gap.to && gap.start === gap.end) return [];
    if (gap.from === gap.to || gap.start === gap.end) return [gap];
    const { steps, changes } = search(tokens, gap, Math.floor((work - spent) / 2));
    spent += steps;
    return changes ?? [gap];
  }

  return {
    // The changes from list a to list b, in order; no two touch.
    diff(a, b) {
      const tokens = numbered(a, b), all = trimmed(tokens, change(0, a.length, 0, b.length));
      const stops = [...anchorsOf(tokens, all), [all.to, all.end]];
      const starts = [[all.from, all.start], ...stops.slice(0, -1).map(([i, j]) => [i + 1, j + 1])];
      return joined(stops.flatMap(([to, end], k) => between(tokens, change(starts[k][0], to, starts[k][1], end))));
    },
    get spent() { return spent; },
  };
}

// Where each token begins, and where the last one ends.
function offsetsOf(tokens) {
  const at = [0];
  for (const token of tokens) at.push(at.at(-1) + token.length);
  return at;
}

// How many characters the texts have in common at both ends, in whole lines. Most changes are small, and what is the same need not be read.
function sameEnds(from, to) {
  const most = Math.min(from.length, to.length);
  let head = 0, tail = 0;
  while (head < most && from.charCodeAt(head) === to.charCodeAt(head)) head++;
  head = head && from.lastIndexOf("\n", head - 1) + 1; // lastIndexOf takes a place before the text for its beginning.
  while (tail < most - head && from.charCodeAt(from.length - 1 - tail) === to.charCodeAt(to.length - 1 - tail)) tail++;
  const line = from.indexOf("\n", from.length - tail) + 1;
  return { head, tail: line ? from.length - line : 0 };
}

// The changes between two texts as positions in them, by lines first and by words where lines differ.
function changesOf(from, to) {
  const { diff } = createDiffer(DELTA_WORK), { head, tail } = sameEnds(from, to);
  const within = (split, a, b) => {
    const olds = split(a), news = split(b), oldAt = offsetsOf(olds), newAt = offsetsOf(news);
    return diff(olds, news).map((c) => change(oldAt[c.from], oldAt[c.to], newAt[c.start], newAt[c.end]));
  };
  return within(linesOf, from.slice(head, from.length - tail), to.slice(head, to.length - tail)).flatMap((c) => {
    const line = change(head + c.from, head + c.to, head + c.start, head + c.end);
    return within(wordsOf, from.slice(line.from, line.to), to.slice(line.start, line.end))
      .map((w) => change(line.from + w.from, line.from + w.to, line.start + w.start, line.start + w.end));
  });
}

const isHigh = (unit) => unit >= 0xd800 && unit < 0xdc00;
const isLow = (unit) => unit >= 0xdc00 && unit < 0xe000;
const cuts = (text, at) => isHigh(text.charCodeAt(at - 1)) && isLow(text.charCodeAt(at));

// Without the letters that are the same at both ends of a change. Halves of a pair stay together.
function tight(a, b, c) {
  let { from, to, start, end } = c;
  while (from < to && start < end && a[from] === b[start]) { from++; start++; }
  if (from > c.from && (cuts(a, from) || cuts(b, start))) { from--; start--; }
  while (from < to && start < end && a[to - 1] === b[end - 1]) { to--; end--; }
  if (to < c.to && (cuts(a, to) || cuts(b, end))) { to++; end++; }
  return change(from, to, start, end);
}

const encoder = new TextEncoder();
const bytesOf = (value) => encoder.encode(JSON.stringify(value)).length;

// Two changes become one where the text between them is shorter than what a second entry costs.
function packed(text, changes) {
  const out = [];
  for (const c of changes) {
    const last = out.at(-1);
    const cost = last && JSON.stringify([c.from, c.to, ""]).length + 1;
    // A character takes a byte or more, so a long text need not be measured.
    if (last && c.from - last.to < cost && bytesOf(text.slice(last.to, c.from)) < cost) out[out.length - 1] = change(last.from, c.to, last.start, c.end);
    else out.push(c);
  }
  return out;
}

// `delta` is [[start, end, new text], ...]: positions in the old text, in order, never overlapping. It is short, not the
// shortest there could be. `bytes` is its size as JSON, `whole` that of the new text: send the text if `bytes` is not smaller.
export function textDelta(from, to) {
  const delta = packed(from, changesOf(from, to).map((c) => tight(from, to, c))).map((c) => [c.from, c.to, to.slice(c.start, c.end)]);
  return { delta, bytes: bytesOf(delta), whole: bytesOf(to) };
}

// Throws a RangeError if the delta cannot belong to this text. It cannot notice every wrong text: compare versions first.
export function applyDelta(text, delta) {
  const parts = [];
  let at = 0;
  for (const [start, end, put] of delta) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < at || end < start || end > text.length || typeof put !== "string") throw new RangeError("not a delta of this text");
    parts.push(text.slice(at, start), put);
    at = end;
  }
  return parts.join("") + text.slice(at);
}
