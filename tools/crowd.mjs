// Pretends to be a crowd: node tools/crowd.mjs [viewers] [prompts] [players]
// Start the server with DEMO=1: the crowd has no keys, so any other server refuses its prompts.
// ASKS="one,two" replaces the crowd's prompts, HOLD_MS is how long it watches. The demo cook gives the same dish for the same words, and a
// dish that is there already is no change and fails. So after the first few every prompt has a number and asks for something new.
// Players hammer the shared data of the score game as fast as a browser would pass it on.
import { Agent, request } from "node:http";
import { createGunzip } from "node:zlib";

const [viewers = 100, prompts = 100, players = 0] = process.argv.slice(2).map(Number);
const base = process.env.SHELL_ORIGIN ?? "http://localhost:4747";
const HOLD_MS = Number(process.env.HOLD_MS ?? 15000);
const ASKS = process.env.ASKS?.split(","), RUN = Date.now() % 1e6;
const FIRST = ["背景改成红色", "背景改成蓝色", "标题写「乱炖」", "标题改成粉色", "下雨", "来一只猫", "加个时钟", "一堆球"], NOTES = ["妈妈我上网站了", "这里禁止停车", "求一份工作"];
const askOf = (i) => ASKS?.[i % ASKS.length] ?? FIRST[i] ?? (i % 3 ? `标题写「第 ${RUN}-${i} 锅」` : `${NOTES[(i / 3) % NOTES.length]} ${RUN}-${i}`);
const SAMPLE = 20, JOIN_AT_ONCE = 100;
const agent = new Agent({ keepAlive: true, maxSockets: 500 });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (list, part) => Math.round(list.toSorted((a, b) => a - b)[Math.floor((list.length - 1) * part)] ?? 0);

let bytes = 0, frames = 0, sharedFrames = 0, sharedBytes = 0, gaps = [], lags = [];
const streams = [];

// Only a sample is read, or this program would be what is being measured. Of the others the bytes are counted.
function watch(i) {
  return new Promise((ready, fail) => {
    request(`${base}/events?me=crowd-${i}`, { headers: { "accept-encoding": "gzip" } }, (res) => {
      streams.push(res);
      res.on("data", (chunk) => { bytes += chunk.length; });
      ready();
      if (i >= SAMPLE) return;
      let last = null, tail = "";
      const text = res.headers["content-encoding"] === "gzip" ? res.pipe(createGunzip()) : res;
      text.on("error", () => {}); // The stream has no end, so gzip complains when the connection closes.
      text.on("data", (chunk) => {
        const blocks = (tail + chunk.toString("latin1")).split("\n\n");
        tail = blocks.pop();
        for (const block of blocks) {
          if (block.startsWith("event: shared")) { sharedFrames++; sharedBytes += block.length; }
          if (!block.startsWith("data:")) continue; // From here on, only what everyone sees of prompts and votes.
          const now = performance.now();
          if (last !== null) gaps.push(now - last);
          last = now;
          frames++;
          for (const row of JSON.parse(block.slice(5)).news ?? []) lags.push(Date.now() - row.at);
        }
      });
    }).on("error", fail).end();
  });
}

function post(path, who, body) {
  const text = JSON.stringify(body);
  return new Promise((done, fail) => {
    request(`${base}${path}?me=crowd-${who}`, { method: "POST", agent, headers: { origin: base, "content-length": Buffer.byteLength(text) } }, (res) => {
      let answer = "";
      res.setEncoding("utf8").on("data", (part) => { answer += part; }).on("end", () => done({ status: res.statusCode, answer: JSON.parse(answer) }));
    }).on("error", fail).end(text);
  });
}

const answers = {};
let playing = true;
async function play(i) {
  for (let n = 0; playing; n++) {
    const ops = [["home/score", "add", `p${i % 150}`, "1"], ["home/score", "send", "", JSON.stringify({ x: n % 100, y: i, who: `p${i}` })], ...Array.from({ length: 6 }, (_, k) => ["home/score", "set", `k${k}`, JSON.stringify(`${n} ${"x".repeat(500)}`)])];
    const [{ answer }] = await Promise.all([post("/shared", i, { ops }), pause(100)]);
    for (const a of answer.answers) answers[a] = (answers[a] ?? 0) + 1;
  }
}

for (let i = 0; i < viewers; i += JOIN_AT_ONCE) await Promise.all(Array.from({ length: Math.min(JOIN_AT_ONCE, viewers - i) }, (_, k) => watch(i + k)));
await pause(1000);
if (players) { await post("/prompt", 0, { prompt: "score" }); await pause(8000); }
const playersDone = Array.from({ length: players }, (_, i) => play(i));

[bytes, frames, sharedFrames, sharedBytes, gaps, lags] = [0, 0, 0, 0, [], []];
const cpu = process.cpuUsage(), started = performance.now();
const codes = await Promise.all(Array.from({ length: prompts }, async (_, i) => {
  const { status } = await post("/prompt", i % viewers, { prompt: askOf(i) });
  return [status, performance.now() - started];
}));
const by = Object.groupBy(codes, ([c]) => c);
console.log("answers", Object.fromEntries(Object.entries(by).map(([c, l]) => [c, l.length])), "slowest ms", Math.round(Math.max(...codes.map(([, t]) => t))));
await pause(HOLD_MS);
const s = (performance.now() - started) / 1000, { user, system } = process.cpuUsage(cpu), sampled = Math.min(SAMPLE, viewers);
const about = (list) => [0.5, 0.99, 1].map((part) => near(list, part)).join(" / ");
const each = (n, among) => (n / s / among).toFixed(1);
console.log("viewers", viewers, "KB/s each", each(bytes / 1024, viewers), "updates/s each", each(frames, sampled), "median / p99 / longest ms: between updates", about(gaps), "from a change to a viewer", about(lags), "this tool's CPU %", Math.round((user + system) / 1e4 / s));
if (players) console.log("players", players, "shared KB/s each", each(sharedBytes / 1024, sampled), "frames/s each", each(sharedFrames, sampled), "answers", answers);
playing = false;
await Promise.all(playersDone);
for (const res of streams) res.destroy();
agent.destroy();
