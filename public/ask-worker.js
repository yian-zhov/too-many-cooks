// The only place that speaks to a model provider. It is handed the key with each request and forgets it afterwards. The policy it comes with
// (server/origins.mjs) lets it reach the tunnels of this site and the library beside it, and nothing else.
import init, { Tls } from "./lib/sealed-tls-1.0.0/tls.js";
import { askProvider, checkKey } from "./provider-ask.js";
import { ModelError } from "./provider-stream.js";
import { sealedFetch } from "./sealed-fetch.js";

const WIRE = new URL("/wire/", location.href).href.replace(/^http/, "ws");
const send = (request) => sealedFetch({ Tls, wire: WIRE, ...request });
const running = new Map(); // number of a request -> what stops it

// In: { id, ask } or { id, check }, with what provider-ask.js needs, or { id, stop: true }. Out: { id, text } for each part of an answer, and
// then { id, done } or { id, failed }. The provider's own words about an error stay here: they may quote the key.
onmessage = async ({ data: { id, ask, check, stop } }) => {
  if (stop) return running.get(id)?.abort();
  const control = new AbortController();
  running.set(id, control);
  try {
    await init(); // It keeps a library that is there and forgets a load that failed, so nothing of it is kept here.
    const done = check ? await checkKey(send, check) : await askProvider(send, { ...ask, signal: control.signal, onText: (text) => postMessage({ id, text }) });
    postMessage({ id, done });
  } catch (err) {
    const { kind, status, finish, opened } = err;
    if (!(err instanceof ModelError)) console.warn(err.message);
    postMessage({ id, failed: { kind: kind ?? "other", status, finish, opened } });
  } finally {
    running.delete(id);
  }
};
