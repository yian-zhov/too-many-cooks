// The shared site: pure state, no I/O. Every change is an event, so any moment can be replayed.
// Pieces are kept by id, which is "page/name". Whoever comes last changes a piece, at once. Only wiping a whole page is put to the room, in what the code calls a duel.
import { idOf } from "../public/place.js";
import { applyBad, isBad, NOTHING_BAD, runOf } from "./blame.mjs";
import { followPages, NO_PAGES, oldestOf, refusalOf, spareFor, thingsIn } from "./pages.mjs";
import { LIMITS } from "./sandbox/limits.mjs";
import { applyDown, downIn } from "./takedown.mjs";

export const DUEL_MS = 15_000;
export const MAX_PIECES = 24; // per page, not counting its background and effects
export const MAX_PAGE_CHARS = 200_000; // of code on one page: everyone who opens it downloads it, and every prompt there sends it to a model
export const MAX_TOTAL = 240; // on the whole site
export const MAX_SERVED = LIMITS.pieces; // with server code, on the whole site: each has its own engine
const weight = (p) => p.html.length + (p.code?.length ?? 0);

// What browsers get of a piece. A list of what to show, so that nothing else, above all its server code, ever goes along.
export const shownPiece = ({ page, name, box, html, prompt, jobId, run, rev, at }) => ({ page, name, box, html, prompt, jobId, run, rev, at });

export const idOfEvent = (e) => idOf(e.piece?.page ?? e.page, e.piece?.name ?? e.name ?? "*");

export function applyEvent(pieces, e) {
  const { t } = e;
  if (t === "held" || t === "allow") return pieces; // A vote that kept the page, or an undone takedown: on record, but nothing changed.
  if (t === "takedown") return Object.fromEntries(Object.entries(pieces).filter(([, p]) => p.jobId !== e.job));
  if (t === "wipe") return Object.fromEntries(Object.entries(pieces).filter(([, p]) => p.page !== e.page));
  const id = idOfEvent(e);
  if (t === "remove") return Object.fromEntries(Object.entries(pieces).filter(([k]) => k !== id));
  return { ...pieces, [id]: e.piece };
}

// A log from before versions had a `run` gets it here, by the rule that is used when one lands.
export function withRuns(events) {
  const first = new Map(); // job id -> the run of its first version, which it has when it is brought back
  let pieces = {};
  return events.map((e) => {
    const { piece } = e;
    const full = !piece || piece.run ? e : { ...e, piece: { ...piece, run: runOf({ ...piece, run: first.get(piece.jobId) }, pieces[idOfEvent(e)]) } };
    if (piece && !first.has(piece.jobId)) first.set(piece.jobId, full.piece.run);
    pieces = applyEvent(pieces, full);
    return full;
  });
}

