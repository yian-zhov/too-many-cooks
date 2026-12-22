// Where stickers are drawn: a line, a fixed number at once, and one for each person. Only its maker hears how a sticker gets on.
import { MODEL_FAILURES } from "./kitchen.mjs";
import { quoted } from "./runner.mjs";
import { readSticker, WHYS } from "./sticker-check.mjs";
import { newId } from "./stickers.mjs";

export const AT_ONCE = 20, MOST_WAITING = 100;
export const LIMIT_MS = 120_000;
export const MAX_ANSWER = 24_000; // characters, words around the drawing included
const TELL_MS = 250, TAIL = 60;

// An error's own words may hold anything, so the maker gets one of these codes and the words stay in the server's log.
const whyOf = (err) => (WHYS.includes(err.why) ? err.why : err.detail === "stream ended with length" ? "too-big" : MODEL_FAILURES[err.kind] ?? "broken");

// `add` puts a sticker into the pack. `most` and `limitMs` are for tests.
export function createStudio({ add, most = AT_ONCE, limitMs = LIMIT_MS }) {
  let waiting = [], drawing = [];

  // `tell` gets each line of news: { id }, { stage: "queued", ahead }, { stage: "thinking" | "drawing", secs, chars, tail },
  // and at the end { stage: "live", usd } or { stage: "failed", why, what, usd }. Returns "busy", "full", or a promise of the end.
  function make({ author, prompt, cook, tell }) {
    if ([...waiting, ...drawing].some((job) => job.author === author)) return "busy";
    if (waiting.length >= MOST_WAITING) return "full";
    const { promise, resolve } = Promise.withResolvers();
    const job = { id: newId(), author, prompt, cook, tell, done: resolve };
    waiting = [...waiting, job];
    tell({ id: job.id });
    pump();
    if (waiting.includes(job)) tell({ stage: "queued", ahead: waiting.indexOf(job) });
    return promise;
  }

  function pump() {
    const next = waiting.slice(0, Math.max(0, most - drawing.length));
    if (!next.length) return;
    waiting = waiting.slice(next.length);
    drawing = [...drawing, ...next];
    waiting.forEach((job, ahead) => job.tell({ stage: "queued", ahead }));
    next.forEach(run);
  }

  async function run({ id, author, prompt, cook, tell, done }) {
    const signal = AbortSignal.timeout(limitMs), began = Date.now();
    let answer = "", usd, end;
    const progress = () => tell({ stage: answer ? "drawing" : "thinking", secs: Math.floor((Date.now() - began) / 1000), chars: answer.length, tail: answer.slice(-TAIL) });
    progress();
    const timer = setInterval(progress, TELL_MS);
    try {
      for await (const chunk of cook.draw({ prompt, signal, onUsage: (usage) => { ({ usd } = usage); } })) {
        signal.throwIfAborted();
        answer += chunk;
        if (answer.length > MAX_ANSWER) throw Object.assign(new Error("too long"), { why: "too-big" });
      }
      add({ id, by: author, name: prompt, art: readSticker(answer) });
      end = { stage: "live", usd };
    } catch (err) {
      const why = signal.aborted ? "timeout" : whyOf(err);
      console.warn("sticker failed", id, why, quoted(err.message), err.detail ? quoted(err.detail) : "");
      end = { stage: "failed", why, what: err.what || undefined, usd };
    } finally {
      clearInterval(timer);
      drawing = drawing.filter((job) => job.id !== id);
    }
    tell(end);
    done();
    pump();
  }

  return { make };
}
