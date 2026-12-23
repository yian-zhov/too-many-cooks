// Runs the real main page script in a stand-in for a browser.
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { menuFor, PROVIDERS } from "../server/menu.mjs";
import { wordsFor } from "../server/language.mjs";
import { El, openBrowser } from "./fake-dom.mjs";

const KEY = "sk-MARKED-key", words = wordsFor("en"), t = (key) => words.words[key];
const say = (body, status = 200) => new Response(JSON.stringify(body), { status });
const verdicts = { [KEY]: { valid: true }, "sk-poor": { valid: false, kind: "balance" }, "sk-wrong": { valid: false, kind: "key" }, "sk-many": { valid: false, kind: "rate" }, "sk-far": { valid: false, kind: "unreachable" } };
const answers = {};
const written = ({ body }) => say({ answers: JSON.parse(body).ops.map(() => true) });
let sharedAnswer = written;
let nextId = 0, promptAnswer = () => say({ id: `j${++nextId}` }, 202);

const browser = await openBrowser({ words, menu: { demo: false, providers: menuFor(PROVIDERS) }, async answer(url, options) {
  const { body } = options;
  if (url.startsWith("/key-ticket")) return say({ ticket: "tk" });
  if (url.startsWith("/prompt")) return promptAnswer();
  if (url.startsWith("/shared")) return sharedAnswer(options);
  return answers[url.split("?")[0]]?.() ?? say({});
} });
const { $, storage, requests } = browser;
// The worker that alone speaks to the provider: it knows some keys, and translates everything in the same way.
globalThis.Worker = class {
  postMessage({ id, check, ask }) {
    const tell = (data) => queueMicrotask(() => this.onmessage({ data: { id, ...data } }));
    if (check) tell({ done: verdicts[check.apiKey] });
    if (ask) { tell({ text: "Ein Hut" }); tell({ done: { usage: null, finish: "stop" } }); }
  }
  terminate() {}
};
await import("../public/shell.js");

const settle = () => sleep(5);
const prompts = () => requests.filter((r) => r.url.startsWith("/prompt")).map((r) => JSON.parse(r.body));
const type = async (id, text) => { $(id).value = text; await $("ask").requestSubmit(); await settle(); };
const paste = async (text) => { $("apikey").value = text; $("apikey").oninput({ inputType: "insertFromPaste" }); await settle(); };
const server = ({ mine = [], taken, ...state }) => {
  const [source] = browser.sources;
  source.onmessage({ data: JSON.stringify({ page: "home", people: 1, here: 1, queued: 0, duels: [], jobs: [], order: (state.jobs ?? []).map((j) => j.id), previews: [], ...state }) });
  source.dispatchEvent(new MessageEvent("mine", { data: JSON.stringify({ jobs: mine, taken }) }));
};
const radio = (box, value) => [...$(box).querySelectorAll("input")].find((i) => i.value === value);
const stage = $("stage").children[0].contentWindow;
const fromStage = (data) => browser.page.dispatchEvent(Object.assign(new Event("message"), { source: stage, data }));

test("a prompt sent without a key waits for one, then goes out by itself", async () => {
  fromStage({ ready: true });
  assert.equal($("model").textContent, "DeepSeek Flash");
  await type("prompt", "a cat");
  assert.equal($("panel").open, true);
  assert.equal($("prompt").value, "a cat", "nothing typed is lost");
  assert.equal(prompts().length, 0);
  assert.equal($("get").href, "https://platform.deepseek.com/api_keys");

  for (const [key, word] of [["sk-wrong", "key-bad"], ["sk-poor", "key-empty"], ["sk-many", "key-rate"], ["sk-far", "why-model-unreachable"]]) {
    await paste(key);
    assert.equal($("verdict").textContent, t(word));
    assert.equal($("apikey").getAttribute("aria-invalid"), "true");
    assert.equal(storage.getItem("key.deepseek"), null, "only a key that works is kept");
  }
  await paste(`  ${KEY}\n`);
  assert.equal($("panel").open, false);
  assert.equal($("apikey").value, "");
  assert.equal(storage.getItem("key.deepseek"), KEY);
  assert.deepEqual(prompts(), [{ prompt: "a cat", page: "home", provider: "deepseek", model: "deepseek-flash" }]);
  assert.equal($("prompt").value, "");
});

