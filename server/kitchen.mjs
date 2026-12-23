// The queue: a fixed number of burners, so a crowd makes the line longer and never the load higher.
// Each prompt takes two calls of the model: a cheap one that decides where it is going, and one that writes.
// What was written with thought is tried in its author's browser. If it cannot be used or does not hold, it is written once more.
// If others have changed the piece meanwhile, both changes are brought together; see landing.mjs.
import { HOME, idOf, NAME, THEME } from "../public/place.js";
import { faultIn } from "./check-code.mjs";
import { NO_CHANGE } from "./edits.mjs";
import { createLanding } from "./landing.mjs";
import { createBoxReader, movableOn } from "./moves.mjs";
import { countOf, MOST_AROUND, MOST_PROMPTS, REFUSALS, refused } from "./pages.mjs";
import { pastOf } from "./past.mjs";
import { createAnswerReader } from "./patch.mjs";
import { createRecent } from "./recent.mjs";
import { quoted } from "./runner.mjs";
import { without } from "./takedown.mjs";
import { themeFault } from "./theme.mjs";
import { hiderOf } from "./cover.mjs";
import { mergeNotes, NOTE_LIMITS } from "./notes.mjs";
import { verdictOf } from "./trials.mjs";
import { readTriage } from "./triage.mjs";

export const MAX_QUEUE = 300;
export const LINGER_MS = 4_000;
// For one answer of the model; a second try gets as long again. Thinking took up to 71 seconds on 2026-12-21.
export const LIMITS_MS = { plan: 45_000, write: 180_000, think: 300_000, all: 480_000 };
export const MOST_ANSWERS = 2; // for one prompt, whatever was wrong with the first
const MOST_PLAYS = 2; // of one answer, if the piece changes under it
export const STAGES = ["queued", "aiming", "thinking", "writing", "trying", "duel", "live", "lost", "gone", "failed"];
const COOKING = new Set(["aiming", "thinking", "writing", "trying"]);
const MAX_FAILURES = 300;

// Viewers get one of these codes. An error's own words may hold anything, so they stay in the server's log.
export const MODEL_FAILURES = { key: "model-key", balance: "model-balance", rate: "model-rate", declined: "declined" };
const ANSWER_FAILURES = { ...Object.fromEntries(["too much code", "no code", "no plan", "unknown action", "unknown kind", "bad request", "bad target", "bad page"].map((m) => [m, "bad-answer"])), "bad code": "code", [NO_CHANGE]: "same" };
export const FAILURES = [...new Set(["timeout", "broken", ...Object.values(MODEL_FAILURES), ...Object.values(ANSWER_FAILURES), ...REFUSALS])];
const lookup = (table, key) => (Object.hasOwn(table, key) ? table[key] : undefined);
const codeOf = (err) => err.refusal ?? lookup(MODEL_FAILURES, err.kind) ?? lookup(ANSWER_FAILURES, err.message) ?? (err instanceof SyntaxError ? "bad-answer" : "broken");

const DONE = new Set(["live", "lost", "gone", "failed"]);
const STOPPED = { stage: "gone", html: "", tail: "" }; // Its code may be that of the thing that was taken down.

