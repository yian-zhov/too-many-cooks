// Loaded into a server under test with --import: its requests to providers go to the fake one at FAKE_MODEL,
// and each call of the model gets three seconds instead of the kitchen's own limits.
import crypto from "node:crypto";
import { appendFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { LIMITS_MS } from "../server/kitchen.mjs";

const realFetch = globalThis.fetch;
globalThis.fetch = (url, options) => realFetch(`${process.env.FAKE_MODEL}${new URL(url).pathname}`, options);

const realTimeout = AbortSignal.timeout;
AbortSignal.timeout = (ms) => realTimeout.call(AbortSignal, Object.values(LIMITS_MS).includes(ms) ? 3000 : ms);

// Writes down what the server makes of a player's key, in the file KEY_MARKS, so that a test can look for that too.
const { createHmac } = crypto;
if (process.env.KEY_MARKS) {
  crypto.createHmac = (...how) => {
    const hmac = createHmac(...how), { update, digest } = hmac;
    let marked = false;
    hmac.update = (text, ...rest) => { marked ||= String(text).includes("MARKED"); update.call(hmac, text, ...rest); return hmac; };
    hmac.digest = (...as) => { const made = digest.call(hmac, ...as); if (marked) appendFileSync(process.env.KEY_MARKS, `${made}\n`); return made; };
    return hmac;
  };
  syncBuiltinESMExports();
}
