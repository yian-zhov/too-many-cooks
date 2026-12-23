// Live updates for every open page. Prompts and votes go first; shared data gets what its budget allows.
import { HOME, NAME } from "../public/place.js";
import { byTurn } from "./kitchen.mjs";
import { createPress, GZIP_START } from "./press.mjs";
import { LIMITS } from "./shared.mjs";
import { createVersion } from "./version.mjs";

const SHOWN = 12;
// All shared data sent to all viewers in one tick: half for stored values, half for messages.
export const SITE_BYTES = 400 * 1024;
const HELPING = 4096;
export const RECENT = 40; // changes in the list a newcomer gets

// In ticks. How far a prompt has come, then the text of a preview, which every browser has to draw anew.
const PROGRESS_TICKS = 2, PREVIEW_TICKS = 4;
const COUNT_TICKS = 10; // People come and go all the time, so they are counted at most this often.
const PREVIEWS = 3; // on one page
// Every viewer hears a beat once in 10 seconds, also when there is no news: public/stream.js takes a longer silence for a dead line. Its data is
// how many bytes the message after it has on the line, if that is a big one, which may take a slow line longer than that.
export const BEAT_TICKS = 100, BIG = 16 * 1024;
const beatFor = (coming) => `event: beat\ndata: ${coming}\n\n`;

const isWriting = (j) => j.stage === "writing";
const TAIL = 90, SPARKS = 12; // characters of its code beside my own prompt, and those that fly off a comet
const brief = (j, tail) => ({ id: j.id, prompt: j.prompt, stage: j.stage, page: j.page, target: j.target, box: j.box, chars: j.chars, tail: j.tail.slice(-tail), why: j.why, redo: j.redo });

// The rest is for the player alone who pays for it.
const forOwner = (j) => ({ ...brief(j, TAIL), secs: j.secs, usd: j.bill?.usd, again: j.again, tried: j.tried, draft: j.draft });

// How much two texts have in common at their beginning. An edit leaves what stands before it as it was.
function common(a, b) {
  let n = 0;
  while (n < a.length && a[n] === b[n]) n++;
  return n;
}

// What a page looks like to everyone on it: `fields` as JSON texts, and the parts that are sent piecemeal. Never changed once made.
// `held` has the version of each piece on it, by name: whoever was sent this view has exactly those.
const NOTHING = { rev: -1, fields: {}, held: null, pages: new Map(), jobs: [], drafts: new Map() };

const differs = (a, b) => a !== b && JSON.stringify(a) !== JSON.stringify(b); // A box is a list.

// Of every job only what is new of it, by its id.
function changedJobs(had, now) {
  const old = new Map(had.map((j) => [j.id, j]));
  return now.map((j) => (old.has(j.id) ? Object.fromEntries(Object.entries(j).filter(([k, v]) => k === "id" || differs(v, old.get(j.id)[k]))) : j))
    .filter((j) => Object.keys(j).length > 1);
}

