// Stands in for the provider's model: it knows the prompts of the film and gives the answers that are written in pieces.mjs.
import { createServer } from "node:http";
import { delta, ending, plan, promptOf, stepOf } from "../../test/fake-model.mjs";

const PLAN_MS = 350, WRITE_MS = 1_100, PARTS = 12;
const nap = (ms) => new Promise((r) => setTimeout(r, ms));

// Resolves to { url, seen }, where `seen.requests` counts the calls. A page of any origin may ask it.
export async function startModel(script) {
  const seen = { requests: 0, unknown: [] };
  const server = createServer(async (req, res) => {
    res.setHeader("access-control-allow-origin", "*");
    let text = "";
    for await (const chunk of req.setEncoding("utf8")) text += chunk;
    const body = JSON.parse(text), asked = promptOf(body), one = script.find(({ prompt }) => asked.includes(prompt));
    seen.requests++;
    if (!one) { seen.unknown.push(asked.slice(0, 200)); return res.writeHead(500).end(); }
    const { target, box = [0, 0, 100, 100], kind = "look", code } = one, usage = { prompt_tokens: 1, total_tokens: 2 };
    if (stepOf(body) === "plan") {
      await nap(PLAN_MS);
      return res.end(plan({ target, box, kind, request: one.prompt }) + ending(usage));
    }
    const answer = `{}\n${code}`, size = Math.ceil(answer.length / PARTS);
    for (let i = 0; i < PARTS; i++) {
      res.write(delta(answer.slice(i * size, (i + 1) * size)));
      await nap(WRITE_MS / PARTS);
    }
    res.end(ending(usage));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${server.address().port}`, seen };
}
