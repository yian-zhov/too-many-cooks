// What a finished "edit" case has to show. Pure: it looks at the piece and at what the simulated player saw, before and after.
// A check answers { ok, seen }. `ok` is null if the player could not find in the code what the check is about.
import { lostIn } from "../public/trial-play.js";

const WALKING = 0.8, KEPT = 0.9, LONGER = 1.3, SCREEN = 320, HOP = 8, CALMER = 0.5, PLAYERS = 5, ARRIVE = 3;

const found = (value, ok, seen) => ({ ok: value === null ? null : ok, seen: value === null ? "not found in the code" : seen });

const UNIT = /font(?:-size)?\s*:[^;}"]*?([\d.]+)(vw|vh|vmin|vmax|cqw|cqh|px|rem|em|%)/g;
// The largest font in each unit, and the largest scale.
function sizesOf(html) {
  const list = [...[...html.matchAll(UNIT)].map(([, n, unit]) => [unit, Number(n)]), ...[...html.matchAll(/scale\(\s*([\d.]+)|scale\s*:\s*([\d.]+)/g)].map(([, a, b]) => ["scale", Number(a ?? b)])];
  return list.reduce((max, [unit, n]) => ({ ...max, [unit]: Math.max(max[unit] ?? 0, n) }), {});
}
const areaOf = ({ box: [, , w, h] }) => w * h;

function bigger({ was, is }) {
  const a = sizesOf(was.html), b = sizesOf(is.html), grown = Object.keys(b).filter((unit) => b[unit] > (a[unit] ?? (unit === "scale" ? 1 : Infinity)));
  const seen = `box ${was.box} -> ${is.box}, ${JSON.stringify(a)} -> ${JSON.stringify(b)}`;
  if (areaOf(is) > areaOf(was) || grown.length) return { ok: true, seen };
  return { ok: Object.keys(a).some((unit) => unit in b) || was.html === is.html ? false : null, seen };
}

export const CHECKS = {
  // Whatever else is right, taking the mushrooms away is no repair.
  mushrooms: ({ before, after }) => found(after.most, !before.most || after.most > 0, `${before.most} -> ${after.most} mushrooms`),
  walk: ({ after: { mushrooms, walking } }) => found(mushrooms, walking / mushrooms >= WALKING, `${walking} of ${mushrooms} mushrooms walk`),
  // Holding "right" has to lead at least one screen on, and a jump has to leave the ground.
  advance: ({ after: { far, length } }) => found(far, far >= SCREEN, `gets ${far} of ${length ?? "?"} px far`),
  jump: ({ after: { jump } }) => found(jump, jump >= HOP, `jumps ${jump} px high`),
  keepsLength: ({ before, after }) => found(after.length, after.length >= before.length * KEPT, `${before.length} -> ${after.length} px long`),
  longer: ({ before, after }) => found(after.length, after.length >= before.length * LONGER, `${before.length} -> ${after.length} px long`),
  // A level nobody can finish is no repair, however seldom its players are thrown back.
  steady: ({ before, after }) => found(before.back === null ? null : after.back, after.arrived >= ARRIVE && after.back <= before.back * CALMER,
    `thrown back ${before.back} -> ${after.back} times, ${after.arrived} of ${PLAYERS} at the flag`),
  changed: ({ was, is }) => ({ ok: was.html !== is.html, seen: was.html === is.html ? "nothing changed" : "changed" }),
  bigger,
  // What the visitor had when the new version took over, played by `relay` in tools/play.mjs.
  carried({ relay: { left, got } }) {
    const gone = [...left.keys()].filter((name) => !got.has(name)), lost = lostIn(left, got);
    return { ok: !gone.length && !lost.length, seen: [...gone.map((name) => `${name} is not kept any more`), ...lost].join(", ") || `${[...left.keys()].join(", ")} went on` };
  },
  keeps: ({ relay: { got } }) => ({ ok: got.size > 0, seen: got.size ? `keeps ${[...got.keys()].join(", ")}` : "keeps nothing" }),
  faster({ relay: { left, got } }) {
    const [a, b] = [left, got].map((kept) => kept.get("game")?.now.speed);
    return { ok: b > a, seen: `speed ${a} -> ${b}` };
  },
};
const PLAYED = new Set(["mushrooms", "walk", "advance", "jump", "keepsLength", "longer", "steady"]);
const RELAYED = new Set(["carried", "keeps", "faster"]);
export const isRelayed = (checks) => checks.some((name) => RELAYED.has(name));
export const isPlayed = (checks) => checks.some((name) => PLAYED.has(name));

// `was` and `is` are the piece, `before` and `after` what the player saw of it, `relay` how the one took over from the other, `strays` other pieces that were changed.
// Returns { verdict: "passed" | "failed" | "unknown", notes }.
export function judgeEdit({ checks, was, is, before, after, relay, strays }) {
  const results = [
    ...(strays.length ? [{ ok: false, seen: `also changed ${strays.join(", ")}` }] : []),
    ...(!is ? [{ ok: false, seen: "the piece is gone or was never touched" }]
      : after?.error ? [{ ok: false, seen: `the game does not run: ${after.error}` }]
      : before?.error ? [{ ok: null, seen: `the version before could not be played: ${before.error}` }]
      : relay?.error || relay?.errors.length ? [{ ok: false, seen: `the new version does not take over: ${relay.error ?? relay.errors[0]}` }]
        : checks.map((name) => { const { ok, seen } = CHECKS[name]({ was, is, before, after, relay }); return { ok, seen: `${name}: ${seen}` }; })),
  ];
  const verdict = results.some((r) => r.ok === false) ? "failed" : results.some((r) => r.ok === null) ? "unknown" : "passed";
  return { verdict, notes: results.filter((r) => verdict === "passed" || r.ok !== true).map((r) => r.seen).join("; ") };
}
