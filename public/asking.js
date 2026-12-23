// Answers the questions our server has for this player's model. The server cannot ask a provider, because it has no key. So it puts a question
// on the news of the player's own tabs (`ask` in the event "mine"), one of them takes it, asks the provider and brings the answer back part by
// part. What a page was in the middle of when it was left is asked again: by another tab, or by this one once it is back.
import { cutOff, reasonOf } from "./provider-stream.js";

const BATCH_MS = 500; // The server reads an answer from its beginning with every part, so it gets few and large ones.
const HIDDEN_MS = 3_000; // A tab that nobody looks at leaves the question to one that is seen for so long.
const AGAIN_MS = 1_000;
const LOST_MS = 1_800_000; // Longer than any prompt takes. What is older was over before the server started again.
const KEPT = "asking", MOST = 40;
const OVER = new Set(["duel", "live", "lost", "gone", "failed"]); // Stages in which there is nothing more to ask.

// `ask` is that of ask.js, `post(path, body)` resolves to a Response, `tab` is the one of this page's /events.
// `onBusy(is)` tells whether this tab is asking a model. `onLost(prompts)` gets those that a new start of the server has lost, the oldest first.
export function createAsking({ ask, post, tab, storage, document, onBusy, onLost, now = Date.now }) {
  let told = { jobs: [], boot: null }; // What the server said last.
  let busy = 0;
  const begun = new Map(); // `${job} ${number}` -> what stops it, for each question this tab has gone for, also if another one got it
  const later = new Map(); // the same -> the timer, while this tab is hidden

  // My prompts that are not done: { id, prompt, page, provider, model, boot, at }. All tabs share them.
  const read = () => JSON.parse(storage.getItem(KEPT) ?? "[]");
  const write = (all) => storage.setItem(KEPT, JSON.stringify(all.slice(-MOST)));
  const jobOf = (id) => told.jobs.find((j) => j.id === id);
  const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

  // Resolves to { status, said }. As long as our server cannot be reached it tries again.
  async function send(path, body, signal) {
    for (;;) {
      if (signal.aborted) return { status: null };
      try {
        const res = await post(path, body);
        if (res.status < 500 && res.status !== 429) return { status: res.status, said: [200, 409].includes(res.status) ? await res.json() : null };
      } catch (err) {
        console.warn(err.message);
      }
      await wait(AGAIN_MS);
    }
  }

  // Asks the model and brings what it says. Resolves to the LineError if the tunnel broke, otherwise the question is done with.
  async function answer({ ticket, provider, body, canned }, mine, signal) {
    const model = new AbortController(), stop = () => model.abort();
    signal.addEventListener("abort", stop, { once: true });
    let text = "", at = 0, end = null, broken = null, wake = () => {};
    async function listen() {
      try {
        // The key goes along only with what this player has chosen.
        if (provider !== mine.provider || body?.model !== mine.model) throw new Error("the question is not for the model that was chosen");
        const { usage, finish } = await ask(provider, body, { ticket, canned, signal: model.signal, onText(part) { text += part; wake(); } });
        const err = cutOff(finish);
        end = err ? { error: reasonOf(err), usage } : { ok: true, usage };
      } catch (err) {
        if (err.kind === "lost") broken = err;
        else end = { error: reasonOf(err) };
      }
      wake();
    }
    const heard = listen();
    try {
      for (;;) {
        if (!end && !broken && text.length <= at) await new Promise((resolve) => { wake = resolve; });
        if (!end && !broken) await Promise.race([wait(BATCH_MS), heard]);
        if (signal.aborted) return null;
        if (broken) return broken;
        const last = end;
        const { status, said } = await send("/answer", { ticket, at, text: text.slice(at), ...(last && { end: last }) }, signal);
        if (status === 200 || status === 409) at = said.at; // After a 409 it goes on from where the server is.
        if (status === 200 && last) return null;
        if (status === 200 || status === 409) continue;
        if (status === null || status === 410 || last?.error) return null; // Nobody waits for it any more.
        // The server does not take this answer, so it has to hear that there will be none.
        model.abort();
        await heard;
        text = text.slice(0, at);
        end = { error: "other" };
      }
    } finally {
      model.abort();
      signal.removeEventListener("abort", stop);
    }
  }

  async function work(mine, n, signal) {
    let used = null; // The ticket whose tunnel is used up. The server gives another one as soon as it has seen that, too.
    for (;;) {
      const { status, said } = await send("/take", { id: mine.id, n, tab }, signal);
      if (status !== 200) return; // Another tab has it, or it is off. The next question has the next number.
      if (said.ticket !== used) {
        onBusy(++busy > 0);
        const broken = await answer(said, mine, signal);
        onBusy(--busy > 0);
        if (!broken) return;
        if (broken.opened) used = said.ticket;
      }
      await wait(AGAIN_MS);
    }
  }

  function begin(name, run) {
    clearTimeout(later.get(name));
    later.delete(name);
    const stop = new AbortController();
    begun.set(name, stop);
    run(stop.signal);
  }

  // Goes for every question there is, and stops with those that are off.
  function look() {
    const open = new Set();
    for (const mine of read()) {
      const { stage, ask: question } = jobOf(mine.id) ?? {}, isAway = stage === "away";
      if (!isAway && !question) continue;
      const name = `${mine.id} ${isAway ? "away" : question.n}`;
      open.add(name);
      if (begun.has(name)) continue;
      // Only a tab that is seen says that its player is back: the news of a phone that sleeps may go on for a while. It says so with the number 0,
      // which no question has. Any other number is that of a question, also from a hidden tab whose tunnel broke, and brings nobody back.
      if (isAway && document.hidden) continue;
      const run = (signal) => (isAway ? send("/take", { id: mine.id, n: 0, tab }, signal) : work(mine, question.n, signal));
      if (!document.hidden) begin(name, run);
      else if (!later.has(name)) later.set(name, setTimeout(begin, HIDDEN_MS, name, run));
    }
    for (const [name, stop] of begun) if (!open.has(name)) { stop.abort(); begun.delete(name); }
    for (const [name, timer] of later) if (!open.has(name)) { clearTimeout(timer); later.delete(name); }
  }

  // Forgets what is over. What a server before this one was working on is lost, and the first tab that is seen gives it back.
  function settle() {
    const all = read(), { boot } = told;
    if (!boot || !all.length) return;
    const isLost = (one) => one.boot !== null && one.boot !== boot && !jobOf(one.id);
    const lost = document.hidden ? [] : all.filter(isLost);
    write(all.filter((one) => !lost.includes(one) && !OVER.has(jobOf(one.id)?.stage)).map((one) => (isLost(one) ? one : { ...one, boot })));
    const prompts = lost.filter(({ at }) => now() - at < LOST_MS).map(({ prompt }) => prompt);
    if (prompts.length) onLost(prompts);
  }

  function update({ jobs, boot = null }) {
    told = { jobs, boot };
    settle();
    look();
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { settle(); look(); } });

  return {
    update,
    // A prompt the server has accepted: { id, prompt, page, provider, model }, with the model it was sent for.
    add(one) {
      write([...read(), { ...one, boot: told.boot, at: now() }]);
      look(); // The news of it may have been faster.
    },
  };
}
