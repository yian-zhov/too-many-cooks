// Asks real models what players ask, through the site's own kitchen and cook. This costs money.
// Usage: node tools/eval-run.mjs --suite triage|edit|new|page|sticker [--models id,id] [--cases id,id] [--repeat 1] [--effort low|medium|high|max]
//        [--concurrency 6] [--cap 1] [--seconds 150] < one line of JSON: {"gemini":"key","deepseek":"key"}
// Without --models it asks the default model of every provider that has a key. --effort is how deep it thinks when it thinks.
// One line of JSON for each run of a case goes to stdout, so the output of several commands can be joined with cat. Progress goes to stderr.
// tools/eval-judge.mjs says what the results are worth. Keys are read from stdin only and never written anywhere.
// Changes are tried as on the site, in a process of its own instead of the author's browser; see tools/trial-apart.mjs for what that leaves open.
// Server code is tried in the real sandbox, which needs npm ci first.
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { THEME } from "../public/place.js";
import { DRAW_MS, whyOf } from "../public/errand.js";
import { ModelError } from "../public/provider-stream.js";
import { writeMessages, triageMessages } from "../server/context.mjs";
import { createKitchen } from "../server/kitchen.mjs";
import { PROVIDERS } from "../server/menu.mjs";
import { costOf } from "../public/cost.js";
import { ratesFor } from "../server/prices.mjs";
import { MAX_OUTPUT_TOKENS, MAX_PLAN_TOKENS, MAX_STICKER_TOKENS, MAX_THINKING_OUTPUT_TOKENS } from "../server/questions.mjs";
import { createSandbox } from "../server/sandbox/index.mjs";
import { movableOn } from "../server/moves.mjs";
import { stickerMessages } from "../server/sticker-rules.mjs";
import { readDrawing } from "../server/sticker-studio.mjs";
import { readTrial, verdictOf } from "../server/trials.mjs";
import { readTriage } from "../server/triage.mjs";
import { ME } from "./eval-scenes.mjs";
import { caseOf, SUITES, worldOf } from "./eval-suites.mjs";
import { createKeyCook } from "./key-cook.mjs";
import { createTrier } from "./trial-apart.mjs";

const OVER = new Set(["live", "duel", "gone", "failed"]);
const EFFORTS = ["minimal", "low", "medium", "high", "max"];

// The money: a call starts only if the most it can cost still fits under the cap, with all that is running.
function createPurse(capUsd) {
  let held = 0, empty = false;
  return {
    hold(usd) {
      if (held + usd > capUsd) {
        empty = true;
        throw new Error("the cost cap is reached");
      }
      held += usd;
    },
    settle(most, usd) { held += usd - most; },
    get empty() { return empty; },
    get spent() { return held; },
  };
}

// The most one call can cost. A token is at least one byte, so the byte count is an upper bound for the input.
const mostFor = (model, messages, outputTokens) => costOf(
  { inputTokens: Buffer.byteLength(JSON.stringify(messages)), cachedTokens: 0, outputTokens }, model.peakPrice ?? ratesFor(model, new Date()));

// What stands in for the second call when only the plan is asked for.
function standIn({ plan, pieces }) {
  if (plan.action !== "move") return plan.target === THEME ? "{}\n<style>b{color:red}</style>" : "{}\n<b>x</b>";
  const [{ name, box: [x, ...rest] }] = movableOn(pieces, plan.page);
  return JSON.stringify({ boxes: { [name]: [x > 40 ? x - 1 : x + 1, ...rest] } });
}

// The site's cook, with every call written down in `step`. With `planOnly` nothing is written: a stand-in answers at once, for free.
function watched({ cook, model, purse, deadline, step, planOnly }) {
  async function* call(name, order, messages, most, ask) {
    const bound = mostFor(model, messages, most), started = performance.now();
    purse.hold(bound);
    const entry = { step: name, think: Boolean(order.plan?.think), text: "" };
    step.calls.push(entry);
    let usage = null, free = false;
    try {
      const own = { ...order, signal: AbortSignal.any([order.signal, deadline]), onUsage: (u) => { usage = u; order.onUsage(u); } };
      for await (const chunk of ask(own)) {
        entry.text += chunk;
        yield chunk;
      }
    } catch (err) {
      entry.error = { kind: err.kind ?? err.name, message: err.message, detail: err.detail ?? err.cause?.code };
      free = err instanceof ModelError && Boolean(err.status); // Refused before any token was made.
      throw err;
    } finally {
      // An answer that was cut off never reports its tokens, so it is charged at its upper bound.
      const usd = usage?.usd ?? (free ? 0 : bound);
      Object.assign(entry, usage, { usd, estimated: !usage && !free, ms: Math.round(performance.now() - started) });
      purse.settle(bound, usd);
    }
  }
  return {
    async triage(order) {
      const ask = async function* (own) { yield await cook.triage(own); };
      let text = "";
      for await (const part of call("plan", order, triageMessages(order), model.planTokens ?? MAX_PLAN_TOKENS, ask)) text += part;
      step.plan = readTriage(text, order); // The kitchen reads it once more, and fails the same way.
      return text;
    },
    draw: (order) => call("draw", order, stickerMessages(order.prompt), MAX_STICKER_TOKENS + (model.planTokens ?? 0), cook.draw),
    async *write(order) {
      step.plan = order.plan;
      if (planOnly) return yield standIn(order);
      if (order.fix) step.faults.push(order.fix.error);
      yield* call(order.fix ? "mend" : "write", order, writeMessages(order), order.plan.think ? MAX_THINKING_OUTPUT_TOKENS : MAX_OUTPUT_TOKENS, cook.write);
    },
  };
}

