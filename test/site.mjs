// Runs the real server with a fake provider behind it, and watches it the way a browser does.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { createAsking } from "../public/asking.js";
import { playCanned } from "../public/canned.js";
import { createIncoming } from "../public/incoming.js";
import { askProvider } from "../public/provider-ask.js";
import { applyFrame } from "../public/shared-hub.js";
import { orderSticker } from "../public/sticker-order.js";
import { translated } from "../public/translate.js";

export const until = async (ok, what) => { for (let i = 0; i < 2500 && !ok(); i++) await sleep(10); assert.ok(ok(), `timed out: ${what}`); };

// Every start gets a free port from the system, so any number of these can run side by side. `base` is where the last one is.
export function createSite() {
  let base = null, provider = null, tabs = 0; // `provider` is where the fake one of the last start is.

  async function start(t, dir, env = {}) {
    provider = env.FAKE_MODEL;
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

  // `tab` is what the page calls itself, `onMine` gets each news of the viewer's own prompts.
  function watch(t, me, page = "home", { tab = "", onMine = () => {} } = {}) {
    const stop = new AbortController();
    const seen = { raw: "", failed: new Map(), stages: new Map(), pieces: [], jobs: [], previews: [], taken: [], mine: [], rooms: new Map(), close: () => stop.abort() };
    t.after(seen.close);
    (async () => {
      const res = await fetch(`${base}/events?me=${me}&page=${page}&tab=${tab}`, { signal: stop.signal });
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
            onMine(data);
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

  // Like watch(), and it answers the questions about its own prompts, with the real code of the page. Only the tunnel is left out: what goes to
  // the provider goes there directly. `ask({ prompt | again, ... }, headers)` sends a prompt and resolves to { status, said }.
  // `sticker(prompt)` and `translate(rev, lang)` resolve to how that ended. The demo needs no `key`.
  // `tried` is what it says of each change it shall play; without it nobody plays them. `replies` are the texts of all our server answered,
  // and `posts` what it was sent, as { path, body }.
  function browse(t, me, { key, page = "home", provider: id = "deepseek", model = "deepseek-flash", headers = {}, tried = null } = {}) {
    const tab = `tab-${++tabs}`, kept = new Map(), replies = [], posts = [], played = new Set(), at = provider;
    async function send(path, body, more = headers) {
      posts.push({ path, body });
      const res = await post(me, path, body, more), text = await res.text();
      replies.push(text);
      return new Response(text, { status: res.status });
    }
    const fromProvider = ({ path, method, headers: own, body, signal }) => fetch(`${at}${path}`, { method, headers: own, body, signal });
    const askModel = (name, body, { canned, ...how }) => (canned ? playCanned(canned, how) : askProvider(fromProvider, { provider: name, body, apiKey: key, ...how }));
    const asking = createAsking({
      ask: askModel,
      post: send, tab, storage: { getItem: (name) => kept.get(name) ?? null, setItem: (name, text) => kept.set(name, text) },
      document: { hidden: false, addEventListener() {} }, onBusy() {}, onLost() {},
    });
    let isOpen = true;
    function onMine(news) {
      if (!isOpen) return;
      asking.update(news);
      for (const { id: job, stage, draft } of tried ? news.jobs : []) if (stage === "trying" && !played.has(draft)) { played.add(draft); send("/tried", { id: job, result: tried }); }
    }
    const seen = watch(t, me, page, { tab, onMine }), stop = seen.close;
    const close = () => { isOpen = false; stop(); asking.update({ jobs: [] }); };
    t.after(close);
    async function ask(body, more = headers) {
      const order = { provider: id, model, ...body }, res = await send("/prompt", order, more), said = await res.json();
      if (res.status === 202) asking.add({ id: said.id, prompt: body.prompt, page, provider: order.provider, model: order.model });
      return { status: res.status, said };
    }
    const sticker = (prompt, onNews = () => {}) => orderSticker({ post: send, ask: askModel, onNews }, { provider: id, model }, prompt);
    const translate = (rev, lang = "de") => translated({ post: send, ask: askModel }, { rev, lang }, { provider: id, model });
    return Object.assign(seen, { ask, sticker, translate, replies, posts, close });
  }

  return { start, post, watch, browse, get base() { return base; }, set base(url) { base = url; } };
}