test("each provider has its own key, a choice is remembered, and a key can be deleted", async () => {
  $("model").onclick();
  assert.equal($("panel").open, true);
  assert.equal($("forget").hidden, false);
  radio("providers", "gemini").onchange();
  assert.equal($("model").textContent, "Gemini 3.5 Flash-Lite");
  assert.equal($("forget").hidden, true);
  assert.equal($("get").href, "https://aistudio.google.com/api-keys");
  $("choose").requestSubmit();
  assert.equal($("verdict").textContent, t("key-missing"));
  assert.equal($("panel").open, true);
  radio("models", "gemini-3.8-flash").onchange();
  assert.deepEqual(JSON.parse(storage.getItem("model")), { provider: "gemini", model: "gemini-3.8-flash" });
  radio("providers", "deepseek").onchange();
  $("choose").requestSubmit();
  assert.equal($("panel").open, false);
  assert.equal(prompts().length, 1, "nothing was waiting, so nothing is sent");

  $("model").onclick();
  $("forget").onclick();
  assert.equal(storage.getItem("key.deepseek"), null);
  $("panel").close();
  await type("prompt", "later");
  assert.equal($("panel").open, true);
  $("panel").close(); // Changed their mind: a key pasted another time must not send this.
  $("model").onclick();
  await paste(KEY);
  assert.equal(prompts().length, 1);
  assert.equal($("prompt").value, "later");
});

test("an answer about a key that arrives after the provider was changed is ignored", async () => {
  storage.removeItem("key.deepseek");
  $("model").onclick();
  $("apikey").value = KEY;
  $("apikey").oninput({ inputType: "insertFromPaste" });
  radio("providers", "gemini").onchange();
  await settle();
  assert.equal(storage.getItem("key.gemini"), null);
  assert.equal(storage.getItem("key.deepseek"), null);
  radio("providers", "deepseek").onchange();
  await paste(KEY);
  $("panel").close();
});

test("my failed prompt says why and stays, and a bad key is one click from the panel", async () => {
  $("prompt").value = "";
  const failed = (id, why) => ({ id, prompt: `prompt ${id}`, stage: "failed", page: "home", why, tail: "", chars: 0, box: null });
  server({ mine: [failed("f1", "declined")] });
  assert.equal($("burnt").hidden, false);
  assert.ok($("burnt").textContent.includes(t("why-declined")) && $("burnt").textContent.includes("prompt f1"));
  assert.equal($("mine").children.length, 0, "it is said once");
  server({ mine: [] });
  assert.equal($("burnt").hidden, false, "the server forgets it after a few seconds, the page does not");
  $("burnt").onclick();
  assert.equal($("burnt").hidden, true);
  assert.equal($("prompt").value, "prompt f1");
  assert.equal($("panel").open, false);

  for (const [id, why, word] of [["f2", "model-key", "key-bad"], ["f3", "model-balance", "key-empty"]]) {
    $("prompt").value = "";
    server({ mine: [failed(id, why)] });
    $("burnt").onclick();
    assert.equal($("panel").open, true, why);
    assert.equal($("verdict").textContent, t(word));
    assert.equal($("prompt").value, `prompt ${id}`);
    $("panel").close();
  }
  server({ mine: [failed("f3", "model-balance")] });
  assert.equal($("burnt").hidden, true, "a dismissed failure does not come back");
});