// One sticker, looked through as the site does it. The model's whole answer is in the call's `text`.
async function runSticker({ testCase, model, cook, purse, deadline }) {
  const [{ prompt }] = testCase.steps, step = { prompt, plan: null, calls: [], faults: [], trials: [] }, started = performance.now();
  const signal = AbortSignal.timeout(DRAW_MS);
  let text = "", end = { stage: "live" };
  try {
    for await (const part of watched({ cook, model, purse, deadline, step }).draw({ prompt, signal, onUsage() {} })) text += part;
    readDrawing(text);
  } catch (err) {
    const why = err.why ?? (signal.aborted ? "timeout" : whyOf(err));
    end = { stage: "failed", why: why === "length" ? "too-big" : why, what: err.what };
  }
  return { steps: [{ ...step, ...end, ms: Math.round(performance.now() - started) }], changed: {} };
}

// One case from beginning to end, on a site of its own.
async function runCase({ suite, testCase, model, cook, dryRun, tryOut, purse, deadline }) {
  const world = worldOf(testCase), before = world.pieces, steps = [];
  // Every trial is written down with the step it belongs to, with the check, which the site forgets.
  const trying = async (draft) => {
    const started = performance.now(), trial = readTrial(await tryOut(draft)), { result, saw } = verdictOf(trial, draft.check);
    steps.at(-1).trials.push({ result, saw, trial, check: draft.check, ms: Math.round(performance.now() - started) });
    return trial;
  };
  const kitchen = createKitchen({ world, burners: 1, dryRun, tryOut: suite === "triage" ? undefined : trying });
  let last = null;
  for (const { prompt, again } of testCase.steps) {
    const step = { prompt: again ? "(think again)" : prompt, plan: null, calls: [], faults: [], trials: [] };
    steps.push(step);
    const mine = watched({ cook, model, purse, deadline, step, planOnly: suite === "triage" });
    const started = performance.now(), id = again ? kitchen.retry(ME, last, mine) : kitchen.submit(prompt, ME, mine);
    const job = () => (id === "gone" ? { stage: "gone" } : kitchen.jobs.find((j) => j.id === id));
    while (!OVER.has(job().stage)) await sleep(20);
    Object.assign(step, { stage: job().stage, why: job().why, tried: job().tried ?? null, ms: Math.round(performance.now() - started) });
    if (step.stage !== "live") break;
    last = id;
  }
  const after = world.pieces;
  const ids = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((id) => before[id] !== after[id]);
  const changed = Object.fromEntries(ids.map((id) => [id, after[id] ? { box: after[id].box, html: after[id].html, code: after[id].code, notes: after[id].notes } : null]));
  return { steps, changed };
}

export function pickModels({ keys, models }) {
  const menu = Object.entries(PROVIDERS).flatMap(([provider, p]) => p.models.map((model) => ({ provider, model })));
  if (!models) return Object.keys(PROVIDERS).filter((name) => keys[name]).map((name) => menu.find((m) => m.provider === name));
  return [...new Set(models.split(","))].map((id) => {
    const found = menu.find((m) => m.model.id === id);
    if (!found) throw new Error(`unknown model ${id}; the menu has ${menu.map((m) => m.model.id).join(", ")}`);
    if (!keys[found.provider]) throw new Error(`${id} was asked for, but stdin has no key for ${found.provider}`);
    return found;
  });
}