// `goneStickers()` are the ids of those taken down. All of them are state, not news: a slow phone may miss news.
// `visit(page, person)` is told of everyone who opens a page, and returns what to do when they leave.
// `build` is the version of the site, see server/build.mjs.
// `askOf(jobId)` is the question a job waits with, as { n, step } or null, for the tabs of its author, and `boot` names this start of the
// server, so that they know when their prompts are lost. Without a cook that asks there are neither.
export function createLive({ build, world, kitchen, data, history, visit, reactions, goneStickers = () => [], askOf = () => undefined, boot }) {
  const viewers = new Map(); // response -> { id, page, gzip, view, rev, mine, blocked, seen, credit, beat }

  let ticks = 0, written = new Map(); // job id -> { chars, tail, html }, as far as viewers know
  let views = new Map(); // page -> the newest view of it
  let crowd = null; // { at, rev, people, here, pages }, the last count
  let moved = true; // Someone has come or gone since.

  const press = createPress();
  function write(res, v, bytes) {
    const seal = v.gzip ? press : (plain) => plain, sent = seal(bytes), size = Buffer.byteLength(sent);
    if (size > BIG) res.write(seal(beatFor(size)));
    if (res.write(sent)) return;
    v.blocked = true;
    res.once("drain", () => { v.blocked = false; });
  }

  // First the version, so that a page with older scripts need not understand what follows. The data comes before the page, so a script
  // finds it there when it starts. `gzip` is what the response's header says.
  function join(res, id, page, gzip = false) {
    const news = data.since(-1, page);
    const v = { id, page, gzip, view: NOTHING, rev: null, mine: null, blocked: false, seen: news.v, credit: 0, beat: ticks };
    viewers.set(res, v);
    moved = true;
    if (gzip) res.write(GZIP_START);
    write(res, v, `event: version\ndata: ${build}\n\n`);
    write(res, v, `event: shared\ndata: {${news.text}}\n\n`);
    const leave = id ? visit(page, id) : () => {}; // Without an id there is nobody a piece could be told of.
    res.on("close", () => { viewers.delete(res); moved = true; leave(); });
  }

  // People, not tabs: `here` for each page someone is on. A page exists, for the list, as long as it has pieces; home always does.
  function count() {
    if (crowd && ((!moved && crowd.rev === world.rev) || ticks - crowd.at < COUNT_TICKS)) return;
    const people = new Set(), on = new Map();
    for (const [res, { id, page }] of viewers) {
      const who = id || res;
      people.add(who);
      on.set(page, (on.get(page) ?? new Set()).add(who));
    }
    const here = (page) => on.get(page)?.size ?? 0;
    crowd = { at: ticks, rev: world.rev, people: people.size, here, pages: new Map([HOME, ...Object.values(world.pieces).map((p) => p.page)].map((page) => [page, here(page)])) };
    moved = false;
  }

  function progress() {
    const step = ticks % PROGRESS_TICKS === 0, draw = ticks % PREVIEW_TICKS === 0;
    written = new Map(kitchen.jobs.filter(isWriting).map((j) => {
      const had = written.get(j.id);
      return [j.id, { ...(had && !step ? { chars: had.chars, tail: had.tail } : { chars: j.chars, tail: j.tail }), html: had && !draw ? had.html : j.html }];
    }));
    return kitchen.jobs.map((j) => ({ ...j, ...written.get(j.id) }));
  }

  // The version of each piece on a page, by name. Those of `last` are kept, and `last` itself if nothing has changed.
  function versionsOn(page, last) {
    const pieces = Object.values(world.pieces).filter((p) => p.page === page), stays = ({ name, rev, placed }) => last?.has(name) && last.get(name).rev === rev && last.get(name).placed === placed;
    if (last?.size === pieces.length && pieces.every(stays)) return last;
    return new Map(pieces.map((p) => [p.name, stays(p) ? last.get(p.name) : createVersion(p)]));
  }

  // What everyone on a page needs to go from one view to a newer one, as bytes, or null.
  function difference(had, now) {
    const parts = Object.entries(now.fields).filter(([key, json]) => json !== had.fields[key]).map(([key, json]) => `"${key}":${json}`);
    const add = (key, value) => parts.push(`"${key}":${JSON.stringify(value)}`);
    if (had.pages !== now.pages) {
      const gone = [...had.pages.keys()].filter((name) => !now.pages.has(name)).map((name) => [name, null]);
      const changed = [...[...now.pages].filter(([name, n]) => n !== had.pages.get(name)), ...gone];
      if (changed.length) add("pages", changed);
    }
    const jobs = changedJobs(had.jobs, now.jobs);
    if (jobs.length) add("jobs", jobs);
    // What a browser has of the text already is not sent again. public/incoming.js puts it back together.
    const drafts = [...now.drafts].filter(([id, html]) => html !== (had.drafts.get(id) ?? "")).map(([id, html]) => {
      const old = had.drafts.get(id) ?? "", keep = common(old, html);
      return [id, keep, html.slice(keep)];
    });
    if (drafts.length) add("drafts", drafts);
    // Every piece on this page, each as what is new of it to those who hold the old view.
    if (now.held !== had.held) parts.push(`"pieces":[${[...now.held].map(([name, version]) => version.since(had.held?.get(name))).join()}]`);
    // Only what is new. A viewer who missed more than RECENT changes finds a gap and starts the list over.
    if (now.rev !== had.rev) add("news", history.rows.slice(Math.max(0, had.rev, world.rev - RECENT)));
    return parts.length ? Buffer.from(`data: {${parts.join()}}\n\n`) : null;
  }

  // The newest view of every page someone is on, and what is for one person alone.
  function look() {
    count();
    const all = progress();
    const queue = all.filter((j) => j.stage === "queued").sort(byTurn), away = all.filter((j) => j.stage === "away");
    const active = all.filter((j) => j.stage !== "queued" && j.stage !== "away").sort((a, b) => Boolean(a.doneAt) - Boolean(b.doneAt) || a.seq - b.seq);
    const { rev, duels } = world;
    const jobs = [...active, ...queue, ...away].slice(0, SHOWN).map((j) => brief(j, SPARKS));
    const common = { people: JSON.stringify(crowd.people), queued: JSON.stringify(queue.length), gone: JSON.stringify(goneStickers()) };
    const order = JSON.stringify(jobs.map((j) => j.id));
    const last = views;
    views = new Map();
    for (const { page } of viewers.values()) {
      if (views.has(page)) continue;
      const writing = all.filter((j) => isWriting(j) && j.page === page && NAME.test(j.target)).slice(0, PREVIEWS); // Moves and themes have nothing to show yet.
      const now = {
        rev, jobs, pages: crowd.pages,
        fields: { order, page: JSON.stringify(page), ...common, here: JSON.stringify(crowd.here(page)), duels: JSON.stringify(duels.filter((d) => d.page === page)), previews: JSON.stringify(writing.map((j) => ({ id: j.id, run: j.id, name: j.target, box: j.box }))) },
        held: versionsOn(page, last.get(page)?.view.held),
        drafts: new Map(writing.map((j) => [j.id, j.html])),
      };
      const old = last.get(page)?.view ?? NOTHING, bytes = difference(old, now);
      views.set(page, bytes ? { view: now, from: new Map([[old, bytes]]) } : { view: old, from: new Map() });
    }

    const own = Map.groupBy(all, (j) => j.author), ahead = new Map(queue.map((j, i) => [j.id, i])), told = new Map();
    return function mineOf(id) {
      if (!own.has(id)) return "[]";
      // The newest few, every failure, so nobody misses why a prompt came to nothing, and all that need one of the author's tabs.
      const isTold = (j, i, { length }) => j.stage === "failed" || j.stage === "away" || Boolean(askOf(j.id)) || i >= length - 4;
      if (!told.has(id)) told.set(id, JSON.stringify(own.get(id).filter(isTold).map((j) => ({ ...forOwner(j), ahead: ahead.get(j.id), ask: askOf(j.id) }))));
      return told.get(id);
    };
  }

  // Viewers who hold the same view are sent the same bytes. After a pause that is still true of most of them.
  function sendView(res, v) {
    const { view, from } = views.get(v.page), had = v.view;
    if (view === had) return;
    if (!from.has(had)) from.set(had, difference(had, view));
    v.view = view;
    if (from.get(had)) write(res, v, from.get(had));
  }

  function sendMine(res, v, mine) {
    const taken = v.id && v.rev !== null && v.rev < world.rev ? history.takenFrom(v.id, v.rev) : []; // Only for those who were here.
    v.rev = world.rev;
    if (mine === v.mine && !taken.length) return;
    v.mine = mine;
    write(res, v, `event: mine\ndata: {"jobs":${mine}${taken.length ? `,"taken":${JSON.stringify(taken)}` : ""}${boot ? `,"boot":${JSON.stringify(boot)}` : ""}}\n\n`);
  }

  function tick() {
    kitchen.tick();
    const mineOf = look();
    ticks++;
    const share = Math.floor(SITE_BYTES / 2 / Math.max(1, viewers.size));
    const helping = Math.min(HELPING, share);
    const say = data.takeMessages(Math.min(LIMITS.messagesPerTick, share));
    const thrown = reactions.take(viewers.size);
    const cut = new Map(); // Viewers of one page who are equally far along share one helping, and the bytes of it.
    const helpingOf = (page, seen) => {
      const key = `${page} ${seen}`;
      if (!cut.has(key)) {
        const next = seen === null ? null : data.since(seen, page, helping), parts = [next?.text, say.get(page)].filter(Boolean);
        cut.set(key, { next, bytes: parts.length ? Buffer.from(`event: shared\ndata: {${parts.join()}}\n\n`) : null });
      }
      return cut.get(key);
    };
    for (const [res, v] of viewers) {
      if (v.blocked) continue; // A slow phone skips frames, then catches up from the current state.
      if (ticks - v.beat >= BEAT_TICKS) { v.beat = ticks; write(res, v, beatFor(0)); }
      sendView(res, v);
      if (!v.blocked) sendMine(res, v, mineOf(v.id));
      if (v.blocked) continue;
      // A value bigger than one helping is sent whole and paid back by waiting.
      v.credit = Math.min(helping, v.credit + helping);
      const { next, bytes } = helpingOf(v.page, v.credit > 0 ? v.seen : null);
      if (next) { v.seen = next.v; v.credit -= next.size; }
      if (bytes) write(res, v, bytes);
      const flying = thrown(v.page);
      if (flying && !v.blocked) write(res, v, flying);
    }
  }

  return { join, tick, isOpen: (page) => [...viewers.values()].some((v) => v.page === page), isHere: (person) => [...viewers.values()].some((v) => v.id === person), get count() { return viewers.size; } };
}
