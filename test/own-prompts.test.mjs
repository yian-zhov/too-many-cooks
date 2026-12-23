// How many prompts one person may have in line and on the stove, in the kitchen and over HTTP.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { TABLES } from "../server/language.mjs";
import { createKitchen } from "../server/kitchen.mjs";
import { MOST_AROUND } from "../server/pages.mjs";
import { createWorld } from "../server/world.mjs";
import { delta, ending, fakeModel, plan, planText, promptOf, stepOf } from "./fake-model.mjs";
import { createSite, until } from "./site.mjs";

const MOST = 10, NO = "own-prompts";
const done = async (ok) => { for (let i = 0; i < 400 && !ok(); i++) await sleep(5); assert.ok(ok(), "timed out"); };

// Every prompt waits in its first call until the test lets it go: open(prompt) or, for one that fails, open(prompt, error).
function setup(more) {
  const world = createWorld(), k = createKitchen({ world, burners: 3, ...more }), gates = new Map();
  const gate = (prompt) => { if (!gates.has(prompt)) gates.set(prompt, Promise.withResolvers()); return gates.get(prompt); };
  const cook = {
    async triage({ prompt }) { const wrong = await gate(prompt).promise; if (wrong) throw new Error(wrong); return planText({ target: "cat" }); },
    async* write() { yield "{}\nx"; },
  };
  const ask = (author, prompt, address = null) => k.submit(prompt, author, cook, "home", null, address);
  const fill = (author, count = MOST, address = null) => Array.from({ length: count }, (_, i) => ask(author, `${author}${i}`, address));
  return { world, k, cook, ask, fill, open: (prompt, wrong) => gate(prompt).resolve(wrong), stage: (id) => k.jobs.find((j) => j.id === id)?.stage };
}

test("an eleventh prompt is refused, whether the others wait or cook, and nobody else is", () => {
  const { k, ask, fill } = setup();
  assert.equal(new Set(fill("ann")).size, MOST);
  assert.equal(k.jobs.filter((j) => j.stage === "queued").length, MOST - 3);
  assert.equal(ask("ann", "more"), NO);
  assert.equal(k.jobs.length, MOST, "it leaves nothing behind");
  assert.notEqual(ask("bob", "b"), NO);
});

test("a place is free the moment a prompt lands, fails or is taken down", async () => {
  const { k, ask, fill, open, stage } = setup();
  const ids = fill("ann");
  open("ann0");
  await done(() => stage(ids[0]) === "live");
  assert.notEqual(ask("ann", "after-live"), NO);
  assert.equal(ask("ann", "more"), NO);
  open("ann1", "boom");
  await done(() => stage(ids[1]) === "failed");
  assert.notEqual(ask("ann", "after-failed"), NO);
  assert.equal(ask("ann", "more"), NO);
  assert.equal(k.takedown(ids[9], { page: "home", author: "ann" }), true, "one in line");
  assert.notEqual(ask("ann", "after-takedown"), NO);
});

test("people at one address each have their own ten, and together they have sixty", () => {
  const { k, ask, fill } = setup();
  fill("ann", MOST, "A1");
  assert.equal(ask("ann", "more", "A2"), NO, "wherever she is");
  const ids = Array.from({ length: MOST_AROUND - MOST }, (_, i) => ask(`b${i}`, "p", "A1"));
  assert.equal(new Set(ids).size, MOST_AROUND - MOST);
  assert.equal(ids.some((id) => ["network-busy", NO, null].includes(id)), false);
  assert.equal(ask("new", "p", "A1"), "network-busy", "a new browser does not help");
  assert.equal(k.jobs.length, MOST_AROUND);
  assert.notEqual(ask("new", "p", "A2"), "network-busy");
  const unknown = setup();
  for (let i = 0; i < MOST_AROUND + 5; i++) assert.match(unknown.ask(`b${i}`, "p"), /-\d+$/);
});

test("a prompt that is refused for another reason does not count against how fast one may send", () => {
  const asked = [], { ask, fill } = setup({ pace: (person) => { asked.push(person); return asked.length > MOST ? "fast" : null; } });
  fill("ann", MOST, "A1");
  assert.equal(ask("ann", "more", "A1"), NO);
  assert.deepEqual([asked.length, asked[0]], [MOST, { author: "ann", address: "A1" }]);
  assert.equal(ask("bob", "b"), "fast");
});

test("thinking again counts like any other prompt", async () => {
  const { k, cook, ask, fill, open, stage } = setup();
  const id = ask("ann", "first");
  open("first");
  await done(() => stage(id) === "live");
  fill("ann");
  assert.equal(k.retry("ann", id, cook), NO);
});

test("the words name the real number, in every language", () => {
  for (const [lang, words] of Object.entries(TABLES)) assert.ok(words["why-own-prompts"]?.includes(String(MOST)), lang);
});

test("over HTTP it is 429 own-prompts, for a prompt and for thinking again", { timeout: 60_000 }, async (t) => {
  const waiting = new Map();
  const { baseUrl } = await fakeModel(t, async (res, { body }) => {
    if (promptOf(body).startsWith("slow") && stepOf(body) === "plan") await new Promise((go) => waiting.set(promptOf(body), go));
    res.end((stepOf(body) === "plan" ? plan({ target: "cat" }) : delta(`{}\n${promptOf(body)}`)) + ending({ prompt_tokens: 1, total_tokens: 2 }));
  });
  const site = createSite(), dir = await mkdtemp(join(tmpdir(), "cooks-"));
  t.after(() => rm(dir, { recursive: true }));
  const server = await site.start(t, dir, { FAKE_MODEL: baseUrl });
  const [ann, ann2, bob] = ["private-ann", "private-ann-2", "private-bob"].map((me) => site.browse(t, me, { key: "sk-ann-0123456789" }));
  const ask = async (who, body) => { const { status, said } = await who.ask(body); return [status, said]; };
  for (let i = 0; i < MOST; i++) assert.equal((await ask(ann, { prompt: `slow ${i}` }))[0], 202);
  assert.deepEqual(await ask(ann, { prompt: "slow more" }), [429, { error: NO }]);
  assert.equal((await ask(ann2, { prompt: "slow two" }))[0], 202, "another browser is another person, whatever its key");
  await until(() => waiting.has("slow 0"), "the first is asked");
  waiting.get("slow 0")();
  await until(() => ann.stages.get("slow 0")?.includes("live"), "one is done");
  assert.deepEqual(await ask(ann, { prompt: "slow next" }), [429, { error: "fast" }], "a place is free, but she has sent ten in a row");

  const [status, { id }] = await ask(bob, { prompt: "quick" });
  assert.equal(status, 202);
  await until(() => ann.stages.get("quick")?.includes("live"), "his is live");
  for (let i = 1; i < MOST; i++) assert.equal((await ask(bob, { prompt: `slow bob ${i}` }))[0], 202);
  assert.deepEqual(await ask(bob, { again: id }), [429, { error: "fast" }], "thinking again is sending, too");
  waiting.forEach((go) => go());
  for (const one of [ann, ann2, bob]) one.close();
  await server.stop();
});
