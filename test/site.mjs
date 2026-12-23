// Runs the real server with a fake provider behind it, and watches it the way a browser does.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { createIncoming } from "../public/incoming.js";
import { applyFrame } from "../public/shared-hub.js";

export const until = async (ok, what) => { for (let i = 0; i < 2500 && !ok(); i++) await sleep(10); assert.ok(ok(), `timed out: ${what}`); };

// Every start gets a free port from the system, so any number of these can run side by side. `base` is where the last one is.
export function createSite() {
  let base = null;

  async function start(t, dir, env = {}) {
    const child = spawn(process.execPath, ["--import", "./test/route-models.mjs", "server/index.mjs"], { env: { ...process.env, PORT: 0, EVENT_LOG: join(dir, "events.jsonl"), ...env } });
    const run = { out: "", stop: () => { child.kill("SIGTERM"); return gone; } };
    child.stdout.on("data", (d) => { run.out += d; });
    child.stderr.on("data", (d) => { run.out += d; });
    const gone = new Promise((r) => child.once("close", r));
    t.after(() => { if (!t.passed) t.diagnostic(run.out); return run.stop(); });
    await until(() => (base = run.out.match(/^http:\/\/localhost:[1-9]\d*(?= )/m)?.[0]) || child.exitCode !== null, "start");
    assert.ok(base, `the server died: ${run.out}`);
    return run;
  }

  const post = (me, path, body, headers = {}) => fetch(`${base}${path}?me=${me}`, { method: "POST", headers: { origin: base, ...headers }, body: JSON.stringify(body) });

  function watch(t, me, page = "home") {
    const stop = new AbortController();
    const seen = { raw: "", failed: new Map(), stages: new Map(), pieces: [], jobs: [], previews: [], taken: [], mine: [], rooms: new Map(), close: () => stop.abort() };
    t.after(seen.close);
    (async () => {
      const res = await fetch(`${base}/events?me=${me}&page=${page}`, { signal: stop.signal });
      const read = createIncoming();
      let text = "";
      for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
        seen.raw += chunk;
        const blocks = (text + chunk).split("\n\n");
        text = blocks.pop();
        for (const block of blocks) {
          if (block.startsWith("event: version")) continue;
          const data = JSON.parse(block.slice(block.indexOf("data: ") + 6));
          if (block.startsWith("event: shared")) { seen.rooms = applyFrame(seen.rooms, data).rooms; continue; }
          if (block.startsWith("event: mine")) {
            seen.taken.push(...data.taken ?? []);
            seen.mine.push(...data.jobs.map((j) => j.prompt));
            continue;
          }
          const state = read(data);
          seen.pieces = state.pieces;
          seen.jobs = state.jobs;
          seen.people = state.people;
          seen.previews.push(...state.previews.map((p) => p.html));
          for (const j of state.jobs) {
            seen.stages.set(j.prompt, [...(seen.stages.get(j.prompt) ?? []), j.redo ? "redo" : j.stage]);
            if (j.why) seen.failed.set(j.prompt, j.why);
          }
        }
      }
    })().catch((e) => { if (e.name !== "AbortError") throw e; });
    return seen;
  }

  return { start, post, watch, get base() { return base; } };
}