// `isHere(page)` says whether somebody has that page open.
export function createWorld({ now = Date.now, history = [], onEvent = () => {}, isHere = () => false } = {}) {
  let events = withRuns(history);
  let pieces = {}, places = NO_PAGES;
  const marks = new Map(); // job id -> the mark of the key that paid for it. In memory only: it never becomes part of an event.
  const keyOf = (jobId) => marks.get(jobId) ?? null;
  const follow = (e) => {
    pieces = applyEvent(pieces, e);
    places = followPages(places, e, pieces, keyOf);
  };
  events.forEach(follow);
  let down = downIn(events); // the job ids the keeper has taken down
  let duels = {}; // page -> the vote on wiping it

  const rev = () => events.length;
  const on = (page) => Object.values(pieces).filter((p) => p.page === page);

  const isServed = (p) => Boolean(p.code), isAny = () => true;
  const listOf = (counts) => Object.values(pieces).filter(counts);
  const spare = (page, counts) => spareFor(page, listOf(counts), places, isHere);
  const sink = ({ page, name }) => commit({ t: "remove", page, name, why: "sunk" });

  // Makes room on the whole site for a piece that has just landed. Pages that can spare something give it, see spareFor. If none can, the
  // page that has grown gives up its own oldest piece. If the new piece is all it has, that was let in while there was room: it stays, and
  // the site is over its limit until a page can spare something. No more pages are opened till then, so that is by one for each burner at most.
  function fitSite({ page, name }, counts, most, grown) {
    for (let mayPay = grown; listOf(counts).length > most;) {
      const other = spare(page, counts), own = listOf((p) => counts(p) && p.page === page && p.name !== name);
      const gone = other ?? (mayPay ? oldestOf(thingsIn(own)) ?? oldestOf(own) : undefined);
      if (!gone) return;
      if (!other) mayPay = false;
      sink(gone);
    }
  }

  // Pieces sink when their page is too full, then when the whole site is. `before` is what stood in the place of `piece`.
  function fit(piece, before) {
    const here = on(piece.page), things = thingsIn(here);
    if (things.length > MAX_PIECES || (things.length && here.reduce((n, p) => n + weight(p), 0) > MAX_PAGE_CHARS)) sink(oldestOf(things));
    fitSite(piece, isServed, MAX_SERVED, isServed(piece) && !before?.code);
    fitSite(piece, isAny, MAX_TOTAL, !before);
  }

  const commit = (e) => {
    const full = { ...e, rev: rev() + 1, at: now() }, before = pieces[idOfEvent(full)];
    if (full.piece) full.piece = { ...full.piece, run: runOf(full.piece, before), rev: full.rev, at: full.at };
    events = [...events, full];
    follow(full);
    down = applyDown(down, full);
    onEvent(full);
    if (full.piece) fit(full.piece, before);
  };

  // Why this person may not open that page, or null; see refusalOf.
  const hasRoom = (page) => listOf(isAny).length < MAX_TOTAL || Boolean(spare(page, isAny));
  const refusal = (person, page, underWay = []) => refusalOf(places, person, page, { underWay, now: now(), hasRoom: () => hasRoom(page) });

  // Whether server code can run there without taking the place of a piece on home or on a page with people.
  function hasRoomForCode(page) {
    const served = listOf(isServed);
    return served.length < MAX_SERVED || served.some((p) => p.page === page) || Boolean(spare(page, isServed));
  }

  const broken = () => events.reduce(applyBad, NOTHING_BAD);

  const write = ({ action, target: name, page, box, html, code, notes, author, prompt, jobId, run, base, mixed }, extra = {}) => {
    if (action === "wipe") commit({ t: "wipe", page, jobId, author, prompt, ...extra });
    else if (action === "remove") commit({ t: "remove", page, name, jobId, author, prompt, ...extra });
    else commit({ t: "put", piece: { page, name, box, html, code, notes, author, prompt, jobId, run }, ...(base !== undefined && { base }), ...(mixed && { mixed }), ...extra });
  };

  // For a put, `base` is the rev of the version the model was shown, null if there was none, and `mixed` says what came in between:
  // { with: the jobs whose changes stayed, over: the job of each change that was covered, once for each place }.
  // Without `mixed` the new version replaces whatever is there. `key` is the mark of the key that paid for it.
  function land({ key, ...patch }) {
    const { action, page, target, prompt, jobId } = patch;
    if (key) marks.set(jobId, key);
    if (action === "remove" && !pieces[idOf(page, target)]) return { result: "gone" };
    if (action === "wipe" && on(page).length) {
      // Whoever asks for it while the vote is on shares its outcome.
      const vote = duels[page] ?? { page, until: now() + DUEL_MS, votes: {}, prompt, patch, jobs: [] };
      duels = { ...duels, [page]: { ...vote, jobs: [...vote.jobs, jobId] } };
      return { result: "duel" };
    }
    write(patch);
    return { result: "live" };
  }

  function vote(page, voter, side) {
    if (!Object.hasOwn(duels, page) || (side !== "a" && side !== "b")) return false;
    const d = duels[page];
    duels = { ...duels, [page]: { ...d, votes: { ...d.votes, [voter]: side } } };
    return true;
  }

  const tally = (d) => {
    const v = Object.values(d.votes);
    const b = v.filter((s) => s === "b").length;
    return { a: v.length - b, b };
  };

  // Settles finished votes: a is to keep the page, b to wipe it. A tie wipes it: the site prefers change.
  function tick() {
    const settled = [];
    for (const { page, until, votes, patch, jobs } of Object.values(duels)) {
      if (now() < until) continue;
      duels = Object.fromEntries(Object.entries(duels).filter(([k]) => k !== page));
      const { a, b } = tally({ votes }), won = b >= a;
      const { prompt, author, jobId } = patch;
      const duel = { votes: { a, b }, won: won ? "b" : "a" };
      if (won) write(patch, { duel });
      else commit({ t: "held", page, prompt, author, jobId, duel });
      settled.push(...jobs.map((id) => ({ jobId: id, result: won ? "live" : "lost" })));
    }
    return settled;
  }

  // Puts an author's own version where it was, or on `to`. It keeps its job id: code that hangs is one culprit everywhere.
  // Returns "ok", or why not. `refuse(person, page)` has the last word: this may open a page.
  function restore(author, rev, to, refuse = () => null) {
    const { t, piece } = events[rev - 1] ?? {};
    if (t !== "put") return "rev";
    if (piece.author !== author) return "author";
    if (isBad(broken(), piece) || down.has(piece.jobId)) return "down";
    const page = to ?? piece.page;
    if (pieces[idOf(page, piece.name)]?.jobId === piece.jobId) return "live";
    const no = refuse({ author, key: keyOf(piece.jobId) }, page) ?? (piece.code && !hasRoomForCode(page) ? "server-full" : null);
    if (no) return no;
    write({ ...piece, action: "put", target: piece.name, page }, { back: true });
    return "ok";
  }

  // Takes these pieces down and puts back the newest version of each that is not known to be bad. `mark` says in the event what was bad.
  function putBack(found, mark) {
    const bad = applyBad(broken(), mark);
    for (const { page, name, code } of found) {
      const id = idOf(page, name), sameCode = (p) => Boolean(mark.bad && code) && p.code === code;
      const older = events.findLast((e) => e.t === "put" && idOfEvent(e) === id && !isBad(bad, e.piece) && !sameCode(e.piece) && !down.has(e.piece.jobId));
      if (older) commit({ t: "put", piece: older.piece, why: "quarantine", ...mark });
      else commit({ t: "remove", page, name, why: "quarantine", ...mark });
    }
    return found.length > 0;
  }
  // For a browser script that hangs, wherever it is and whatever it looks like by now.
  const quarantineScript = (run) => putBack(Object.values(pieces).filter((p) => p.run === run), { hung: run });
  // For a version whose server code broke.
  const quarantine = (jobId) => putBack(Object.values(pieces).filter((p) => p.jobId === jobId), { bad: jobId });

  // Who wrote it, or undefined.
  const authorOf = (jobId) => events.find((e) => e.piece?.jobId === jobId)?.piece.author;

  // The keeper takes a job down, wherever it is. The version before it does not come back by itself: it may be the same thing one step
  // earlier. Its author can bring it back. Returns null if it is down already, or { places, off }: where it was live, as piece ids,
  // and the other jobs that waited for a vote on its prompt, which is called off.
  function takedown(job, page) {
    if (down.has(job)) return null;
    const places = Object.keys(pieces).filter((id) => pieces[id].jobId === job);
    const votes = Object.entries(duels), off = votes.filter(([, d]) => d.patch.jobId === job).flatMap(([, d]) => d.jobs).filter((id) => id !== job);
    duels = Object.fromEntries(votes.filter(([, d]) => d.patch.jobId !== job).map(([k, d]) => [k, { ...d, jobs: d.jobs.filter((id) => id !== job) }]));
    commit({ t: "takedown", page, job, places });
    return { places, off };
  }

  // Undoes it. The pieces come back where nothing has happened since. Returns false if it is not down.
  function allow(job) {
    if (!down.has(job)) return false;
    const { rev: since, page, places } = events.findLast((e) => e.t === "takedown" && e.job === job);
    commit({ t: "allow", page, job });
    const touched = (id) => events.slice(since).some((e) => idOfEvent(e) === id || (e.t === "wipe" && id.startsWith(`${e.page}/`)));
    for (const id of places.filter((place) => !touched(place))) {
      const { piece } = events.findLast((e) => e.t === "put" && e.piece.jobId === job && idOfEvent(e) === id);
      commit({ t: "put", piece, why: "allowed" });
    }
    return true;
  }

  return {
    land, vote, tick, restore, refusal, hasRoomForCode, quarantine, quarantineScript, authorOf, takedown, allow,
    get down() { return down; },
    get rev() { return rev(); },
    get pieces() { return pieces; },
    get events() { return events; },
    get duels() { return Object.values(duels).map(({ page, until, votes, prompt }) => ({ page, until, prompt, tally: tally({ votes }) })); },
  };
}
