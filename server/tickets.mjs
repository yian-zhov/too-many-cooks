// A ticket lets one tab of one person bring the answer to one question, and open one tunnel to the provider for it. Whoever holds it needs
// no other proof than being that person, so it cannot be guessed, and it is worth nothing once its question is over.
import { randomBytes } from "node:crypto";
import { END_ERRORS } from "../public/provider-stream.js";

const TICKET_BYTES = 16;
export const DONE_MS = 600_000; // How long an answer that was brought is known, for a browser that did not hear that it arrived.

const isCount = (n) => Number.isSafeInteger(n) && n >= 0;

// Longer than the browser gives its model, so that an answer of the last moment still arrives.
export const WAY_MS = 10_000;

// The tokens a browser says an answer took, null if it does not know, or undefined if that cannot be. They end up on its own player's bill.
export function readUsage(raw) {
  if (raw === undefined || raw === null) return null;
  const { inputTokens, cachedTokens, outputTokens } = raw;
  return [inputTokens, cachedTokens, outputTokens].every(isCount) && cachedTokens <= inputTokens ? { inputTokens, cachedTokens, outputTokens } : undefined;
}

// How an answer ended: { usage, error }, where `error` is one of END_ERRORS or null. Undefined if it makes no sense.
function readEnd(raw) {
  const { ok, error, usage: said } = raw ?? {}, usage = readUsage(said);
  if (usage === undefined) return undefined;
  if (ok === true && error === undefined) return { usage, error: null };
  return ok === undefined && END_ERRORS.includes(error) ? { usage, error } : undefined;
}

// `tick()` has to be called now and then: it ends what nobody has brought in time.
export function createTickets({ now = Date.now, random = randomBytes } = {}) {
  const open = new Map(); // ticket -> what give() was told, with { until, at, openedAt, closedAt, over }: `at` is how many characters are there
  const done = new Map(); // ticket -> { author, at, until }, once it has been answered

  // Ends a ticket. Its tunnel closes with it.
  function end(ticket) {
    const one = open.get(ticket);
    open.delete(ticket);
    one?.over.abort();
  }
  // The ticket if it still counts.
  function find(ticket) {
    const one = open.get(ticket);
    if (!one || now() < one.until) return one;
    end(ticket);
    one.onOver({ why: "late" });
    return undefined;
  }

  return {
    // `most` is how many characters the answer may have. `onText(text)` gets each new part of it. `onOver` is called once, unless the ticket is
    // revoked: with { why: "answered", usage, error }, { why: "long" } or { why: "late" }. Without the last three it is good for a tunnel only.
    // `size` says how much may come through its tunnel: a name in MAX_DOWN of server/wire.mjs. Without it there is no tunnel.
    give({ author, tab, job, step, size = null, provider, limitMs, most = 0, onText = () => {}, onOver = () => {} }) {
      const ticket = random(TICKET_BYTES).toString("base64url");
      open.set(ticket, { author, tab, job, step, size, provider, most, onText, onOver, until: now() + limitMs, at: 0, openedAt: null, closedAt: null, over: new AbortController() });
      return ticket;
    },

    // A part of an answer: `text` begins at the character `at`, and `end` comes with the last one. Returns { is, at }: "ok"; "gap" if the
    // text before it is missing, which has to be sent from `at` on; "bad" if it is no answer; or "gone", and then the browser should stop its model.
    answer(author, { ticket, at, text, end: raw }) {
      const old = done.get(ticket);
      if (old?.author === author) return { is: "ok", at: old.at };
      const one = find(ticket);
      if (!one || one.author !== author) return { is: "gone" };
      const last = raw === undefined ? null : readEnd(raw);
      if (!isCount(at) || typeof text !== "string" || last === undefined) return { is: "bad", at: one.at };
      const upTo = at + text.length;
      if (at > one.at || (last && upTo < one.at)) return { is: "gap", at: one.at };
      if (upTo > one.most) {
        end(ticket);
        one.onOver({ why: "long" });
        return { is: "gone" };
      }
      const fresh = text.slice(one.at - at), all = Math.max(one.at, upTo);
      open.set(ticket, { ...one, at: all });
      if (fresh) one.onText(fresh);
      if (last) {
        done.set(ticket, { author, at: all, until: now() + DONE_MS });
        end(ticket);
        one.onOver({ why: "answered", ...last });
      }
      return { is: "ok", at: all };
    },

    // Whose ticket it is, or null if it does not count.
    authorOf: (ticket) => find(ticket)?.author ?? null,

    // The one tunnel of a ticket: { author, tab, job, step, size, leftMs, signal, close }, or null. `signal` says that it has to close,
    // `close()` that it has. It may stay open for `leftMs`.
    open(ticket, provider) {
      const one = find(ticket);
      if (!one || one.provider !== provider || one.openedAt !== null) return null;
      open.set(ticket, { ...one, openedAt: now() });
      const close = () => { if (open.has(ticket)) open.set(ticket, { ...open.get(ticket), closedAt: now() }); };
      return { author: one.author, tab: one.tab, job: one.job, step: one.step, size: one.size, leftMs: one.until - now(), signal: one.over.signal, close };
    },

    // When the tunnel of a ticket was opened and closed, or null if the ticket is over.
    lineOf(ticket) {
      const { openedAt, closedAt } = open.get(ticket) ?? {};
      return openedAt === undefined ? null : { openedAt, closedAt };
    },

    // Its question is off. One that was answered stays answered.
    revoke: end,

    tick() {
      for (const ticket of [...open.keys()]) find(ticket);
      for (const [ticket, { until }] of done) if (now() >= until) done.delete(ticket);
    },
  };
}
