import test from "node:test";
import assert from "node:assert/strict";
import { readTriage, TRIAGE_RULES } from "../server/triage.mjs";
import { CASES } from "../tools/eval-cases.mjs";
import { TRIAGE_CASES } from "../tools/eval-triage-cases.mjs";

const at = (page, name, box = [1, 2, 30, 40]) => [`${page}/${name}`, { page, name, box, html: "x", rev: 1 }];
const pieces = Object.fromEntries([at("home", "cat"), at("home", "title"), at("home", "a"), at("home", "b"), at("shop", "sign")]);
const triage = (fields) => readTriage(typeof fields === "string" ? fields : JSON.stringify({ request: "Make the cat bigger", action: "put", kind: "look", page: "home", target: "cat", complaint: false, ...fields }), { page: "home", pieces });

test("bugs, features and big new things are thought about, and so is what is in doubt", () => {
  const cases = [[{ kind: "bug" }, true], [{ kind: "feature" }, true], [{ kind: "new", target: "game", hard: true }, true], [{ kind: "new", target: "game" }, true], [{ kind: "new", target: "dog", hard: false }, false], [{ kind: "look", hard: true }, false]];
  for (const [fields, think] of cases) assert.equal(triage(fields).think, think, JSON.stringify(fields));
});

test("a complaint is thought about whatever it is about; asking for more of the same is not", () => {
  for (const [fields, think] of [[{ complaint: true }, true], [{ kind: "new", target: "dog", hard: false, complaint: true }, true], [{ complaint: undefined }, true], [{}, false]]) assert.equal(triage(fields).think, think, JSON.stringify(fields));
  assert.equal(triage({ action: "remove", complaint: true }).think, false, "there is nothing to work out");
  for (const field of ["complaint", "hard", "need", "request"]) assert.ok(TRIAGE_RULES.includes(`\n- ${field}:`), field);
});

test("what is done to everything on the page has a rule of its own, and the rules give away no answer of the eval", () => {
  assert.match(TRIAGE_RULES, /\n- "effects": .*everything/);
  const about = [...CASES.filter((c) => c.expect?.target === "effects"), ...TRIAGE_CASES.filter((c) => c.target === "effects")];
  assert.deepEqual([about.filter((c) => c.action !== "remove").length, about.length], [7, 8]);
  for (const { prompt } of about) assert.equal(TRIAGE_RULES.toLowerCase().includes(prompt.toLowerCase()), false, prompt);
  for (const word of ["drunk", "film", "movie", "shak", "quake", "sway", "upside", "flip", "gravity", "float", "snow", "leaves", "cinema", "flicker"]) assert.equal(TRIAGE_RULES.includes(word), false, word);
});

test("what is there keeps its place, and something new gets the one from the plan", () => {
  assert.deepEqual(triage({ box: [50, 50, 9, 9] }).box, [1, 2, 30, 40]);
  assert.deepEqual(triage({ kind: "new", target: "dog", box: [-5, 50, 1, 900] }).box, [0, 50, 5, 100]);
  assert.deepEqual(triage({ kind: "new", target: "dog", box: "big" }).box, [25, 25, 50, 50]);
});

test("other code is asked for by name; what is not there, is itself or is too many is dropped", () => {
  assert.deepEqual(triage({ need: ["cat", "title", "ghost", 5, "shop/sign", "title", "a", "b", "constructor"] }).need, ["home/title", "shop/sign", "home/a"]);
  assert.deepEqual(triage({ need: "title" }).need, []);
});

test("a wipe or a removal needs no more than its place", () => {
  assert.deepEqual(readTriage(`{"request":"Clear it","action":"wipe","kind":"look"}`, { page: "shop", pieces }), { action: "wipe", page: "shop", target: "*", box: [0, 0, 100, 100], request: "Clear it", kind: "look", need: [], think: false });
  assert.equal(triage({ action: "remove", kind: "bug" }).think, false);
});

// What gemini-3.5-flash-lite really wrote behind such plans on 2026-12-21.
test("code behind a removal or a wipe is ignored", () => {
  assert.equal(triage(`{"request":"No rain","kind":"look","action":"remove","target":"rain","prop":"all","box":[0,0,100,100]}<style></style>`).action, "remove");
  assert.equal(triage(`{"request":"Clear","kind":"look","action":"wipe","target":"wipe"}<style>:host{background:#000}</style><script>setTimeout(()=>{},1)</script>`).target, "*");
});

test("fences and words after the plan do not matter; anything else is refused", () => {
  assert.equal(triage(`\`\`\`json\n{"request":"r } \\" {","action":"put","kind":"look","target":"cat"}\n\`\`\`\nDone.`).page, "home");
  assert.throws(() => triage("I would rather not."), (e) => e.kind === "declined");
  assert.throws(() => triage(""), (e) => e.kind === "declined");
  assert.throws(() => triage(`{"action":"put"`), /no plan/);
  for (const [fields, words] of [[{ action: "eat" }, /unknown action/], [{ kind: "odd" }, /unknown kind/], [{ target: "../x" }, /bad target/], [{ page: "Shop" }, /bad page/], [{ request: 5 }, /bad request/], [{ request: " " }, /bad request/]]) assert.throws(() => triage(fields), words);
  assert.equal(triage({ request: "x".repeat(5000) }).request.length, 600);
});
