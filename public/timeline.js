// Reads the list of changes: what each one was, which ones matter most, and how to play them all in half a minute.
import { isSame, THEME } from "./place.js";

export const STEPS = 120;
const PLAY_MS = 30_000, SLOWEST_MS = 1_500;

const RANK = { wipe: 4, duel: 3, down: 2, big: 1 };

export function kindOf(row) {
  if (row.down) return "gone";
  if (row.why === "quarantine") return "down";
  if (row.t === "wipe") return "wipe";
  if (row.duel) return "duel";
  return row.big ? "big" : "plain";
}

const NAMES = { background: "piece-background", title: "piece-title", "*": "piece-page", effects: "piece-effects", [THEME]: "piece-theme" };

function codeOf(row) {
  if (row.down) return "change-gone"; // All that is known of it.
  if (row.t === "takedown") return "change-takedown";
  if (row.t === "allow") return "change-allowed";
  const down = kindOf(row) === "down";
  if (row.t === "held") return "change-held";
  if (down) return row.t === "put" ? "change-rolled-back" : "change-taken-down";
  if (row.t === "wipe") return row.duel ? "change-voted-out" : "change-wiped";
  if (row.why === "sunk") return "change-sunk";
  if (row.t === "remove") return "change-removed";
  if (row.t === "move") return row.undo || row.why === "takedown" ? "change-moved-back" : row.name === "*" ? "change-arranged" : "change-moved";
  if (row.back || row.why === "allowed") return "change-back";
  return row.fresh ? "change-added" : "change-changed";
}

// Piece names come from the crowd and stay as they are, but for the few that mean something to the site.
export const sayName = (name, t) => (Object.hasOwn(NAMES, name) ? t(NAMES[name]) : name);

// One change in the viewer's words.
export const tell = (row, t) => t(codeOf(row), { name: sayName(row.name, t), n: row.n, ...row.duel?.votes });

const weight = (row) => RANK[kindOf(row)] ?? 0;

// The key moments to mark on a line of length 1, at least `gap` apart. When two are too close, the weightier one stays.
export function pickMarks(rows, gap) {
  const kept = [];
  for (const row of rows.filter(weight).toSorted((a, b) => weight(b) - weight(a) || b.rev - a.rev)) {
    const at = row.rev / rows.length;
    if (kept.every((m) => Math.abs(m.at - at) >= gap)) kept.push({ rev: row.rev, at, kind: kindOf(row), row });
  }
  return kept.sort((a, b) => a.rev - b.rev);
}

// Where to stop, and for how long, to play everything after `from`. Many changes are merged into one step,
// which then stops at the weightiest of them.
export function planSteps(rows, from) {
  const rest = rows.length - from;
  if (!rest) return { steps: [], stepMs: 0 };
  const share = rest / rows.length;
  const count = Math.min(rest, Math.max(1, Math.round(STEPS * share)));
  const steps = Array.from({ length: count }, (_, i) => {
    const part = rows.slice(from + Math.floor((i * rest) / count), from + Math.floor(((i + 1) * rest) / count));
    if (i === count - 1) return rows.length;
    return part.reduce((best, row) => (weight(row) && weight(row) >= weight(best) ? row : best), part.at(-1)).rev;
  });
  return { steps, stepMs: Math.min(SLOWEST_MS, (PLAY_MS * share) / count) };
}

export function changedNames(before, after) {
  const [a, b] = [before, after].map((page) => new Map(page.map((p) => [p.name, p])));
  return [...new Set([...a.keys(), ...b.keys()])].filter((name) => !isSame(a.get(name), b.get(name)));
}