test("a prompt the server refuses is given back with the reason", async () => {
  promptAnswer = () => say({ error: "full" }, 503);
  await type("prompt", "too late");
  assert.equal($("prompt").value, "too late");
  assert.ok($("burnt").textContent.includes(t("full")));
  $("prompt").value = "";
  promptAnswer = () => say({ error: "own-prompts" }, 429);
  await type("prompt", "one too many");
  assert.equal($("prompt").value, "one too many");
  assert.ok($("burnt").textContent.includes(t("why-own-prompts")));
  for (const [error, word] of [["fast", "too-fast"], ["network-busy", "why-network-busy"], ["day-full", "why-day-full"]]) {
    $("prompt").value = "";
    promptAnswer = () => say({ error }, 429);
    await type("prompt", "not now");
    assert.equal($("prompt").value, "not now");
    assert.ok($("burnt").textContent.includes(t(word)), word);
  }
});

test("the key goes to none of our addresses, and never to the stage", async () => {
  server({ pieces: [{ page: "home", name: "cat", box: [0, 0, 9, 9], html: "x", rev: 1, jobId: "j1" }], news: [], rev: 1 });
  fromStage({ running: "j1" });
  fromStage({ shared: { id: 1, piece: "cat", op: "set", key: "k", json: "1" } });
  await settle();
  const wire = JSON.stringify([...$("stage").children].map((f) => [f.contentWindow.heard, f.src, f.attributes]));
  assert.ok(wire.includes(`"pieces"`) && wire.includes(`"go"`));
  assert.equal(wire.includes("MARKED"), false);
  assert.deepEqual(requests.filter((r) => JSON.stringify(r).includes("MARKED")), []);
  assert.equal(requests.some((r) => r.url.includes("MARKED")), false);
  assert.ok(El.focused);
});

// What really comes with these: the server's own 500 and 400, and the 429 of deploy/Caddyfile.
const REFUSALS = [[500, {}, (path) => `${path} answered 500`], [400, { error: "ops" }, (path) => `${path} answered 400`], [429, { error: "fast" }, () => "too fast"]];
const told = (id) => stage.heard.flatMap((m) => m.answers ?? []).find(([one]) => one === id)?.[1];

test("a write to shared data that is refused as a whole is answered with the reason, and the next one goes out", async () => {
  const write = async (id) => { fromStage({ shared: { id, piece: "home/cat", op: "set", key: "k", json: String(id) } }); await sleep(150); return told(id); };
  for (const [i, [status, body, why]] of REFUSALS.entries()) {
    sharedAnswer = () => say(body, status);
    assert.equal(await write(100 + i), why("/shared"));
    sharedAnswer = written;
    assert.equal(await write(200 + i), true, `after ${status}`);
  }
});

test("a call to server code that is refused is answered with the reason too", async () => {
  for (const [i, [status, body, why]] of REFUSALS.entries()) {
    answers["/call"] = () => say(body, status);
    fromStage({ shared: { id: 300 + i, piece: "home/cat", op: "call", key: "guess", json: "[]" } });
    await settle();
    assert.deepEqual(told(300 + i), { error: why("/call") });
  }
});

test("only a wipe is put to a vote, and the choice goes to the server by page", async () => {
  server({ duels: [{ page: "home", until: Date.now() + 9000, prompt: "wipe it", tally: { a: 0, b: 0 } }] });
  const [keep, wipe] = $("duels").querySelectorAll("button");
  assert.deepEqual([keep.textContent, wipe.textContent], [t("keep"), "wipe it"]);
  keep.onclick();
  await settle();
  assert.deepEqual(JSON.parse(requests.findLast((r) => r.url.startsWith("/vote")).body), { page: "home", side: "a" });
  assert.equal(keep.getAttribute("aria-pressed"), "true");
  for (const refuse of [() => say({ error: "fast" }, 429), () => say({}, 409), () => { throw new Error("offline"); }]) {
    answers["/vote"] = refuse;
    wipe.onclick();
    await settle();
    assert.deepEqual([keep, wipe].map((b) => b.getAttribute("aria-pressed")), ["true", "false"], "a vote that did not count is not shown as mine");
  }
  assert.deepEqual(stage.heard.findLast((m) => m.pieces).duels.map((d) => d.tally), [{ a: 0, b: 0 }]);
  server({});
  assert.equal($("duels").children.length, 0);
});

