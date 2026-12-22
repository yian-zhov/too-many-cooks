// Loaded into a server under test with --import: its requests to providers go to the fake one at FAKE_MODEL,
// and each call of the model gets three seconds instead of the kitchen's own limits.
import { LIMITS_MS } from "../server/kitchen.mjs";

const realFetch = globalThis.fetch;
globalThis.fetch = (url, options) => realFetch(`${process.env.FAKE_MODEL}${new URL(url).pathname}`, options);

const realTimeout = AbortSignal.timeout;
AbortSignal.timeout = (ms) => realTimeout.call(AbortSignal, Object.values(LIMITS_MS).includes(ms) ? 3000 : ms);