const lineFor = ({ case: id, model, run, stopped, steps }) => {
  const calls = steps.flatMap((s) => s.calls), last = steps.at(-1);
  const took = calls.map((c) => `${c.step}${c.think ? "+think" : ""} ${(c.ms / 1000).toFixed(1)}s ${c.outputTokens ?? "?"} out`).join(", ");
  return `${model} ${id} #${run}: ${stopped ? `stopped (${stopped})` : `${last.stage}${last.why ? ` ${last.why}` : ""}`}; ${took}; tried ${steps.flatMap((s) => s.trials).map((r) => r.result).join(", ") || "nothing"}; $${calls.reduce((n, c) => n + c.usd, 0).toFixed(4)}`;
};

// Every run asked for gets a record, also one that the cap or the clock kept from starting. Resolves to the dollars spent.
export async function runEval({ keys, suite, cases, models, effort, repeat = 1, concurrency = 6, capUsd = 1, seconds = 150, onRecord, log = () => {} }) {
  if (!Object.hasOwn(SUITES, suite)) throw new Error(`--suite must be one of ${Object.keys(SUITES).join(", ")}`);
  const picked = pickModels({ keys, models }).map(({ provider, model }) => ({ provider, model, cook: createKeyCook({ provider, model: model.id, apiKey: keys[provider], effort }) }));
  const chosen = cases ? cases.split(",").map((id) => caseOf(suite, id)) : SUITES[suite];
  const tasks = Array.from({ length: repeat }, (_, i) => chosen.flatMap((testCase) => picked.map((p) => ({ ...p, testCase, run: i + 1 })))).flat();
  const purse = createPurse(capUsd), clock = new AbortController();
  const alarm = setTimeout(() => clock.abort(new Error("the time is up")), seconds * 1000);
  // Only its dry runs are used, so nothing is ever live in it.
  const sandbox = createSandbox({ state: { read: () => [], write: () => [] }, onStop() {}, onLog() {} });
  const dryRun = (id, code) => sandbox.dryRun(code);
  const tryOut = createTrier();
  const halted = () => (purse.empty ? "cap" : clock.signal.aborted ? "time" : null);

  let next = 0;
  async function worker() {
    while (next < tasks.length) {
      const { provider, model, cook, testCase, run } = tasks[next++];
      const early = halted();
      const done = early ? { steps: [], changed: {} } : await (suite === "sticker" ? runSticker : runCase)({ suite, testCase, model, cook, dryRun, tryOut, purse, deadline: clock.signal });
      // Whoever came to an end by itself counts, even if the clock has run out meanwhile.
      const stopped = early ?? (done.steps.at(-1).stage === "failed" && done.steps.at(-1).why === "broken" ? halted() : null);
      const record = { suite, case: testCase.id, provider, model: model.id, effort: effort || "default", run, stopped, ...done };
      onRecord(record);
      if (!early) log(lineFor(record));
    }
  }
  try {
    await Promise.all(Array.from({ length: concurrency }, worker));
  } finally {
    clearTimeout(alarm);
    sandbox.close();
  }
  return purse.spent;
}

export function parseKeys(line) {
  let keys;
  try {
    keys = JSON.parse(line);
  } catch {
    throw new Error("stdin must be one line of JSON"); // The parser's own message quotes its input, keys included.
  }
  const found = Object.keys(PROVIDERS).filter((name) => typeof keys?.[name] === "string" && keys[name]);
  if (!found.length) throw new Error(`stdin has no key for ${Object.keys(PROVIDERS).join(" or ")}`);
  return Object.fromEntries(found.map((name) => [name, keys[name]]));
}

async function firstLine(input) {
  for await (const line of createInterface({ input })) return line;
  return "";
}

const text = (value) => ({ type: "string", default: value });
async function main() {
  const { values } = parseArgs({ options: { suite: text(), models: text(), cases: text(), effort: text(), repeat: text("1"), concurrency: text("6"), cap: text("1"), seconds: text("150") } });
  const { suite, models, cases, effort } = values;
  const [repeat, concurrency] = ["repeat", "concurrency"].map((name) => {
    const n = Number(values[name]);
    if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} must be a positive integer`);
    return n;
  });
  const capUsd = Number(values.cap), seconds = Number(values.seconds);
  if (!(capUsd > 0) || !(seconds > 0)) throw new Error("--cap and --seconds must be positive numbers");
  if (effort && !EFFORTS.includes(effort)) throw new Error(`--effort must be one of ${EFFORTS.join(", ")}`);
  const log = (line) => process.stderr.write(`${line}\n`);
  const keys = parseKeys(await firstLine(process.stdin));
  process.stdin.destroy();
  const spent = await runEval({ keys, suite, cases, models, effort, repeat, concurrency, capUsd, seconds, log, onRecord: (r) => process.stdout.write(`${JSON.stringify(r)}\n`) });
  log(`spent $${spent.toFixed(4)} of $${capUsd}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main().catch((err) => {
    process.stderr.write(`${err.message}\n`);
    process.exitCode = 1;
  });
}
