// What may stand above the prompt at the same time, in the real main page script.
import test from "node:test";
import assert from "node:assert/strict";
import { menuFor, PROVIDERS } from "../server/cook-model.mjs";
import { wordsFor } from "../server/language.mjs";
import { openBrowser } from "./fake-dom.mjs";

const browser = await openBrowser({ words: wordsFor("en"), menu: { demo: true, providers: menuFor(PROVIDERS) }, answer: () => new Response("{}") });
const { $ } = browser;
await import("../public/shell.js");

const mine = (data) => browser.sources[0].dispatchEvent(new MessageEvent("mine", { data: JSON.stringify({ jobs: [], ...data }) }));
const job = (id, stage, more) => ({ id, prompt: id, stage, page: "home", tail: "", chars: 1, box: null, ...more });
const lost = (name) => ({ rev: 1, t: "put", page: "home", name, prompt: `no ${name}` });
const name = (el) => (el === $("react-hint") ? "hint" : el.textContent.match(/no (?:cat|hat)|job (?:live|one|two|bad)/)[0]);
// The bars from top to bottom, as the page has them, and the one that shares its line with the reactions button.
const bars = () => [...$("taken").children, $("burnt"), ...$("mine").children, $("react-hint"), $("again")].filter((el) => !el.hidden);
const seen = () => bars().filter((el) => !el.classList.contains("waits")).map(name);
const beside = () => bars().filter((el) => el.classList.contains("beside")).map(name);

test("above the prompt there are two bars at most, the open tray is one of them, and a lost piece always has one", () => {
  browser.sources[0].onmessage({ data: JSON.stringify({ page: "home", people: 1, here: 1, queued: 0, duels: [], jobs: [], order: [], previews: [] }) });
  mine({ jobs: [job("job live", "live", { again: true })] });
  assert.deepEqual([seen(), beside()], [["job live"], ["job live"]]);
  mine({ jobs: [job("job one", "writing"), job("job two", "queued")] });
  assert.deepEqual(seen(), ["job one", "job live"], "what is cooking, and what came of the last one");
  mine({ taken: [lost("cat")] });
  assert.deepEqual([seen(), beside()], [["no cat", "job live"], ["job live"]]);

  $("react").onclick();
  assert.deepEqual([seen(), beside()], [["no cat"], []], "the tray takes a line, and the lost piece keeps the other");
  const [face] = $("faces").children;
  face.onclick({ detail: 1 });
  assert.equal($("react-hint").hidden, false);
  assert.deepEqual(seen(), ["no cat"], "not even the hint comes before it");
  $("taken").children[0].children[3].onclick();
  assert.deepEqual(seen(), ["hint"]);
  face.onclick({ detail: 0 });
  assert.deepEqual(seen(), ["job live"], "the first throw ends the hint");
  mine({ jobs: [job("job one", "writing")] });
  assert.deepEqual(seen(), ["job one"]);
  mine({});
  $("react").onclick();
  assert.deepEqual([seen(), beside()], [["job live"], ["job live"]]);
});

test("a second lost piece shows when nothing else needs the line, and why a prompt failed is never kept back by it", () => {
  mine({ taken: [lost("cat"), lost("hat")] });
  assert.deepEqual(seen(), ["no hat", "job live"]);
  mine({ jobs: [job("job bad", "failed", { why: "declined" })] });
  assert.deepEqual([seen(), beside()], [["no hat", "job bad"], ["job bad"]]);
  $("burnt").onclick();
  $("ask").requestSubmit();
  assert.deepEqual([seen(), beside()], [["no hat", "no cat"], ["no cat"]]);
});
