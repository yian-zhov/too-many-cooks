// What bringing changes together does to the updates of everyone: 2,000 viewers, a tick each 100 ms, and ten changes at once every two seconds.
// node tools/merge-probe.mjs [viewers] [seconds]; prints one line for each kind of text.
import { setTimeout as sleep } from "node:timers/promises";
import { createHistory } from "../server/history.mjs";
import { createLanding } from "../server/landing.mjs";
import { createLive } from "../server/live.mjs";
import { createReactions } from "../server/reactions.mjs";
import { createShared } from "../server/shared.mjs";
import { createWorld } from "../server/world.mjs";

const [viewers, seconds] = [Number(process.argv[2] ?? 2000), Number(process.argv[3] ?? 20)];
const LINES = 370, line = (i, by = "") => `<i class="row-${i}">text of line ${i} ${by}</i>`;
const usual = (by, at) => Array.from({ length: LINES }, (_, i) => line(i, i === at ? by : "")).join("\n");
// Nothing in common, many repeated words: the search uses up its cap.
const hostile = (seed) => { let x = seed; return Array.from({ length: 9000 }, () => { x = (x * 1103515245 + 12345) % 2147483648; return "abcdefgh"[x >> 16 & 7]; }).join(" "); };
const KINDS = { none: null, usual: (k) => usual(`by ${k}`, k * 30), hostile: (k) => hostile(k + 7) };
const at = (list, share) => Math.round(list.toSorted((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * share))]);

for (const [kind, textOf] of Object.entries(KINDS)) {
  const history = createHistory(), world = createWorld({ onEvent: history.add }), took = [], gaps = [];
  const live = createLive({ world, kitchen: { jobs: [], tick() {} }, data: createShared(), history, visit: () => () => {}, reactions: createReactions({ knows: () => true }) });
  for (let i = 0; i < viewers; i++) live.join({ write: () => true, on() {}, once() {} }, `v${i}`, "home");
  const landing = createLanding({ world, fault: async () => null });
  let last = performance.now(), n = 0;
  const timer = setInterval(() => { const now = performance.now(); gaps.push(now - last); last = now; live.tick(); }, 100);
  const put = (html, more) => world.land({ action: "put", page: "home", target: "it", box: [0, 0, 9, 9], html, code: "", notes: {}, author: `a${n}`, prompt: "p", jobId: `j${++n}`, ...more });
  put(kind === "hostile" ? hostile(1) : usual("", -1));
  for (let s = 0; s < seconds; s += 2) {
    const base = world.pieces["home/it"];
    if (textOf) await Promise.all(Array.from({ length: 10 }, async (_, k) => {
      const began = performance.now(), patch = { page: "home", target: "it", box: [0, 0, 9, 9], html: textOf(k + s), code: "", notes: {} };
      await landing.land({ patch, base, signal: new AbortController().signal, onMix() {} }, { last: true, put: ({ patch: { html }, ...landed }) => put(html, landed) });
      took.push(performance.now() - began);
    }));
    await sleep(2000);
  }
  clearInterval(timer);
  console.log(JSON.stringify({ kind, viewers, gapMedian: at(gaps, 0.5), gap99: at(gaps, 0.99), gapMost: at(gaps, 1), ...(textOf && { landMedian: at(took, 0.5), landMost: at(took, 1) }), chars: world.pieces["home/it"].html.length }));
}
