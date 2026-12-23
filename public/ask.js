// Asks a model with the player's own key, from this browser. The key goes from here to ask-worker.js and to nobody else.
import { playCanned } from "./canned.js";
import { LineError } from "./provider-ask.js";
import { ModelError } from "./provider-stream.js";

const errorOf = ({ kind, ...more }) => (kind === "lost" ? new LineError("the tunnel broke", more) : new ModelError(kind, more));

// `keyOf(provider)` is the saved key or null. `post(path, body)` resolves to a Response of our server.
export function createAsk({ keyOf, post, open = () => new Worker("/ask-worker.js", { type: "module" }) }) {
  const calls = new Map(); // number -> { resolve, reject, onText }
  let worker = null, last = 0;

  function start() {
    worker = open();
    worker.onmessage = ({ data: { id, text, done, failed } }) => {
      const call = calls.get(id);
      if (!call) return; // It was stopped.
      if (text !== undefined) return call.onText(text);
      calls.delete(id);
      return failed ? call.reject(errorOf(failed)) : call.resolve(done);
    };
    // It did not load, or it broke. The next request gets a new one. Another error of this one may be on its way already, and is not heard.
    worker.onerror = () => {
      worker.onmessage = worker.onerror = null;
      worker.terminate();
      worker = null;
      const all = [...calls.values()];
      calls.clear();
      for (const { reject } of all) reject(new ModelError("other"));
    };
  }

  function call(message, { signal, onText } = {}) {
    signal?.throwIfAborted();
    if (!worker) start();
    const id = ++last;
    return new Promise((resolve, reject) => {
      const stop = () => { calls.delete(id); worker?.postMessage({ id, stop: true }); reject(signal.reason); };
      const over = (how) => (result) => { signal?.removeEventListener("abort", stop); how(result); };
      calls.set(id, { resolve: over(resolve), reject: over(reject), onText });
      signal?.addEventListener("abort", stop, { once: true });
      worker.postMessage({ id, ...message });
    });
  }

  return {
    // `body` is the whole request as our server made it, and `ticket` is for its one tunnel. Calls onText with each part of the answer and
    // resolves to { usage, finish }, see provider-stream.js. Throws a ModelError, or a LineError if the tunnel broke.
    // In the demo the answer has come with the question, as `canned`. It is played, and there is no key and no tunnel.
    async ask(provider, body, { ticket, canned, signal, onText = () => {} }) {
      if (canned) return playCanned(canned, { signal, onText });
      const apiKey = keyOf(provider);
      if (apiKey === null) throw new ModelError("key");
      return call({ ask: { provider, body, apiKey, ticket } }, { signal, onText });
    },

    // Asks the provider about a key, saved or not, without generating anything. Resolves to { valid } or { valid: false, kind }.
    async check(provider, apiKey) {
      try {
        const res = await post("/key-ticket", { provider });
        if (!res.ok) return { valid: false, kind: res.status === 429 ? "rate" : "other" };
        const { ticket } = await res.json();
        return await call({ check: { provider, apiKey, ticket } });
      } catch (err) {
        console.warn(err.message);
        return { valid: false, kind: "other" };
      }
    },
  };
}
