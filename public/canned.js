// Plays an answer of the demo, at the pace of a model, where otherwise the player's model would be asked. `canned` comes with the question:
// after `waitMs` there are `chars` more characters every `everyMs`. It goes by the clock, because a hidden tab gets few turns.
const pause = (ms, signal) => new Promise((resolve, reject) => {
  const stop = () => { clearTimeout(timer); reject(signal.reason); };
  const timer = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, ms);
  signal.addEventListener("abort", stop, { once: true });
});

// Resolves to what ask() of ask.js does. Nobody was asked, so no tokens were used.
export async function playCanned({ text, waitMs, chars, everyMs }, { signal, onText }) {
  signal.throwIfAborted();
  await pause(waitMs, signal);
  const began = performance.now();
  for (let at = 0; at < text.length;) {
    const steps = everyMs ? 1 + Math.floor((performance.now() - began) / everyMs) : Infinity, upTo = Math.min(text.length, chars * steps);
    if (upTo > at) onText(text.slice(at, upTo));
    at = upTo;
    if (at < text.length) await pause(everyMs, signal);
  }
  return { usage: null, finish: "stop" };
}
