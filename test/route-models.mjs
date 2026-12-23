// Loaded with --import into a server under test, or into the eval, whose requests to providers then go to the fake one at FAKE_MODEL.
// Each call of the model gets CALL_MS, three seconds if that is not given, instead of the kitchen's own limits.
import crypto from "node:crypto";
import { appendFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { LIMITS_MS } from "../server/kitchen.mjs";

const realFetch = globalThis.fetch;
globalThis.fetch = (url, options) => realFetch(`${process.env.FAKE_MODEL}${new URL(url).pathname}`, options);

const realTimeout = AbortSignal.timeout;
AbortSignal.timeout = (ms) => realTimeout.call(AbortSignal, Object.values(LIMITS_MS).includes(ms) ? Number(process.env.CALL_MS ?? 3000) : ms);

// Writes down the mark of every address, and of any key the server should make one of, in the file KEY_MARKS, so that a test can look for
// them. A public id is made of a private one, which is neither.
const { createHmac } = crypto;
if (process.env.KEY_MARKS) {
  crypto.createHmac = (...how) => {
    const hmac = createHmac(...how), { update, digest } = hmac;
    let marked = false;
    hmac.update = (text, ...rest) => { marked ||= /MARKED|^\d+\.\d+\.\d+\.\d+$/.test(text); update.call(hmac, text, ...rest); return hmac; };
    hmac.digest = (...as) => { const made = digest.call(hmac, ...as); if (marked) appendFileSync(process.env.KEY_MARKS, `${made}\n`); return made; };
    return hmac;
  };
  syncBuiltinESMExports();
}
