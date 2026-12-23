// One of a simulated crowd who sends prompts. Our server asks no model: the browser of whoever sent a prompt does. So these players answer the
// questions about their own prompts, with the real code of the page. None of them has a key.
import { createAsking } from "../public/asking.js";
import { playCanned } from "../public/canned.js";
import { askProvider } from "../public/provider-ask.js";

const CHOICE = { provider: "deepseek", model: "deepseek-flash" };
const OVER = new Set(["live", "lost", "gone", "failed"]);
// Where a stand-in for the provider listens, for a server that is not the demo. It is asked directly, without a tunnel.
const { FAKE_MODEL } = process.env;
const fromStandIn = ({ path, method, headers, body, signal }) => fetch(`${FAKE_MODEL}${path}`, { method, headers, body, signal });

function ask(provider, body, { canned, ...how }) {
  if (canned) return playCanned(canned, how);
  if (FAKE_MODEL) return askProvider(fromStandIn, { provider, body, apiKey: "nobody-here-has-a-key", ...how });
  console.error("The server is not in demo mode, and FAKE_MODEL does not say where a stand-in for the provider is.");
  return process.exit(1);
}

// `tab` is the one of this player's /events, and `post(path, body)` resolves to { status, json }.
export function createPlayer({ tab, post }) {
  const kept = new Map(), stages = new Map(), played = new Set(); // job id -> the last stage that was told; and the drafts that were answered
  const asking = createAsking({ ask, post, tab, storage: { getItem: (name) => kept.get(name) ?? null, setItem: (name, text) => kept.set(name, text) },
    document: { hidden: false, addEventListener() {} }, onBusy() {}, onLost() {} });

  return {
    // How far each prompt that was accepted has come.
    get stages() { return [...stages.values()]; },
    // The data of an event "mine".
    onMine(news) {
      asking.update(news);
      for (const { id, stage, draft } of news.jobs) {
        if (stages.has(id) && !OVER.has(stages.get(id))) stages.set(id, stage);
        if (stage !== "trying" || played.has(draft)) continue;
        played.add(draft);
        post("/tried", { id, result: { check: null, worse: [] } }); // There is no screen here to try a change on.
      }
    },
    // Resolves to the status of the answer.
    async prompt(prompt) {
      const res = await post("/prompt", { prompt, ...CHOICE });
      if (res.status !== 202) return res.status;
      const { id } = await res.json();
      stages.set(id, "queued");
      asking.add({ id, prompt, page: "home", ...CHOICE });
      return res.status;
    },
  };
}

// How many prompts of all these players are at which stage.
export function stagesOf(players) {
  const by = Object.groupBy(players.flatMap(({ stages }) => stages), (stage) => stage);
  return Object.fromEntries(Object.entries(by).map(([stage, all]) => [stage, all.length]));
}

// The data of an event "mine", or null for another event. Streams are read as latin1, so that no character is cut in two.
export const mineOf = (block) => (block.startsWith("event: mine") ? JSON.parse(Buffer.from(block.slice(block.indexOf("data: ") + 6), "latin1").toString()) : null);
