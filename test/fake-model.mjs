// A local stand-in for an OpenAI-compatible server. "answer" gets each request body and writes the response.
import { createServer } from "node:http";
import { STICKER_RULES } from "../server/sticker-rules.mjs";
import { TRIAGE_RULES } from "../server/triage.mjs";

export async function fakeModel(t, answer) {
  const requests = [];
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req.setEncoding("utf8")) text += chunk;
    const request = { method: req.method, url: req.url, authorization: req.headers.authorization, body: text ? JSON.parse(text) : null };
    requests.push(request);
    await answer(res, request);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { baseUrl: `http://127.0.0.1:${server.address().port}`, requests };
}

// Sends every fetch to the fake server and returns the addresses the code meant to reach.
const realFetch = globalThis.fetch;
export function routeTo(t, baseUrl) {
  const meant = [];
  globalThis.fetch = (url, options) => {
    meant.push(String(url));
    return realFetch(`${baseUrl}${new URL(url).pathname}`, options);
  };
  t.after(() => { globalThis.fetch = realFetch; });
  return meant;
}

export const sse = (value) => `data: ${typeof value === "string" ? value : JSON.stringify(value)}\n\n`;
export const delta = (content, finish_reason = null) => sse({ choices: [{ delta: { content }, finish_reason }], usage: null });
// Which of the kitchen's calls this is, and the player's own words in it.
export const stepOf = ({ messages }) => (messages[0].content === STICKER_RULES ? "draw" : messages[0].content === TRIAGE_RULES ? "plan" : messages.length > 2 ? "mend" : "write");
export const promptOf = ({ messages }) => messages[1].content.split("Request: ").at(-1);
// The first call's answer: a simple new piece unless told otherwise.
export const planText = (fields) => JSON.stringify({ request: "A request.", action: "put", kind: "new", target: "thing", box: [0, 0, 20, 20], hard: false, complaint: false, need: [], ...fields });
export const plan = (fields) => delta(planText(fields));
export const ending = (usage, finish_reason = "stop") => sse({ choices: [{ delta: { content: "" }, finish_reason }], usage }) + sse("[DONE]");
