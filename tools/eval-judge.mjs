// Says what the results of tools/eval-run.mjs are worth. It runs the code models wrote, so run it in a container without network.
// Usage: cat results/*.jsonl | node tools/eval-judge.mjs
import { createInterface } from "node:readline";
import { availableParallelism } from "node:os";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { HOME, idOf } from "../public/place.js";
import { matches } from "./eval-cases.mjs";
import { isPlayed, isRelayed, judgeEdit } from "./eval-checks.mjs";
import { judgePage } from "./eval-page-cases.mjs";
import { caseOf, worldOf } from "./eval-suites.mjs";

const PLAY_MS = 20_000; // A game of the player's takes about a second.

// Nearest-rank percentile.
export function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.ceil((p / 100) * sorted.length) - 1] : null;
}

export function playApart(html, ms = PLAY_MS) {
  return new Promise((resolve) => {
    // Whatever the game prints stays in the thread.
    const worker = new Worker(new URL("./play-worker.mjs", import.meta.url), { workerData: html, stdout: true, stderr: true, resourceLimits: { maxOldGenerationSizeMb: 200 } });
    const end = (result) => { clearTimeout(alarm); worker.terminate(); resolve(result); };
    const alarm = setTimeout(() => end({ error: `it hangs: no end after ${ms / 1000} s` }), ms);
    worker.once("message", end);
    worker.once("error", (err) => end({ error: err.message }));
    worker.once("exit", () => end({ error: "it ended the thread" }));
  });
}

// At most `most` at a time, and each text only once.
function createPlayer(most) {
  const known = new Map(), waiting = [];
  let running = 0;
  const pump = () => {
    if (running >= most || !waiting.length) return;
    running++;
    const { html, resolve } = waiting.shift();
    playApart(html).then((seen) => { running--; resolve(seen); pump(); });
  };
  return (html) => {
    if (!known.has(html)) known.set(html, new Promise((resolve) => { waiting.push({ html, resolve }); pump(); }));
    return known.get(html);
  };
}

const HALTED = { "model-key": "the key was refused", "model-balance": "the account is empty", "model-rate": "too many requests" };

// { verdict, notes, ... }. "none" is a run that says nothing about the model: it was stopped, or the provider let nobody in.
export async function judge(record, player) {
  const testCase = caseOf(record.suite, record.case), { pieces } = worldOf(testCase), last = record.steps.at(-1);
  const halted = record.stopped ? `stopped: ${record.stopped}` : HALTED[last.why];
  if (halted) return { verdict: "none", notes: halted };
  const landed = last.stage === "live" || last.stage === "duel";
  const failure = `${last.stage}${last.why ? `, ${last.why}` : ""}: ${last.calls.at(-1)?.error?.message ?? last.faults.at(-1) ?? "the answer could not be used"}`;

  if (record.suite === "triage") {
    if (!last.plan) return { verdict: "failed", notes: failure, think: null, target: false };
    const { action, target } = testCase;
    const right = target === null ? null : matches({ expect: { action, target }, pieces }, last.plan);
    const wrong = [testCase.think === null || last.plan.think === testCase.think ? "" : last.plan.think ? "thinks, need not" : "should think, does not", right === false ? `wrong target ${last.plan.action} ${last.plan.target}` : ""].filter(Boolean);
    return { verdict: wrong.length ? "failed" : "passed", notes: wrong.join("; "), think: last.plan.think, target: right };
  }
  if (record.suite === "sticker") return landed ? { verdict: "passed", notes: "" } : { verdict: "failed", notes: `${last.why}${last.what ? `: ${last.what}` : ""}` };
  if (!landed) return { verdict: "failed", notes: failure };
  if (record.suite === "new") {
    const made = record.changed[idOf(last.plan.page, last.plan.target)];
    const expected = matches({ ...testCase, pieces }, last.plan, made);
    return { verdict: "passed", expected, notes: expected === false ? `works, but was not what was expected: ${last.plan.action} ${last.plan.page}/${last.plan.target}` : "" };
  }
  if (record.suite === "page") return judgePage(testCase, { pieces, changed: record.changed });
  const id = idOf(HOME, testCase.steps.at(-1).target), was = pieces[id], is = record.changed[id];
  const strays = Object.keys(record.changed).filter((other) => other !== id);
  const [before, after] = is && isPlayed(testCase.checks) ? await Promise.all([player(was.html), player(is.html)]) : [];
  const relay = is && isRelayed(testCase.checks) ? await player({ was: was.html, is: is.html }) : null;
  return judgeEdit({ checks: testCase.checks, was, is, before, after, relay, strays });
}

const sum = (list) => list.reduce((a, b) => a + b, 0);
const mean = (list) => (list.length ? sum(list) / list.length : 0);
const share = (some, all) => `${some.length}/${all.length}${all.length ? ` (${Math.round((100 * some.length) / all.length)}%)` : ""}`;
const count = (n) => Math.round(n).toLocaleString("en-US");
const callsOf = (r) => r.steps.flatMap((s) => s.calls);
const secondsOf = (r) => sum(r.steps.map((s) => s.ms)) / 1000;

function table(rows) {
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length)));
  return rows.map((r) => r.map((cell, i) => (i ? String(cell).padStart(widths[i]) : String(cell).padEnd(widths[i]))).join("  "));
}

function measures(records) {
  const secs = records.map(secondsOf), calls = records.flatMap(callsOf), total = (key) => sum(calls.map((c) => c[key] ?? 0)) / (records.length || 1);
  return [
    `time: median ${percentile(secs, 50)?.toFixed(1) ?? "-"} s, p90 ${percentile(secs, 90)?.toFixed(1) ?? "-"} s`,
    `each on average: $${total("usd").toFixed(5)}${calls.some((c) => c.estimated) ? " (cut-off answers at their upper bound)" : ""}, ${count(total("inputTokens"))} tokens in (${count(total("cachedTokens"))} from the cache), ${count(total("outputTokens"))} out`,
  ];
}

