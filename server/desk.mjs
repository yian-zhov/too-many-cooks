// The keeper's desk: what was reported, what is down, and what can be done about it. No HTTP here, see admin.mjs.
// A thing is a "job", which is one prompt with everything that came of it, or a "sticker".
import { NOTE_CHARS, REASONS } from "./reports.mjs";
import { heirsOf } from "./mix.mjs";
import { jobOf } from "./takedown.mjs";
import { idOfEvent } from "./world.mjs";

const KINDS = new Set(["job", "sticker"]);

// `packChanged()` is told when a sticker went or came back.
export function createDesk({ world, kitchen, pack, data, reactions, reports, packChanged }) {
  const eventsOf = (id) => world.events.filter((e) => jobOf(e) === id);

  // { page, author, text, down } of a thing the site knows, or null.
  function find(kind, id, firstOf = (job) => world.events.find((e) => jobOf(e) === job)) {
    if (kind === "sticker") {
      const one = pack.kept(id);
      return one ? { text: one.name, down: !pack.has(id) } : null;
    }
    const e = firstOf(id), from = e ? e.piece ?? e : kitchen.find(id);
    if (from) return { page: from.page, author: from.author, text: from.prompt, down: world.down.has(id) };
    // A prompt that was taken down while it ran has left nothing but the takedown.
    const last = world.events.findLast((one) => one.job === id);
    return last ? { page: last.page, text: "", down: world.down.has(id) } : null;
  }

  const stateOf = (down, ignored) => (down ? "down" : ignored ? "ignored" : "open");

  function row({ kind, id, reports: list, ignored }, firstOf) {
    // What was reported while it ran and then came to nothing may be forgotten by now.
    const { page, text, down } = find(kind, id, firstOf) ?? { text: "", down: false };
    const reasons = Object.fromEntries(REASONS.map((reason) => [reason, list.filter((r) => r.reason === reason).length]).filter(([, n]) => n));
    return { kind, id, page, text, count: list.length, reasons, at: list.at(-1)?.at, state: stateOf(down, ignored) };
  }

  // Everything reported and everything that is down: the most reported first, then the newest.
  function list() {
    const first = new Map(world.events.toReversed().map((e) => [jobOf(e), e])), firstOf = (job) => first.get(job);
    const reported = reports.all(), has = new Set(reported.map(({ kind, id }) => `${kind}:${id}`));
    const quiet = [...[...world.down].map((id) => ["job", id]), ...pack.down.map((id) => ["sticker", id])].filter(([kind, id]) => !has.has(`${kind}:${id}`));
    return { items: [...reported, ...quiet.map(([kind, id]) => reports.of(kind, id))].map((about) => row(about, firstOf)).toSorted((a, b) => b.count - a.count || (b.at ?? 0) - (a.at ?? 0)) };
  }

  const placesOf = (events) => [...new Map(events.filter((e) => e.t === "put").map((e) => [idOfEvent(e), e.piece])).entries()];
  const movedBy = (events) => [...new Set(events.filter((e) => e.t === "move").flatMap((e) => Object.keys(e.boxes)))];
  const isLive = (id, job) => world.pieces[id]?.jobId === job;

  // Other versions of the same pieces, the newest first: a later one may still hold what this one was reported for, and is taken down by itself.
  // `holds` marks those that began with it or had it mixed in, at any remove.
  function versionsOf(job, places) {
    const versions = new Map(), heirs = heirsOf(world.events, job);
    for (const e of world.events) {
      const id = idOfEvent(e);
      if (e.t !== "put" || e.piece.jobId === job || versions.has(e.piece.jobId) || !places.has(id)) continue;
      const { jobId, page, name, prompt } = e.piece;
      versions.set(jobId, { id: jobId, page, name, rev: e.rev, at: e.at, prompt });
    }
    return [...versions.values()].toReversed().map((v) => ({ ...v, state: stateOf(world.down.has(v.id), reports.of("job", v.id).ignored), live: [...places].some((id) => isLive(id, v.id)), holds: heirs.has(v.id) }));
  }

  // Everything about one thing, or null.
  function item(kind, id) {
    if (!KINDS.has(kind) || !find(kind, id)) return null;
    const about = reports.of(kind, id), notes = about.reports.filter((r) => r.note);
    if (kind === "sticker") return { ...row(about), notes, art: JSON.parse(pack.kept(id).text) };
    const events = eventsOf(id), places = placesOf(events), piece = places[0]?.[1];
    return {
      ...row(about), notes, html: piece?.html ?? null, code: piece?.code ?? "",
      pieces: places.map(([place, { page, name, box, rev }]) => ({ page, name, box, rev, live: isLive(place, id) })),
      moved: movedBy(events), // names of pieces, if the prompt moved some
      data: places.flatMap(([place]) => data.dataOf(place, id).map(([key, json]) => [place, key, json])),
      versions: versionsOf(id, new Set(places.map(([place]) => place))),
    };
  }

  // Takes a report from a person: "ok", also when it was theirs before, or "report" (makes no sense), "unknown" or "down".
  function report(who, { kind, id, reason, note = "" }) {
    if (!KINDS.has(kind) || typeof id !== "string" || !REASONS.includes(reason) || typeof note !== "string") return "report";
    const thing = find(kind, id);
    if (!thing) return "unknown";
    if (thing.down) return "down";
    reports.add(who, { kind, id, reason, note: note.trim().slice(0, NOTE_CHARS) });
    return "ok";
  }

  function moveSticker(done, id) {
    if (!done) return false;
    reactions.drop(id);
    packChanged();
    return true;
  }
  const ACTIONS = {
    takedown: (kind, id, thing) => (kind === "job" ? kitchen.takedown(id, thing) : moveSticker(pack.takedown(id), id)),
    allow: (kind, id) => (kind === "job" ? world.allow(id) : moveSticker(pack.allow(id), id)),
    ignore(kind, id, { down }) {
      const { reports: list, ignored } = reports.of(kind, id);
      if (down || ignored || !list.length) return false;
      reports.ignore(kind, id);
      return true;
    },
  };

  // "ok", "unknown", or "state" if it is that way already.
  function act(kind, id, action) {
    const thing = KINDS.has(kind) && Object.hasOwn(ACTIONS, action) ? find(kind, id) : null;
    if (!thing) return "unknown";
    return ACTIONS[action](kind, id, thing) ? "ok" : "state";
  }

  return { report, list, item, act };
}
