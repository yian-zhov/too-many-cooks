// Brings together two changes that began at the same version of a piece: pure functions, no I/O.
// What only one side changed is kept. Where both changed the same place, the later one ("next") wins, there alone.
//
// That texts fit together does not mean that the code runs: one side may rename what the other one uses, or both may declare
// the same name. Whoever calls this must compile and check the result like any new code, sizes included.
//
// Cost: reading and anchors are O(N log N) in the characters of the three versions; the search takes at most 2 * WORK steps,
// whatever they are (public/text-delta.js). Versions too different to be compared within that overlap in larger stretches.
import { createDiffer, linesOf, WORK, wordsOf } from "../public/text-delta.js";
import { NOTE_LIMITS } from "./notes.mjs";

const isEmpty = (c) => c.from === c.to;
// Changes that only touch do not clash. Two insertions at the same place do, as nobody can say which comes first.
const clash = (a, b) => (a.from < b.to && b.from < a.to) || (isEmpty(a) && isEmpty(b) && a.from === b.from);

// Goes through both lists of changes in the order of the old version: { from, to, live, next }, each with the changes of
// that side in the stretch. Only a stretch where they clash has both.
function stretchesOf(live, next) {
  const out = [];
  let i = 0, j = 0;
  while (i < live.length || j < next.length) {
    const a = live[i], b = next[j];
    if (!a || !b || !clash(a, b)) {
      const first = !b || (a && a.to <= b.from) ? { live: [a], next: [] } : { live: [], next: [b] };
      const [{ from, to }] = [...first.live, ...first.next];
      out.push({ from, to, ...first });
      i += first.live.length;
      j += first.next.length;
      continue;
    }
    const from = Math.min(a.from, b.from), i0 = i++, j0 = j++;
    let to = Math.max(a.to, b.to);
    for (;;) {
      if (live[i]?.from < to) to = Math.max(to, live[i++].to);
      else if (next[j]?.from < to) to = Math.max(to, next[j++].to);
      else break;
    }
    out.push({ from, to, live: live.slice(i0, i), next: next.slice(j0, j) });
  }
  return out;
}

// What one side made of old[from, to).
const madeOf = (tokens, changes, { from, to }) => (
  tokens.slice(changes[0].start - (changes[0].from - from), changes.at(-1).end + (to - changes.at(-1).to)).join(""));

// The merged text in parts, each { text } or, where something was covered, { text, was, lost }.
// `settle` decides about a stretch that both sides changed, each in its own way.
function weave(split, differs, [base, live, next], settle) {
  const [olds, lives, nexts] = [base, live, next].map(split);
  const stretches = stretchesOf(differs.live.diff(olds, lives), differs.next.diff(olds, nexts));
  const parts = stretches.flatMap((s, k) => {
    const before = { text: olds.slice(k ? stretches[k - 1].to : 0, s.from).join("") };
    if (!s.next.length) return [before, { text: madeOf(lives, s.live, s) }];
    const won = madeOf(nexts, s.next, s);
    if (!s.live.length) return [before, { text: won }];
    const lost = madeOf(lives, s.live, s);
    return [before, ...(lost === won ? [{ text: won }] : settle(olds.slice(s.from, s.to).join(""), lost, won))];
  });
  return [...parts, { text: olds.slice(stretches.at(-1)?.to ?? 0).join("") }];
}

const byWords = (differs, versions) => weave(wordsOf, differs, versions, (was, lost, won) => [{ text: won, was, lost }]);

// Whole new lines at the same place cover nothing, so both stay, those that are live first. New words at the same place
// would only make nonsense of each other ("x = 1 = 2"), so there the later ones win.
const byLines = (differs, versions) => weave(linesOf, differs, versions, (was, lost, won) => (
  was === "" ? [{ text: lost }, { text: won }] : byWords(differs, [was, lost, won])));

const without = (text, end) => (text.endsWith(end) ? text.slice(0, -end.length) : text);

// Three whole versions, as sourceOf in edits.mjs makes them: the one both began with ("" if there was none), the one that
// is live, and the new one. Resolves to the merged text and, in order, every place where the new one covered a live change:
// { at, was, lost, won }: where `won` stands in the merged text, and what the three versions had there.
// An overlap may hold server code. Never send it to a browser as it is.
export function mergeText(base, live, next) {
  // Every line ends with a line break here, or adding one after the last line would look like changing that line.
  const end = base.includes("\r\n") ? "\r\n" : "\n";
  // One differ for each side: the same change on both sides is then always read the same way.
  const differs = { live: createDiffer(WORK), next: createDiffer(WORK) };
  const parts = byLines(differs, [base, live, next].map((text) => text + end)).filter((p) => p.text || p.was || p.lost);
  const text = without(parts.map((p) => p.text).join(""), end);
  const overlaps = [];
  let at = 0;
  parts.forEach((p, k) => {
    const own = (s) => (k === parts.length - 1 ? without(s, end) : s); // Only the last part can hold the added line break.
    if (p.was !== undefined) overlaps.push({ at: Math.min(at, text.length), was: own(p.was), lost: own(p.lost), won: own(p.text) });
    at += p.text.length;
  });
  return { text, overlaps };
}

const pick = (base, live, next) => (next === base ? live : next);

// Each of the four numbers of a box is a field of its own, so one side can move a piece while the other one makes it bigger.
export const mergeBox = (base, live, next) => next.map((n, i) => pick(base?.[i], live[i], n));

// Everything people asked for that has to stay: the later list, then what only the live one has.
function keepBoth(base, live, next, most) {
  if (live === base || next === base || live === next) return pick(base, live, next);
  if (live.includes(next)) return live.slice(0, most);
  const more = live.split("\n").filter((line) => !next.includes(line));
  return [next, ...more].join("\n").slice(0, most);
}

// The box and the notes of three versions of a piece; `base` is null if there was none.
export function mergeFields(base, live, next) {
  const note = (piece, key) => piece?.notes?.[key] ?? "";
  const notes = Object.entries(NOTE_LIMITS).map(([key, most]) => {
    const three = [base, live, next].map((piece) => note(piece, key));
    return [key, key === "keep" ? keepBoth(...three, most) : pick(...three)];
  });
  return { box: mergeBox(base?.box, live.box, next.box), notes: Object.fromEntries(notes) };
}
