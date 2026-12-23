// A cook without a key. It has a question ready, a tab of the author's browser comes for it and asks the provider, and brings back the answer
// part by part. To the kitchen it is a cook like any other: { triage(order), write(order) }.
// An order says for which job it is, as `jobId`. A job has one question at a time, and each one has the next number.
import { errorFor } from "../public/provider-stream.js";
import { LIMITS_MS } from "./kitchen.mjs";
import { choiceOf } from "./menu.mjs";
import { refused } from "./pages.mjs";
import { priced } from "./prices.mjs";
import { createQuestions } from "./questions.mjs";

// How long an answer may be, in characters, with whatever the model says around it.
export const ANSWER_CHARS = { plan: 4_000, write: 60_000 };
const MAX_TAB = 40;

// What arrives, for one reader. After the end nothing more gets in.
function createInbox() {
  let text = "", over = null, wake = () => {};
  return {
    push(more) { text += more; wake(); },
    close(how) { over ??= how; wake(); },
    // Yields the text and returns what close() was told. A failure does not wait until the text has been read.
    async* read() {
      while (!over?.error) {
        if (text) {
          const all = text;
          text = "";
          yield all;
        } else if (over) break;
        else await new Promise((resolve) => { wake = resolve; });
      }
      return over;
    },
  };
}

const errorOf = ({ why, error }) => {
  if (why === "late") return refused("timeout");
  if (why === "long") return new Error("too much code");
  return error && errorFor(error);
};
// What the kitchen gets if a tab has lost its tunnel in the middle: nothing is wrong with the question, so it may be asked again.
const lostLine = () => Object.assign(new Error("the tunnel broke"), { kind: "lost" });

// `tick()` has to be called now and then, like that of the tickets. `demo` has the demo's answers, which then go along with each question as
// `canned`, or is null.
export function createRemoteCooks({ tickets, demo = null, now = Date.now }) {
  const waiting = new Map(); // job id -> { jobId, author, n, step, size, provider, question, most, askedAt, until, inbox, tab, takenAt, ticket }

  // Takes a question off the board. What its ticket was good for ends here.
  function drop(ask) {
    if (waiting.get(ask.jobId)?.inbox !== ask.inbox) return;
    tickets.revoke(waiting.get(ask.jobId).ticket);
    waiting.delete(ask.jobId);
  }
  function settle(ask, over) {
    drop(ask);
    ask.inbox.close({ usage: over.usage, error: errorOf(over) });
  }
  // The question of a job if there is still time for it.
  function find(jobId) {
    const ask = waiting.get(jobId);
    if (!ask || now() < ask.until) return ask;
    settle(ask, { why: "late" });
    return undefined;
  }

  // Puts up a question and yields its answer. If `signal` aborts, or the reader has had enough, the question is off at once.
  async function* asking({ jobId, author, n, step, size, provider, choice, question, most, signal, onUsage }) {
    signal.throwIfAborted();
    const ask = { jobId, author, n, step, size, provider, question, most, askedAt: now(), until: now() + LIMITS_MS[size], inbox: createInbox(), tab: null, takenAt: null, ticket: null };
    const stop = () => { drop(ask); ask.inbox.close({ error: signal.reason }); };
    signal.addEventListener("abort", stop, { once: true });
    waiting.set(jobId, ask);
    try {
      const { usage, error } = yield* ask.inbox.read();
      if (usage) onUsage?.(priced(usage, choice, new Date(now())));
      if (error) throw error;
    } finally {
      signal.removeEventListener("abort", stop);
      drop(ask);
    }
  }

  return {
    // The cook for one prompt of one person. Provider and model must be on the menu.
    // `order.renew()`, if there is one, returns what of the order has to be read again when a tab comes for it: things may have been taken down.
    cookFor({ author, provider, model }) {
      const { choice } = choiceOf(provider, model), questions = createQuestions({ provider, model });
      let n = 0;
      const ask = (step, size, call, { signal, onUsage, renew = () => ({}), ...order }) => asking({
        jobId: order.jobId, author, n: ++n, step, size, provider, choice, most: step === "plan" ? ANSWER_CHARS.plan : ANSWER_CHARS.write, signal, onUsage,
        question() {
          const now = { ...order, ...renew() };
          return { body: questions[call](now), ...(demo && { canned: demo[call](now) }) };
        },
      });
      return {
        async triage(order) {
          let text = "";
          for await (const part of ask("plan", "plan", "triage", order)) text += part;
          return text;
        },
        write: (order) => ask(order.fix ? "mend" : "write", order.plan.think ? "think" : "write", "write", order),
      };
    },

    // The question a job waits with, for its author's browser: { n, step }, or null.
    askOf(jobId) {
      const ask = waiting.get(jobId);
      return ask ? { n: ask.n, step: ask.step } : null;
    },

    // A tab comes for question `n` of the job `id`. Returns { is: "ok", ticket, provider, body }, with `canned` in the demo, "taken" if another tab was first, "gone" or "bad".
    // The same tab gets the same again, because the reply may have been lost on the way. If its tunnel has closed since, the ticket is no
    // good for another one: then this is "gone", and the kitchen puts the question up anew, with the next number.
    take(author, { id, n, tab }) {
      if (typeof tab !== "string" || !tab || tab.length > MAX_TAB) return { is: "bad" };
      const ask = find(id);
      if (!ask || ask.author !== author || ask.n !== n) return { is: "gone" };
      if (ask.ticket && ask.tab !== tab) return { is: "taken" };
      if (ask.ticket && tickets.lineOf(ask.ticket).closedAt !== null) {
        drop(ask);
        ask.inbox.close({ error: lostLine() });
        return { is: "gone" };
      }
      if (ask.ticket) return { is: "ok", ticket: ask.ticket, provider: ask.provider, ...ask.question() };
      const { jobId, step, size, provider, most, until, inbox } = ask, question = ask.question();
      const ticket = tickets.give({ author, tab, job: jobId, step, size, provider, most, limitMs: until - now(), onText: inbox.push, onOver: (over) => settle(ask, over) });
      waiting.set(jobId, { ...ask, tab, takenAt: now(), ticket });
      return { is: "ok", ticket, provider, ...question };
    },

    // Every question that waits, for the kitchen: who came for it and when, and how the tunnel is. No tickets, and nothing of what is asked.
    asks: () => [...waiting.values()].map(({ jobId, author, n, step, askedAt, tab, takenAt, ticket }) => ({ jobId, author, n, step, askedAt, tab, takenAt, line: ticket && tickets.lineOf(ticket) })),

    tick() { for (const jobId of [...waiting.keys()]) find(jobId); },
  };
}
