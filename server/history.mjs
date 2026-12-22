// Every past moment of the site: pure state, no I/O.
// A checkpoint holds references to pieces, never copies, so a jump replays fewer than EVERY events and costs no extra HTML.
import { idOf, THEME } from "../public/place.js";
import { applyBad, isBad, NOTHING_BAD } from "./blame.mjs";
import { applyDown, jobOf } from "./takedown.mjs";
import { createTugs } from "./tugs.mjs";
import { worksOf } from "./works.mjs";
import { applyEvent, idOfEvent, shownPiece } from "./world.mjs";

const EVERY = 50;
const BIG = new Set(["title", "background", "effects", THEME]);
const MANY = 3; // pieces moved at once are as big a change as one of those

const FULL = [0, 0, 100, 100];

const compact = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

// What people lose by a change, as { piece, places }: their version, and in how many places it was covered if the rest of it stayed.
// What the site does by itself is nobody's doing. `versionOf(job, id)` is what a job made of that piece.
function takenBy(e, pieces, versionOf) {
  if (e.why || ["held", "takedown", "allow"].includes(e.t)) return [];
  const author = e.piece?.author ?? e.author, id = idOfEvent(e);
  if (e.undo) return [];
  const hit = e.t === "wipe" ? Object.values(pieces).filter((p) => p.page === e.page) : (e.t === "move" ? Object.keys(e.boxes).map((name) => pieces[idOf(e.page, name)]) : [pieces[id]]).filter(Boolean);
  if (e.mixed) {
    const lost = Map.groupBy(e.mixed.over.map((job) => versionOf(job, id)), (p) => p.author);
    return [...lost.values()].map((list) => ({ piece: list.toSorted((a, b) => a.rev - b.rev).at(-1), places: list.length }));
  }
  // Whoever replaces what they have not seen is told, even if it was their own.
  const unseen = e.t === "put" && e.base !== undefined && hit.length > 0 && hit[0].rev !== e.base;
  return hit.filter((p) => unseen || p.author !== author).map((piece) => ({ piece }));
}

function summary(e, pieces, tug) {
  if (e.t === "takedown" || e.t === "allow") return { rev: e.rev, t: e.t, page: e.page, job: e.job, at: e.at };
  const { piece, why } = e;
  const names = e.t === "move" ? Object.keys(e.boxes) : null, one = names?.length === 1 ? names[0] : null;
  const page = piece?.page ?? e.page, name = piece?.name ?? (names ? one ?? "*" : e.name), old = pieces[idOfEvent(e)];
  const box = names ? (one ? e.boxes[one] : FULL) : name ? piece?.box ?? old?.box : FULL;
  const asked = why ? {} : { prompt: piece?.prompt ?? e.prompt, job: piece?.jobId ?? e.jobId }; // A rollback is nobody's prompt.
  return compact({
    rev: e.rev, t: e.t, page, name, box, ...asked, at: e.at, why, duel: e.duel, back: e.back, undo: e.undo, n: names?.length, tug,
    fresh: (e.t === "put" && !old) || undefined,
    big: (e.t === "put" && !why && BIG.has(name) && old?.html !== piece.html) || (names?.length >= MANY && !why && !e.undo) || undefined,
  });
}

export function createHistory(past = []) {
  const events = [], raw = [], rows = [], checkpoints = [{}], follow = createTugs();
  const losses = new Map(); // rev -> what people lost by that change
  let pieces = {}, down = new Set(), bad = NOTHING_BAD;

  // What anyone may read of a change. Of one whose prompt was taken down only its place in the list is left: the model may have made
  // even the piece's name from the prompt. `job` is what the change came of, `against` whose prompt the tug quotes.
  const publicRow = ({ row, job, against }) => {
    if (down.has(job)) return { rev: row.rev, t: row.t, page: row.page, at: row.at, down: true };
    return down.has(against) ? { ...row, tug: { round: row.tug.round, from: row.tug.from } } : row;
  };

  function add(e) {
    const tug = follow(e);
    const change = { row: summary(e, pieces, tug && { round: tug.round, from: tug.from, against: tug.against }), job: jobOf(e), against: tug?.job };
    raw.push(change);
    rows.push(publicRow(change));
    if (e.t === "takedown" || e.t === "allow") {
      down = applyDown(down, e);
      raw.forEach((one, i) => { if (one.job === e.job || one.against === e.job) rows[i] = publicRow(one); });
    }
    const taken = takenBy(e, pieces, (job, id) => events.findLast((one) => one.t === "put" && one.piece.jobId === job && idOfEvent(one) === id).piece);
    if (taken.length) losses.set(e.rev, taken);
    events.push(e);
    pieces = applyEvent(pieces, e);
    if (events.length % EVERY === 0) checkpoints.push(pieces);
    bad = applyBad(bad, e);
  }
  past.forEach(add);

  const known = (n) => Number.isInteger(n) && n >= 0 && n <= events.length;
  const at = (n, page) => {
    const k = Math.floor(n / EVERY);
    return Object.values(events.slice(k * EVERY, n).reduce(applyEvent, checkpoints[k])).filter((p) => p.page === page && !down.has(p.jobId));
  };
  // Code that hung browsers is never handed out again.
  const shown = (p) => (isBad(bad, p) ? { page: p.page, name: p.name, box: p.box, rev: p.rev, ...(p.placed && { placed: p.placed }), down: true } : shownPiece(p));

  // The pieces of one page after n changes. A piece the viewer already holds from moment `from` is sent as its rev alone, or as { rev, box, placed }
  // if it only lies somewhere else. Without `placed` no move has put it there.
  function pageAt(n, page, from = null) {
    if (!known(n) || (from !== null && !known(from))) return null;
    const held = new Map(from === null ? [] : at(from, page).map((p) => [p.rev, p]));
    return at(n, page).map((p) => {
      if (!held.has(p.rev)) return shown(p);
      return held.get(p.rev).placed === p.placed ? { rev: p.rev } : { rev: p.rev, box: p.box, ...(p.placed && { placed: p.placed }) };
    });
  }

  // What this person has lost since `rev` and is still gone: their version, the prompt that did it, and in how many places if not whole.
  // Browsers get that number and no text: there may be server code in it. For a move, `rev` is that of the move: taking it back moves the piece.
  function takenFrom(author, since) {
    const list = [];
    for (let rev = since + 1; rev <= rows.length; rev++) for (const { piece: p, places } of losses.get(rev) ?? []) {
      const { t, prompt, tug } = rows[rev - 1];
      if (p.author !== author || down.has(p.jobId)) continue;
      const live = pieces[idOf(p.page, p.name)];
      if (t === "move") {
        if (live?.placed === rev) list.push(compact({ rev, t, page: p.page, name: p.name, prompt, round: tug?.round }));
        continue;
      }
      const own = (events[rev - 1].piece ?? events[rev - 1]).author === author;
      if (own ? live?.jobId === p.jobId : live?.author === author) continue; // It is theirs again.
      list.push(compact({ rev: p.rev, t, page: p.page, name: p.name, prompt, round: tug?.round, places }));
    }
    return list;
  }

  return { add, page: pageAt, rows, takenFrom, works: (author) => worksOf(events, author, pieces, bad, down) };
}