// `dryRun(id, code)` tries the server code of the piece `id`. `faultsOf(run)` are the errors browsers had with that script.
// `tryOut({ jobId, author, html, check, was, box, signal })` plays a change and resolves to what readTrial in server/trials.mjs says, or to null if nobody can.
// `pace(person)` counts one more prompt of { author, address } and returns null, or says why that is too fast; see createShares.
// A cook is { triage(order), write(order) }; see tools/key-cook.mjs and server/remote-cook.mjs.
export function createKitchen({ world, burners = 6, now = Date.now, dryRun, faultsOf = () => [], tryOut = async () => null, pace = () => null }) {
  const jobs = new Map();
  // job id -> { cook, last, address, stop, uses }, until it is done. It never becomes part of the job, which others see: a cook holds its player's key.
  // `address` is the mark of where it was asked for, see createAddressMark, `last` is the answer that did not help, `stop` ends the work on it, `uses` are the jobs whose code the model gets to see.
  const hidden = new Map();
  const recent = createRecent({ now });
  let seq = 0, failures = [];

  const set = (id, change) => {
    const job = jobs.get(id);
    const done = DONE.has(change.stage);
    if (done) hidden.delete(id);
    if (job) jobs.set(id, { ...job, ...change, ...(done ? { doneAt: now() } : {}) });
  };
  const all = () => [...jobs.values()];
  const cooking = () => all().filter((j) => COOKING.has(j.stage));

  // The prompts that are not done yet, without the one that asks.
  const underWay = (asking) => all().filter((j) => j.id !== asking && hidden.has(j.id)).map((j) => ({ author: j.author, address: hidden.get(j.id).address, page: j.page }));
  // Why this person may not open `page`, or null. Their prompts under way count.
  const refusal = (person, page, asking) => world.refusal(person, page, underWay(asking));
  function mayOpen(id, page) {
    const no = refusal({ author: jobs.get(id).author, address: hidden.get(id).address }, page, id);
    if (no) throw refused(no);
  }

  // `page` is the one the player was looking at. `last` is an answer from recent.find that this prompt shall improve on.
  // Returns a job id, "own-prompts" or "network-busy" if this person or their address has too many under way, what `pace` says, or null if the line is full.
  function submit(prompt, author, cook, page = HOME, last = null, address = null) {
    const person = { author, address }, has = countOf(underWay(), person);
    if (has.author >= MOST_PROMPTS) return "own-prompts";
    if (has.address >= MOST_AROUND) return "network-busy";
    const queued = all().filter((j) => j.stage === "queued").length;
    if (queued >= MAX_QUEUE) return null;
    const tooFast = pace(person);
    if (tooFast) return tooFast;
    const id = `${now().toString(36)}-${++seq}`;
    hidden.set(id, { cook, last, address, stop: new AbortController(), uses: last ? [last.jobId] : [] });
    jobs.set(id, { id, seq, prompt, author, stage: "queued", page, target: null, box: null, html: "", tail: "", chars: 0, redo: false, secs: 0, bill: null, again: false, tried: null, draft: null });
    pump();
    return id;
  }

  // Asks once more for what an own recent answer did not do. Returns "gone", or what submit() does.
  function retry(author, jobId, cook, address = null) {
    const last = recent.find(author, jobId);
    const isThere = ({ action, page, target }) => (action === "move" ? movableOn(world.pieces, page).length > 0 : Boolean(world.pieces[idOf(page, target)]));
    if (!last || world.down.has(jobId) || !isThere(last.plan)) return "gone";
    return submit(last.prompt, author, cook, last.plan.page, last, address);
  }

  // Next prompt comes from whoever has the fewest on the stove, so one person cannot hog the line.
  function pump() {
    while (cooking().length < burners) {
      const busy = (a) => cooking().filter((j) => j.author === a).length;
      const next = all().filter((j) => j.stage === "queued").sort((a, b) => busy(a.author) - busy(b.author) || a.seq - b.seq)[0];
      if (!next) return;
      set(next.id, { stage: "aiming" });
      run(next.id);
    }
  }

  // What each call took, for the player who pays for it.
  const count = (id, step) => (usage) => {
    const calls = [...jobs.get(id)?.bill?.calls ?? [], { step, ...usage }];
    set(id, { bill: { calls, usd: calls.reduce((sum, c) => sum + c.usd, 0) } });
  };

  // Resolves to what is wrong with it, or to null. The reader of a move has checked all there is to check.
  async function fault(patch) {
    if (patch.action === "move") return null;
    return patch.target === THEME ? themeFault(patch) : faultIn(patch, (code) => dryRun(idOf(patch.page, patch.target), code));
  }
  const landing = createLanding({ world, fault });

  async function decide(id, { prompt, page, pieces, past, signal }) {
    const { cook, last } = hidden.get(id);
    if (last) {
      const { page: on, target } = last.plan;
      return { ...last.plan, box: pieces[idOf(on, target)]?.box ?? last.plan.box, need: last.plan.need.filter((n) => pieces[n]), kind: "bug", think: true };
    }
    return readTriage(await cook.triage({ prompt, page, pieces, past, signal, onUsage: count(id, "plan") }), { page, pieces });
  }

  // One answer from the model. Resolves to { patch } or to { error, answer } if the model can put it right.
  // `base` is the version its edits are for.
  async function ask(id, { past, base, ...asked }) {
    // What was taken down since this prompt began is not sent any more, not even in a second try.
    const order = { ...asked, pieces: without(asked.pieces, world.down), past: past() };
    const { plan, fix, signal } = order;
    set(id, { stage: plan.think ? "thinking" : "writing", since: now(), secs: 0, html: "", tail: "", chars: 0, redo: Boolean(fix) });
    const reader = plan.action === "move" ? createBoxReader({ plan, pieces: asked.pieces }) : createAnswerReader({ plan, old: base, kept: fix?.kind === "check" ? fix.patch : null });
    let chars = 0;
    for await (const chunk of hidden.get(id).cook.write({ ...order, onUsage: count(id, fix ? "mend" : "write") })) {
      signal.throwIfAborted();
      reader.push(chunk);
      chars += chunk.length;
      set(id, { stage: "writing", box: reader.box, html: reader.html, tail: reader.tail, chars });
    }
    try {
      const patch = reader.finish();
      if (patch.code && !world.hasRoomForCode(patch.page)) throw refused("server-full"); // The model cannot put that right.
      const error = await fault(patch);
      return error ? { error, answer: reader.raw } : { patch, answer: reader.raw, changes: reader.edited ? reader.raw : "" };
    } catch (err) {
      if (err.kind !== "mendable") throw err;
      return { error: err.message, why: err.why, answer: reader.raw };
    }
  }

  // What landing.mjs has to know of an answer. A prompt stops if anything that was mixed into it is taken down.
  function changeOf(id, { patch, base }) {
    const onMix = (more) => { const one = hidden.get(id); hidden.set(id, { ...one, uses: [...new Set([...one.uses, ...more])] }); };
    return { patch, base, signal: hidden.get(id).stop.signal, onMix };
  }

  // Plays a change that took thought, as it would go live now, against what is live. Resolves to { tried }, or to { error, live } if the
  // two do not go together. Effects, moves and themes need a whole page, which a trial does not have.
  async function play(id, n, { plan, patch, base }) {
    if (!plan.think || patch.target === "effects" || !NAME.test(patch.target)) return { tried: null };
    for (let k = 1; ; k++) {
      const { patch: draft, live, error } = await landing.fit(changeOf(id, { patch, base }));
      if (error) return { error, live };
      set(id, { stage: "trying", draft: `${id}#${n}.${k}` });
      const { html, check, box } = draft, { stop } = hidden.get(id), theme = world.pieces[idOf(patch.page, THEME)]?.html;
      const tried = verdictOf(await tryOut({ jobId: id, author: jobs.get(id).author, html, check, was: live?.html ?? null, box, ...(theme && { theme }), signal: stop.signal }), check);
      stop.signal.throwIfAborted();
      if (tried.result === "none" || landing.isSameCode(idOf(patch.page, patch.target), live)) return { tried };
      // It has changed again. What failed most likely still does, but nobody has seen the new mixture work.
      if (k === MOST_PLAYS) return { tried: tried.result === "failed" ? tried : { result: "none", saw: "" } };
    }
  }

  // Answers until one holds and has landed. When there may be no more answers, the last one that can be used lands as it is.
  // `arrive(answer, landed)` puts it on the page.
  async function cook(id, order, { within, arrive }) {
    const begun = now();
    let { plan, base } = order, best = null, fix;
    const land = (last) => landing.land(changeOf(id, best), { last, put: (landed) => arrive(best, landed) });
    for (let n = 1; n <= MOST_ANSWERS; n++) {
      const limit = Math.max(1, Math.min(plan.think ? LIMITS_MS.think : LIMITS_MS.write, begun + LIMITS_MS.all - now()));
      let answer;
      try {
        answer = await ask(id, { ...order, plan, base, fix, signal: within(limit) });
      } catch (err) {
        if (!best) throw err;
        console.warn("second answer failed", id, codeOf(err), quoted(err.message)); // The first one can be used, and the player was promised a change.
        break;
      }
      if (answer.patch) {
        let { tried = null, error, live } = await play(id, n, { plan, patch: answer.patch, base });
        best = { plan, patch: answer.patch, base, changes: answer.changes, tried };
        if (!error && !tried?.fix) {
          ({ error, live } = await land(n === MOST_ANSWERS));
          if (!error) return;
        }
        fix = error ? { kind: "merged", error, live, answer: answer.answer } : { ...tried.fix, answer: answer.answer, patch: answer.patch };
        if (error) { // The next answer is about the piece as it is now: its code and where it lies.
          base = live;
          plan = { ...plan, box: live.box };
        }
      } else fix = { kind: "code", ...answer };
      plan = { ...plan, think: true }; // What goes back is written with thought.
    }
    if (!best) throw Object.assign(new Error(fix.why ?? "bad code"), { detail: fix.error });
    await land(true);
  }

  // What a change that did not hold tells the next one about it.
  const withOpen = (notes, saw) => mergeNotes({ open: `Tried and not right yet: ${saw}`.slice(0, NOTE_LIMITS.open) }, notes);

  async function run(id) {
    const { prompt, author, page } = jobs.get(id);
    const { pieces } = world, { last, stop, address } = hidden.get(id);
    let limit, signal;
    const within = (ms) => { limit = AbortSignal.timeout(ms); signal = AbortSignal.any([limit, stop.signal]); return signal; };
    const pastFor = (target, { events } = world, failed = failures) => () => pastOf({ events, failures: failed, down: world.down, author, id: target });
    try {
      mayOpen(id, page); // Things may have changed while it was in line, and nothing has been paid for yet.
      let plan = await decide(id, { prompt, page, pieces, past: pastFor("")().visitor, signal: within(LIMITS_MS.plan) });
      stop.signal.throwIfAborted();
      if (plan.action === "put") mayOpen(id, plan.page); // The plan may name another page. The call that writes is the expensive one.
      set(id, { page: plan.page, target: plan.target, box: plan.box });
      if (plan.action === "move" && !movableOn(pieces, plan.page).length) return set(id, { stage: "gone" }); // Before the expensive call.
      if (plan.action !== "put" && plan.action !== "move") {
        const { result } = world.land({ ...plan, prompt, author, jobId: id, address });
        set(id, { stage: result, page: plan.page, target: plan.target, box: plan.box, again: false, tried: null });
      } else {
        const target = idOf(plan.page, plan.target), old = pieces[target];
        const uses = [last?.jobId, old?.jobId, ...plan.need.map((n) => pieces[n].jobId)].filter(Boolean);
        if (uses.some((job) => world.down.has(job))) return set(id, STOPPED);
        hidden.set(id, { ...hidden.get(id), uses });
        const faults = old ? faultsOf(old.run) : [];
        // Code that is known to throw needs thought whatever the plan says.
        if (faults.length) plan = { ...plan, think: true };
        const order = { prompt, plan, pieces, base: old, past: pastFor(target), faults, before: last?.changes };
        await cook(id, order, { within, arrive(done, { patch: { check, ...patch }, ...landed }) {
          if (patch.code && !world.hasRoomForCode(patch.page)) throw refused("server-full"); // The room may have gone to somebody else.
          const hider = hiderOf(plan, world.pieces);
          const tried = hider ? { result: "failed", saw: `${hider.name} covers the whole screen and hides this` } : done.tried;
          const notes = tried?.result === "failed" ? withOpen(patch.notes, tried.saw) : patch.notes;
          const { result } = world.land({ ...patch, ...landed, notes, prompt, author, jobId: id, address }), isLive = result === "live";
          if (isLive) recent.add({ jobId: id, author, prompt, plan: done.plan, changes: done.changes });
          set(id, { stage: result, page: patch.page, target: patch.target, box: patch.box, again: isLive, tried: tried && { result: tried.result, saw: tried.saw } });
        } });
      }
    } catch (err) {
      if (stop.signal.aborted) return; // takedown() has said so already.
      const why = limit?.aborted ? "timeout" : codeOf(err); // There is no limit yet if it was refused when its turn came.
      console.warn("prompt failed", id, why, quoted(err.message), err.detail ? quoted(err.detail) : "");
      const { page: on, target } = jobs.get(id);
      failures = [...failures, { jobId: id, author, prompt, page: on, target, why, at: now() }].slice(-MAX_FAILURES);
      set(id, { stage: "failed", why });
    } finally {
      pump();
    }
  }

  // Takes a job down for the keeper: `page` is where it belongs, `author` who asked for it. Returns false if it is down already.
  // A prompt under way must not bring the same thing back, so it stops, as "gone", if the model has or may have been given its code:
  // if it changes that piece, reads it, or thinks again about it. One that is still being planned stops too if it comes from a page the
  // thing was on or from its author, because the plan may quote it. So does one that changes a piece the thing was live in just now,
  // because it may have been mixed in. Any other prompt has seen a line about it at most and goes on;
  // what it makes is its own, and can be reported like anything else.
  function takedown(job, { page, author }) {
    const done = world.takedown(job, page);
    if (!done) return false;
    hidden.get(job)?.stop.abort();
    hidden.delete(job);
    jobs.delete(job);
    const pages = new Set(done.places.map((id) => id.slice(0, id.indexOf("/"))));
    const changes = (j) => COOKING.has(j.stage) && j.target !== null && done.places.includes(idOf(j.page, j.target));
    const quotes = (j) => j.stage === "aiming" && (j.author === author || pages.has(j.page));
    for (const j of all().filter(({ id }) => done.off.includes(id) || hidden.get(id)?.uses.includes(job) || quotes(jobs.get(id)) || changes(jobs.get(id)))) {
      hidden.get(j.id).stop.abort();
      set(j.id, STOPPED);
    }
    pump();
    return true;
  }

  // The prompt of a job that is running or came to nothing, for the keeper: the event log knows the others.
  function find(id) {
    const { prompt, page, author } = jobs.get(id) ?? failures.find((f) => f.jobId === id) ?? {};
    return prompt === undefined ? null : { prompt, page, author };
  }

  function tick() {
    for (const { jobId, result } of world.tick()) set(jobId, { stage: result });
    for (const j of all()) {
      if (j.doneAt && now() - j.doneAt > LINGER_MS) jobs.delete(j.id);
      const secs = Math.floor((now() - j.since) / 1000);
      if (j.stage === "thinking" && secs !== j.secs) set(j.id, { secs });
    }
  }

  return { submit, retry, refusal, tick, takedown, find, get jobs() { return all(); } };
}
