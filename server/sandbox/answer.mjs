// Checks what comes back from a run. The crowd's code can put anything in it, so nothing is taken on trust.
import { LIMITS } from "./limits.mjs";

const OPS = new Set(["set", "add", "push", "send"]);
const isText = (x, max) => typeof x === "string" && x.length <= max;
const isList = (x, max, fits) => Array.isArray(x) && x.length <= max && x.every(fits);
const isPair = (x) => Array.isArray(x) && x.length === 2;

const isOp = (x) => Array.isArray(x) && x.length === 3 && OPS.has(x[0]) && isText(x[1], LIMITS.key) && isText(x[2], LIMITS.value);
const isTimer = (x) => isPair(x) && Number.isInteger(x[0]) && typeof x[1] === "number" && x[1] >= LIMITS.timerMs && x[1] <= LIMITS.timerMaxMs;

function readReply(reply) {
  if (reply === undefined) return undefined;
  if (isText(reply?.json, LIMITS.answer)) return { ok: true, value: JSON.parse(reply.json) };
  if (!isText(reply?.error, LIMITS.line)) throw new Error("bad reply");
  return isText(reply.detail, LIMITS.line) ? { ok: false, error: reply.error, detail: reply.detail } : { ok: false, error: reply.error };
}

// Returns { ops, lines, errors, timers, names, people, reply }, or { fail } with the reason.
export function readAnswer(text) {
  try {
    const { out, fail } = JSON.parse(text);
    if (fail !== undefined) return { fail: isText(fail, 20) ? fail : "bad-output" };
    const { ops, lines, errors, timers, names, people, reply, fail: noticed } = JSON.parse(out);
    if (noticed === "memory") return { fail: "memory" };
    const isLine = (x) => isText(x, LIMITS.line);
    const good = isList(ops, LIMITS.ops, isOp) && isList(lines, LIMITS.lines, isLine) && isList(errors, LIMITS.lines, isLine)
      && isList(timers, LIMITS.timers, isTimer) && isList(names, LIMITS.handlers, (x) => isText(x, LIMITS.key)) && typeof people === "boolean";
    return good ? { ops, lines, errors, timers, names, people, reply: readReply(reply) } : { fail: "bad-output" };
  } catch {
    return { fail: "bad-output" };
  }
}
