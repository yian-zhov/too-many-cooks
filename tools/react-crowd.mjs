// A crowd on one page, all throwing reactions: node tools/react-crowd.mjs [viewers] [throwers] [seconds]
// The server must run with DEMO=1. Each thrower holds a finger down: 8 reactions a second, sent as often as the server
// allows. PROMPTS is how many prompts a second go out meanwhile (default 2), so that there is progress to be late.
import { Agent, request } from "node:http";
import { createPlayer, mineOf, stagesOf } from "./player.mjs";

const [viewers = 2000, throwers = viewers, seconds = 20] = process.argv.slice(2).map(Number);
const base = process.env.SHELL_ORIGIN ?? "http://localhost:4747", PROMPTS = Number(process.env.PROMPTS ?? 2);
const SAMPLE = 20, EACH_SECOND = 8, KINDS = ["joy", "heart", "fire", "party", "clap", "rocket", "mind", "eyes", "skull", "clown", "poop", "tomato"];
// STICKERS=1 throws everything that is in the pack as well.
if (process.env.STICKERS) KINDS.push(...(await (await fetch(`${base}/stickers`)).json()).stickers.map(({ id }) => id));
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const agent = new Agent({ keepAlive: true, maxSockets: 1000 });
const near = (list, part) => Math.round(list.toSorted((a, b) => a - b)[Math.floor((list.length - 1) * part)] ?? 0);

let measuring = false, bytes = 0, reactBytes = 0, reactFrames = 0, reactions = 0;
const gaps = { progress: [], reactions: [] }, streams = [];
// Those who are read are also those who send prompts, and answer the questions about them.
const cooks = Array.from({ length: Math.min(SAMPLE, viewers) }, (_, i) => createPlayer({ tab: `tab-${i}`, post: (path, body) => post(path, i, body) }));

// Only a sample is read, or this program would be what is being measured. The others count bytes.
function watch(i) {
  return new Promise((ready, fail) => {
    const req = request(`${base}/events?me=crowd-${i}&tab=tab-${i}`, (res) => {
      streams.push(res);
      const last = {};
      let tail = "";
      res.on("data", (chunk) => {
        if (measuring) bytes += chunk.length;
        if (i >= SAMPLE) return;
        const blocks = (tail + chunk.toString("latin1")).split("\n\n");
        tail = blocks.pop();
        for (const block of blocks) {
          const mine = mineOf(block);
          if (mine) cooks[i].onMine(mine);
          const kind = block.startsWith("event: react") ? "reactions" : block.startsWith("data:") ? "progress" : null;
          if (!kind) continue;
          const now = performance.now();
          if (measuring) {
            if (last[kind]) gaps[kind].push(now - last[kind]);
            if (kind === "reactions") { reactBytes += block.length + 2; reactFrames++; for (const [, n] of JSON.parse(block.slice(block.indexOf("["))) ) reactions += n; }
          }
          last[kind] = now;
        }
      });
      ready();
    });
    req.on("error", fail).end();
  });
}

const slowest = [], codes = {};
function post(path, who, body) {
  const text = JSON.stringify(body), began = performance.now();
  return new Promise((done, fail) => {
    const req = request(`${base}${path}?me=crowd-${who}`, { method: "POST", agent, headers: { origin: base, "content-length": Buffer.byteLength(text) } }, (res) => {
      let answer = "";
      res.on("data", (d) => { answer += d; }).on("end", () => {
        if (measuring && path === "/react") { codes[res.statusCode] = (codes[res.statusCode] ?? 0) + 1; slowest.push(performance.now() - began); }
        done({ status: res.statusCode, json: async () => JSON.parse(answer) });
      });
    });
    req.on("error", fail).end(text);
  });
}

let going = true;
async function hold(i) {
  let wait = 200;
  await pause(Math.random() * 1000);
  while (going) {
    const began = performance.now(), many = Math.max(1, Math.round((EACH_SECOND * wait) / 1000));
    const hits = Array.from({ length: many }, () => [KINDS[Math.floor(Math.random() * KINDS.length)], Math.round(Math.random() * 1000) / 10, Math.round(Math.random() * 1000) / 10]);
    ({ wait } = await (await post("/react", i, { page: "home", hits })).json());
    await pause(wait - (performance.now() - began));
  }
}
async function ask() {
  for (let n = 0; going && PROMPTS; n++) { await cooks[n % cooks.length].prompt(["来一只猫", "加个时钟", "下雨", "一堆球"][n % 4]); await pause(1000 / PROMPTS); }
}

for (let i = 0; i < viewers; i += 100) await Promise.all(Array.from({ length: Math.min(100, viewers - i) }, (_, k) => watch(i + k)));
const all = [ask(), ...Array.from({ length: throwers }, (_, i) => hold(i))];
await pause(4000);
measuring = true;
const cpu = process.cpuUsage(), began = performance.now();
await pause(seconds * 1000);
measuring = false;
const s = (performance.now() - began) / 1000, { user, system } = process.cpuUsage(cpu), sampled = Math.min(SAMPLE, viewers);
const about = (list) => ({ median: near(list, 0.5), p99: near(list, 0.99), longest: near(list, 1) });
console.log(JSON.stringify({
  viewers, throwers, kinds: KINDS.length, seconds: Math.round(s), codes, requestsPerSecond: Math.round(slowest.length / s), answerMs: about(slowest),
  progressGapMs: about(gaps.progress), reactionsGapMs: about(gaps.reactions),
  eachViewer: { allKBs: +(bytes / 1000 / s / viewers).toFixed(2), reactionsKBs: +(reactBytes / 1000 / s / sampled).toFixed(2), reactionFramesPerSecond: +(reactFrames / s / sampled).toFixed(1), reactionsSeenPerSecond: Math.round(reactions / s / sampled) },
  thisToolCpuPercent: Math.round((user + system) / 1e4 / s),
  prompts: stagesOf(cooks),
}, null, 1));
going = false;
await Promise.all(all);
for (const res of streams) res.destroy();
agent.destroy();
process.exit(); // What is not done yet would be asked for again and again.