test("a piece that is changed again and again flickers on nobody's screen", () => {
  const cat = (rev) => ({ page: "home", name: "cat", box: [0, 0, 9, 9], html: "x", rev, jobId: `c${rev}` });
  const drawn = () => stage.heard.findLast((m) => m.pieces).pieces.map((p) => p.rev);
  server({ pieces: [{ ...cat(50), name: "hat" }], news: [], rev: 50 });
  for (const rev of [51, 52, 53]) server({ pieces: [{ ...cat(rev), name: "hat" }], news: [], rev });
  assert.deepEqual(drawn().filter((rev) => rev > 49), [50]);
});

const change = (rev, more) => ({ rev, t: "put", page: "home", name: "cat", box: [0, 0, 9, 9], prompt: `p${rev}`, job: `x${rev}`, at: 0, ...more });
const notes = () => $("taken").children;

test("a tug is one entry in the list that unfolds, with both prompts", () => {
  const round = (rev, n) => change(rev, { tug: { round: n, from: 56, against: `p${rev - 1}` } });
  server({ rev: 58, news: [change(56), round(57, 2), round(58, 3)] });
  const [li] = $("log").children, [main, , all] = li.children;
  assert.deepEqual([...main.querySelectorAll("q")].map((q) => q.textContent), ["p58", "p57"]);
  assert.match(main.textContent, /Round 3 · cat/);
  assert.deepEqual([all.hidden, all.children.length], [true, 3]);
  main.onclick();
  assert.equal(all.hidden, false);
  server({ rev: 59, news: [round(59, 4)] });
  const [again] = $("log").children;
  assert.deepEqual([again.children[2].hidden, again.children[2].children.length], [false, 4], "it stays open");
  const tag = [...$("spots").querySelectorAll("p")].at(-1);
  assert.equal(tag.textContent, "Round 4p59p58");
});

test("a prompt in the list is translated with the key and model of whoever clicks", async () => {
  answers["/translate"] = () => say({ ticket: "t", body: { model: prompts().at(-1).model }, rates: {} });
  const [news, , button] = $("log").children[0].children[1].children, { provider, model } = prompts().at(-1);
  await button.onclick();
  await settle();
  const sent = requests.filter((r) => r.url.startsWith("/translate")).map((r) => JSON.parse(r.body));
  assert.deepEqual(sent, [{ rev: 59, lang: "en", provider, model }]);
  assert.equal(news.children[0].textContent, "Ein Hut");
});

test("someone who loses a piece is told by which prompt, and one click brings it back", async () => {
  server({ rev: 61, news: [change(60), change(61)], taken: [{ rev: 60, t: "put", page: "home", name: "cat", prompt: "a dog instead", round: 7 }] });
  const [text, prompt, back] = notes()[0].children;
  assert.match(text.textContent, /^Round 7 · Your .?cat.? was replaced$/);
  assert.equal(prompt.textContent, "a dog instead");
  answers["/restore"] = () => say({ error: "fast" }, 429);
  await back.onclick();
  assert.ok(notes()[0].textContent.includes(t("too-fast")), "it stays for another try");
  answers["/restore"] = () => say({}, 500);
  await notes()[0].children[2].onclick();
  assert.ok(notes()[0]?.textContent.includes(t("retry")), "nothing was brought back, so it stays");
  answers["/restore"] = () => say({ error: "own-pages" }, 409);
  await notes()[0].children[2].onclick();
  assert.ok(notes()[0].textContent.includes(t("why-own-pages")), "it says what is in the way, and stays");
  answers["/restore"] = () => say({});
  await notes()[0].children[2].onclick();
  assert.deepEqual(JSON.parse(requests.findLast((r) => r.url.startsWith("/restore")).body), { rev: 60 });
  assert.equal(notes().length, 0);
});