function triageLines(rows) {
  const should = rows.filter((r) => caseOf("triage", r.case).think), not = rows.filter((r) => caseOf("triage", r.case).think === false);
  const aimed = rows.filter((r) => r.target !== null);
  return [
    `should think, did not: ${share(should.filter((r) => r.think === false), should)}`,
    `should not, did:       ${share(not.filter((r) => r.think === true), not)}`,
    `right target:          ${share(aimed.filter((r) => r.target), aimed)}`,
    `no usable plan:        ${share(rows.filter((r) => r.think === null), rows)}`,
  ];
}

// What the trials were worth. The worst is a check that is content with something that does not work.
function trialLines(rows) {
  const lastOf = (r) => r.steps.at(-1).trials?.at(-1), tried = rows.filter(lastOf), told = rows.filter((r) => r.verdict !== "unknown");
  if (!tried.length) return [];
  const answers = (r) => r.steps.reduce((n, s) => n + Math.max(0, s.calls.filter((c) => c.step !== "plan").length - 1), 0);
  const good = (r) => r.verdict === "passed", content = told.filter((r) => lastOf(r)?.result === "passed"), against = told.filter((r) => lastOf(r)?.result === "failed");
  const all = rows.flatMap((r) => r.steps.flatMap((s) => s.trials ?? []));
  return [
    `passed with the first answer: ${share(told.filter((r) => good(r) && !answers(r)), told)}; passed after it was sent back: ${share(told.filter((r) => good(r) && answers(r)), told.filter(answers))} of those sent back`,
    `the trial said yes, the judge says no: ${share(content.filter((r) => !good(r)), content)}   <- checks that lie`,
    `the trial said no, the judge says yes: ${share(against.filter(good), against)}`,
    `trials: ${["passed", "failed", "unclear", "none"].map((k) => `${all.filter((x) => x.result === k).length} ${k}`).join(", ")}; without a check: ${all.filter((x) => !x.check).length}; check no good: ${all.filter((x) => x.trial?.check?.error).length}; ${mean(all.map((x) => x.ms / 1000)).toFixed(1)} s each`,
  ];
}

// How often stickers were refused for what, the most frequent first.
function stickerLines(rows) {
  const failed = Object.entries(Object.groupBy(rows.filter((r) => r.verdict === "failed"), (r) => r.notes)).toSorted(([, a], [, b]) => b.length - a.length);
  return failed.length ? ["refused for:", ...failed.map(([notes, list]) => `  ${list.length} x ${notes}`)] : ["nothing was refused"];
}

function madeLines(rows) {
  const steps = rows.flatMap((r) => r.steps), mended = rows.filter((r) => r.steps.some((s) => s.faults.length));
  const judged = rows.filter((r) => typeof r.expected === "boolean");
  return [
    `thought: ${share(steps.filter((s) => s.plan?.think), steps)} of the requests; sent back to be written again: ${share(mended, rows)}`,
    ...trialLines(rows),
    ...(judged.length ? [`what was expected (action, target, libraries, server code): ${share(judged.filter((r) => r.expected), judged)}`] : []),
  ];
}

function report(name, rows) {
  const counted = rows.filter((r) => r.verdict !== "none"), by = (list, verdict) => list.filter((r) => r.verdict === verdict);
  const cases = Object.entries(Object.groupBy(rows, (r) => r.case)).map(([id, list]) => {
    const all = list.filter((r) => r.verdict !== "none");
    return [id, `${by(all, "passed").length}/${all.length}`, by(all, "unknown").length, list.length - all.length, percentile(all.map(secondsOf), 50)?.toFixed(1) ?? "-", mean(all.map((r) => sum(callsOf(r).map((c) => c.usd)))).toFixed(5)];
  });
  return [
    `== ${name} ==`, ...table([["case", "passed", "unknown", "not run", "median s", "mean $"], ...cases]), "",
    `passed: ${share(by(counted, "passed"), counted)}${by(counted, "unknown").length ? `, ${by(counted, "unknown").length} more cannot be told` : ""}${counted.length < rows.length ? `; ${rows.length - counted.length} did not run to the end and are not counted` : ""}`,
    ...(rows[0].suite === "triage" ? triageLines(counted) : rows[0].suite === "sticker" ? stickerLines(counted) : madeLines(counted)), ...measures(counted), "",
    ...rows.filter((r) => r.notes).map((r) => `${r.verdict === "none" ? "not run" : r.verdict.padEnd(7)} ${r.case} #${r.run}: ${r.notes}`), "",
  ];
}

export async function judgeAll(records) {
  const player = createPlayer(Math.min(4, availableParallelism()));
  const rows = await Promise.all(records.map(async (r) => ({ ...r, ...await judge(r, player) })));
  return Object.entries(Object.groupBy(rows, (r) => `${r.suite}, ${r.model}, effort ${r.effort}`)).flatMap(([name, list]) => report(name, list)).join("\n");
}

async function main() {
  const records = [];
  for await (const line of createInterface({ input: process.stdin })) {
    if (!line.trim()) continue;
    try {
      records.push(JSON.parse(line));
    } catch {
      throw new Error(`line ${records.length + 1} is not JSON; was the run cut off?`);
    }
  }
  if (!records.length) throw new Error("there are no results on stdin");
  process.stdout.write(`${await judgeAll(records)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main().catch((err) => {
    process.stderr.write(`${err.message}\n`);
    process.exitCode = 1;
  });
}
