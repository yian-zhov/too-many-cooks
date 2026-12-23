// A tab that answers the server's questions, with a stand-in for the model and for the server.
import test from "node:test";
import assert from "node:assert/strict";
import { createAsking } from "../public/asking.js";
import { LineError } from "../public/provider-ask.js";
import { ModelError } from "../public/provider-stream.js";

const say = (body, status = 200) => new Response(JSON.stringify(body), { status });
const JOB = { id: "j1", prompt: "a cat", page: "home", provider: "deepseek", model: "m" };
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise(setImmediate); };

function open(t, { answer = () => undefined, hidden = false, kept = {} } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1 });
  const posts = [], busy = [], lost = [], asked = [], document = Object.assign(new EventTarget(), { hidden });
  const storage = { getItem: (key) => kept[key] ?? null, setItem: (key, value) => { kept[key] = value; } };
  const asking = createAsking({ tab: "t1", storage, document, onBusy: (is) => busy.push(is), onLost: (prompts) => lost.push(...prompts),
    ask: (provider, body, { ticket, signal, onText }) => new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
      asked.push({ provider, body, ticket, signal, onText, end: (finish = "stop") => resolve({ usage: null, finish }), fail: reject });
    }),
    async post(path, body) {
      posts.push([path, body]);
      return answer(path, body, posts.length) ?? (path === "/take" ? say({ ticket: `ticket-${body.n}`, provider: "deepseek", body: { model: "m" } }) : say({ at: body.at + body.text.length }));
    } });
  const pass = async (ms) => { await settle(); t.mock.timers.tick(ms); await settle(); };
  const news = (n, more = {}) => { asking.update({ boot: "b1", jobs: [{ id: "j1", stage: "writing", ask: n && { n, step: "write" }, ...more }] }); return settle(); };
  return { asking, posts, busy, lost, asked, document, pass, news, kept, answers: () => posts.filter(([path]) => path === "/answer").map(([, body]) => body) };
}

test("it takes a question, brings the answer in batches, and says how it ended", async (t) => {
  const { asking, posts, asked, news, pass, answers, busy } = open(t);
  await news(1);
  assert.equal(posts.length, 0, "a prompt this browser did not send is none of its business");
  asking.add(JOB);
  await settle();
  assert.deepEqual(posts[0], ["/take", { id: "j1", n: 1, tab: "t1" }]);
  asked[0].onText("ab"); asked[0].onText("cd");
  await pass(499);
  assert.equal(answers().length, 0);
  await pass(1);
  asked[0].onText("e"); asked[0].end();
  await settle();
  assert.deepEqual(answers(), [{ ticket: "ticket-1", at: 0, text: "abcd" }, { ticket: "ticket-1", at: 4, text: "e", end: { ok: true, usage: null } }]);
  assert.deepEqual(busy, [true, false]);
});

test("after a gap it sends again from where the server is, and when nobody waits any more the model stops", async (t) => {
  const replies = [say({ at: 1 }, 409), undefined, say({}, 410)];
  const { asking, asked, news, pass, answers } = open(t, { answer: (path) => (path === "/answer" ? replies.shift() : undefined) });
  asking.add(JOB); await news(1);
  asked[0].onText("abc"); await pass(500);
  await pass(500);
  assert.deepEqual(answers().map(({ at, text }) => [at, text]), [[0, "abc"], [1, "bc"]]);
  asked[0].onText("d"); await pass(500);
  assert.equal(asked[0].signal.aborted, true);
});

test("a question for another provider or model never meets the key", async (t) => {
  const { asking, asked, news, answers } = open(t, { answer: (path) => (path === "/take" ? say({ ticket: "x", provider: "gemini", body: { model: "m" } }) : undefined) });
  asking.add(JOB); await news(1);
  assert.equal(asked.length, 0);
  assert.deepEqual(answers()[0].end, { error: "other" });
});

test("a broken tunnel is asked for again until the server has seen it, and the next question is taken", async (t) => {
  let takes = 0;
  const { asking, asked, posts, news, pass, answers } = open(t, { answer: (path, { n }) => (path === "/take" && n === 1 && ++takes === 3 ? say({}, 410) : undefined) });
  asking.add(JOB); await news(1);
  asked[0].fail(new LineError("broke", { opened: true })); await settle();
  await pass(1000); await pass(1000); await pass(1000);
  assert.equal(takes, 3);
  assert.equal(asked.length, 1, "a ticket is good for one tunnel");
  assert.equal(answers().length, 0);
  await news(2);
  assert.deepEqual(posts.at(-1), ["/take", { id: "j1", n: 2, tab: "t1" }]);
  assert.equal(asked.length, 2);
});

test("a hidden tab waits three seconds, one that is seen goes at once, and only that one says its player is back", async (t) => {
  const { asking, posts, document, news, pass } = open(t, { hidden: true });
  asking.add(JOB); await news(1);
  await pass(2999); assert.equal(posts.length, 0);
  await pass(1); assert.equal(posts.length, 1);
  await news(null, { stage: "away" }); await pass(10_000);
  assert.equal(posts.length, 1);
  document.hidden = false; document.dispatchEvent(new Event("visibilitychange")); await settle();
  assert.deepEqual(posts.at(-1), ["/take", { id: "j1", n: 0, tab: "t1" }]);
});

test("a hidden tab whose tunnel broke asks for its old number only, and never says that its player is back", async (t) => {
  let isBroken = false;
  const { asking, asked, posts, document, news, pass } = open(t, { answer: (path) => (path === "/take" && isBroken ? say({}, 410) : undefined) });
  asking.add(JOB); await news(1);
  document.hidden = true; isBroken = true;
  asked[0].fail(new LineError("broke", { opened: true })); await settle();
  await pass(1000); await news(null, { stage: "away" }); await pass(20_000);
  assert.deepEqual(posts.map(([path, { n }]) => [path, n]), [["/take", 1], ["/take", 1]]);
});

test("a question that is off stops the model, and a new start of the server gives the prompt back once", async (t) => {
  const { asking, asked, news, lost, kept } = open(t);
  asking.add(JOB); await news(1); await news(null);
  assert.equal(asked[0].signal.aborted, true);
  asking.update({ boot: "b2", jobs: [] }); asking.update({ boot: "b2", jobs: [] });
  assert.deepEqual(lost, ["a cat"]);
  assert.equal(kept.asking, "[]");
});

test("if the provider cannot be reached the server is told so once, and nothing is asked again", async (t) => {
  const { asking, asked, posts, news, pass, answers } = open(t);
  asking.add(JOB); await news(1);
  asked[0].fail(new ModelError("unreachable"));
  await pass(10_000);
  assert.deepEqual(answers(), [{ ticket: "ticket-1", at: 0, text: "", end: { error: "unreachable" } }]);
  assert.deepEqual([asked.length, posts.length], [1, 2]);
});