test("a note about a mixture says in how many places, and several about one piece are one", () => {
  storage.setItem("jobs", "[]");
  const covered = (rev, places) => ({ rev, t: "put", page: "home", name: "cat", prompt: `p${rev}`, places });
  server({ rev: 61, news: [change(61)], taken: [covered(40, 1)] });
  assert.match(notes()[0].textContent, /^1 change to your .?cat.? was overwrittenp40/);
  server({ rev: 61, news: [], taken: [covered(41, 2), covered(42, 3)] });
  assert.equal(notes().length, 1);
  assert.match(notes()[0].textContent, /^5 changes to your .?cat.? were overwrittenp42/);
  server({ rev: 61, news: [], taken: [covered(43, 2), { ...covered(44), places: undefined }] });
  assert.match(notes()[0].textContent, /was replaced/);
  notes()[0].children[3].onclick();
});

test("a wipe is one note for all my pieces, a piece that is mine again needs none, and a note can be closed", async () => {
  const lost = (rev, name) => ({ rev, t: "wipe", page: "home", name, prompt: "wipe it" });
  storage.setItem("jobs", "[]");
  server({ rev: 62, news: [change(62)], taken: [lost(50, "cat"), lost(51, "hat")] });
  assert.equal(notes().length, 1);
  assert.match(notes()[0].textContent, /cat.*, .?hat/);
  let asked = requests.length;
  await notes()[0].children[2].onclick();
  assert.deepEqual(requests.slice(asked).map((r) => JSON.parse(r.body).rev), [50, 51]);
  server({ rev: 63, news: [change(63)], taken: [{ ...lost(50, "cat"), t: "remove" }] });
  server({ rev: 64, news: [change(64, { job: "j1" })] });
  assert.equal(notes().length, 0, "another tab brought it back");
  server({ rev: 65, news: [change(65)], taken: [{ ...lost(50, "cat"), t: "remove" }] });
  notes()[0].children[3].onclick();
  assert.equal(notes().length, 0);
});

test("a move of my pieces is one note, one click takes all of it back, and a change of mine does not close it", async () => {
  const lost = (rev, name) => ({ rev, t: "move", page: "home", name, prompt: "three columns" });
  storage.setItem("jobs", JSON.stringify(["j1"]));
  server({ rev: 66, news: [change(66)], taken: [lost(66, "cat"), lost(66, "hat"), { rev: 60, t: "put", page: "home", name: "cat", prompt: "a dog" }] });
  assert.equal(notes().length, 2, "its place and its code are two things");
  server({ rev: 67, news: [change(67, { job: "j1" })] });
  assert.equal(notes().length, 1);
  assert.match(notes()[0].textContent, /^Moved: your .?cat.?, .?hat.?three columns/);
  let asked = requests.length;
  await notes()[0].children[2].onclick();
  assert.deepEqual(requests.slice(asked).map((r) => JSON.parse(r.body)), [{ rev: 66 }]);
  assert.equal(notes().length, 0);
  server({ rev: 68, news: [change(68)], taken: [lost(68, "cat"), lost(68, "hat")] });
  server({ rev: 69, news: [change(69)], taken: [lost(69, "hat")] });
  assert.deepEqual([...notes()].map((n) => /cat/.test(n.textContent)), [false, true], "the later move has the hat");
  server({ rev: 70, news: [{ rev: 70, t: "move", page: "home", name: "*", n: 2, box: [0, 0, 100, 100], undo: 69, at: 1 }] });
  assert.deepEqual([...notes()].map((n) => /cat/.test(n.textContent)), [true], "somebody else has taken that one back");
  notes()[0].children[3].onclick();
  storage.setItem("jobs", "[]");
});

test("a page that has only a theme still says that it is empty", () => {
  const it = { page: "home", box: [0, 0, 9, 9], html: "", prompt: "p", at: 1 };
  server({ rev: 71, pieces: [{ ...it, name: "cat", jobId: "c", run: "c", rev: 70 }] });
  const full = $("hello").hidden;
  server({ rev: 71, pieces: [{ page: "home", name: "@theme", box: [0, 0, 100, 100], html: "<style></style>", prompt: "pixels", jobId: "t", run: "t", rev: 71, at: 1 }] });
  assert.deepEqual([full, $("hello").hidden], [true, false]);
});

