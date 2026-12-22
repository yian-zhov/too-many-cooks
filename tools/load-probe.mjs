// Prints the server's own load every 5 seconds: node --import ./tools/load-probe.mjs server/index.mjs
import { monitorEventLoopDelay } from "node:perf_hooks";

const RESOLUTION_MS = 10, EVERY_MS = 5000;
const delay = monitorEventLoopDelay({ resolution: RESOLUTION_MS });
delay.enable();
let cpu = process.cpuUsage(), at = performance.now();
setInterval(() => {
  const { user, system } = process.cpuUsage(cpu), ms = performance.now() - at;
  const late = (n) => Math.max(0, Math.round(n / 1e6 - RESOLUTION_MS));
  console.log(`load: cpu ${Math.round((user + system) / 10 / ms)}%, memory ${Math.round(process.memoryUsage.rss() / 1e6)} MB, event loop late by ${late(delay.percentile(50))} / ${late(delay.percentile(99))} / ${late(delay.max)} ms (median, p99, longest)`);
  cpu = process.cpuUsage(); at = performance.now();
  delay.reset();
}, EVERY_MS).unref();