test("the number of people on this page stands out, with the whole site beside it", () => {
  server({ people: 1234, here: 1234 });
  assert.equal($("online").hidden, false);
  assert.equal($("online").textContent, "1,234 on this page1,234 online in total");
  assert.equal($("online").querySelector("b").textContent, "1,234");
  server({ people: 1200, here: 12 });
  assert.equal($("online").textContent, "12 on this page1,200 online in total");
  assert.equal($("online").querySelector("b").textContent, "12");
});

test("what my own piece throws goes to the server once each, a few for each version, and never from a replay or for others", async () => {
  storage.setItem("jobs", "[]");
  const sent = () => requests.filter((r) => r.url.startsWith("/broke")).map((r) => JSON.parse(r.body));
  promptAnswer = () => say({ id: "own" }, 202);
  await type("prompt", "a game");
  // The version on screen is someone's, the script in it is mine, or the other way round.
  for (const broke of [["theirs", "x is not defined", "own"], ["own", "x is not defined", "own"], ["own", "x", "theirs"], ["own", 5, "own"], ["own", " ", "own"], "own", ["own", "x", ["own"]], ["own", "x"], null]) fromStage({ broke });
  await settle();
  assert.deepEqual(sent(), [{ run: "own", error: "x is not defined" }]);
  for (let i = 0; i < 20; i++) fromStage({ broke: ["own", `${i} ${"y".repeat(5000)}`, "own"] });
  assert.equal(sent().length, 5);
  assert.ok(sent().every(({ error }) => error.length <= 300));
});

test("my change that went live shows its cost and a button that asks again with thought", async () => {
  const live = (id, more) => ({ id, prompt: `do ${id}`, stage: "live", page: "home", tail: "", chars: 9, box: null, again: true, usd: 0.00213, ...more });
  const note = () => $("again"), button = () => note().querySelector("button");
  assert.equal(note().hidden, true);
  server({ mine: [live("a1", { again: false }), live("a2", { stage: "thinking", secs: 12 })] });
  assert.equal(note().hidden, true, "not before it is live");
  assert.match($("mine").children[1].textContent, /Thinking.*12s/);
  server({ mine: [live("a2")] });
  server({ mine: [] });
  assert.equal(note().hidden, false, "it stays when the server has forgotten the prompt");
  assert.ok(note().textContent.includes("$0.0021") && note().textContent.includes("do a2") && button().textContent === t("not-fixed"));
  const asked = () => JSON.parse(requests.findLast((r) => r.url.startsWith("/prompt")).body);

  promptAnswer = () => say({ error: "fast" }, 429);
  await button().onclick();
  assert.deepEqual(asked(), { again: "a2", provider: "deepseek", model: "deepseek-flash" });
  assert.ok(note().textContent.includes(t("too-fast")));
  promptAnswer = () => say({ error: "own-prompts" }, 429);
  await button().onclick();
  assert.ok(note().textContent.includes(t("why-own-prompts")));
  promptAnswer = () => say({ error: "gone" }, 410);
  await button().onclick();
  assert.ok(note().textContent.includes(t("stage-gone")));
  promptAnswer = () => say({ id: "a3" }, 202);
  await button().onclick();
  assert.equal(note().hidden, true);
  assert.ok(JSON.parse(storage.getItem("jobs")).includes("a3"));
  server({ mine: [live("a2"), live("a3", { usd: null })] });
  assert.equal(note().hidden, false);
  assert.equal(note().textContent.includes("$"), false, "no cost is made up");
  await type("prompt", "something else");
  assert.equal(note().hidden, true, "the next prompt closes it");
});

test("a prompt that failed says what it cost too", () => {
  $("prompt").value = "";
  server({ mine: [{ id: "f9", prompt: "p", stage: "failed", page: "home", why: "code", tail: "", chars: 0, box: null, usd: 0.0123 }] });
  assert.ok($("burnt").textContent.includes("$0.012"));
});
