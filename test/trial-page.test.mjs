// The pages a piece runs in, as the real server sends them: every script in them compiles, and a trial runs from the draft to
// what its author is told, with the real trial page in a stand-in for a browser.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTrials } from "../public/trial.js";
import { delta, ending, fakeModel, plan, stepOf } from "./fake-model.mjs";
import { Node, parse } from "./fake-stage.mjs";
import { createSite, until } from "./site.mjs";

const ANN = "private-id-of-ann";
const scriptsIn = (html) => [...html.matchAll(/<script( type="module")?>([\s\S]*?)<\/script>/g)].map(([, module, code]) => ({ type: module ? "module" : "commonjs", code }));

async function open(t, env) {
  const site = createSite(), dir = await mkdtemp(join(tmpdir(), "cooks-"));
  t.after(() => rm(dir, { recursive: true }));
  await site.start(t, dir, env);
  return { site, dir };
}

// Runs the scripts of a trial page one after the other, as a browser does: one that fails is told to the window, and the next one runs.
async function runPage(html, { shell, dir, channels }) {
  const ears = [], listeners = new EventTarget();
  class Canvas extends Node { getContext() { return { clearRect() {}, drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(48 * 48 * 4) }) }; } }
  const nodeFor = (tag) => (tag === "canvas" ? new Canvas(tag) : new Node(tag));
  const names = {
    document: Object.assign(new EventTarget(), { body: new Node("body"), createElement: nodeFor, createElementNS: (_, tag) => nodeFor(tag) }),
    parent: shell, performance: { now: () => performance.now() }, Math: Object.create(Math), HTMLCanvasElement: Canvas,
    DOMParser: class { parseFromString(text) { return parse(text, nodeFor); } },
    KeyboardEvent: class extends Event { constructor(type, { code, key, ...options }) { super(type, options); Object.assign(this, { code, key }); } },
    MessageChannel: class { constructor() { const it = new MessageChannel(); channels.push(it); return it; } },
    addEventListener: (type, fn, o) => (type === "message" ? ears.push(fn) : listeners.addEventListener(type, fn, o)), removeEventListener() {},
  };
  names.window = names;
  for (const { code } of scriptsIn(html)) {
    const file = join(dir, `${crypto.randomUUID()}.mjs`);
    await writeFile(file, `export default (names) => { const { ${Object.keys(names).join(", ")} } = names;\n${code.replace(/^export /gm, "")}\n};`);
    try {
      (await import(file)).default(names);
    } catch (error) {
      names.onerror?.(error.message);
      listeners.dispatchEvent(Object.assign(new Event("error"), { error, message: error.message }));
    }
  }
  return (data) => { for (const ear of ears) ear({ source: shell, data }); };
}

// Ann asks for a change, her browser tries it. Resolves to what she is told, how many frames that took, and how long after the draft was there.
async function askAndTry(t, answer, change = (html) => html) {
  const { baseUrl } = await fakeModel(t, (res, { body }) => {
    res.end((stepOf(body) === "plan" ? plan({ target: "game", kind: "bug" }) : delta(`{}\n${answer}`)) + ending({ prompt_tokens: 1, total_tokens: 2 }));
  });
  const { site, dir } = await open(t, { FAKE_MODEL: baseUrl });
  const html = change(await (await fetch(`${site.base}/trial`)).text());
  const ann = site.watch(t, ANN), page = new EventTarget(), channels = [];
  t.after(() => { for (const { port1 } of channels) port1.close(); });
  let frames = 0;
  const update = createTrials({
    page, lend: async () => assert.fail("no library was asked for"),
    load: async (id) => (await fetch(`${site.base}/draft?me=${ANN}&id=${id}`)).json(),
    tell: (id, result) => site.post(ANN, "/tried", { id, result }),
    openFrame() {
      frames++;
      const contentWindow = { postMessage: (data) => { const sent = structuredClone(data); ready.then((hear) => hear(sent)); } };
      const shell = { postMessage: (m) => { const data = structuredClone(m); queueMicrotask(() => page.dispatchEvent(Object.assign(new Event("message"), { source: contentWindow, data }))); } };
      const ready = runPage(html, { shell, dir, channels });
      return { contentWindow, remove() {} };
    },
  });
  await until(() => ann.raw, "she is here");
  const { id } = await (await site.post(ANN, "/prompt", { prompt: "mend it", provider: "deepseek", model: "deepseek-flash", apiKey: "sk-any-key-0123456789" })).json();
  let since = 0;
  const told = () => /"tried":(\{"result":[^}]*\})/.exec(ann.raw)?.[1];
  await until(() => {
    for (const [, draft] of ann.raw.matchAll(/"draft":"([^"]+)"/g)) { since ||= performance.now(); update([{ id, stage: "trying", draft }]); }
    return told();
  }, "she is told");
  const ms = performance.now() - since;
  ann.close();
  return { tried: JSON.parse(told()), frames, ms };
}

// Sixty frames add up to a hair less than a second, so the tenth step is not due yet.
const game = (check) => `<b>game</b><script>let steps = 0; setInterval(() => { steps++; }, 100);</script><script type="check">await trial.run(1); return { ok: ${check}, saw: \`\${steps} steps\` };</script>`;

test("every script in the pages for pieces compiles as a whole", async (t) => {
  const { site } = await open(t);
  for (const path of ["/stage", "/trial"]) {
    const scripts = scriptsIn(await (await fetch(site.base + path)).text());
    assert.ok(scripts.some(({ type }) => type === "module"), path);
    for (const { type, code } of scripts) {
      const { status, stderr } = spawnSync(process.execPath, ["--check", `--input-type=${type}`, "-"], { input: code, encoding: "utf8" });
      assert.equal(status, 0, `${path}: ${stderr}`);
    }
  }
});

test("the main page can fetch every module it imports, and the pages for pieces import none", async (t) => {
  const { site } = await open(t);
  const importsIn = (code) => [...code.matchAll(/^(?:import|export)\b[^;"']*?["'](\.[^"']+)["']/gm)].map(([, name]) => name);
  const found = new Set(["/shell.js"]);
  for (const path of found) { // Grows while it is walked.
    const res = await fetch(site.base + path);
    assert.equal(res.status, 200, path);
    for (const name of importsIn(await res.text())) found.add(new URL(name, site.base + path).pathname);
  }
  assert.ok(found.has("/trial.js") && found.has("/trial-play.js"));
  for (const path of ["/stage", "/trial"]) for (const { code } of scriptsIn(await (await fetch(site.base + path)).text())) assert.deepEqual(importsIn(code), [], path);
});

test("a change that holds is played in the real trial page and passes", { timeout: 40_000 }, async (t) => {
  const { tried } = await askAndTry(t, game("steps > 5"));
  assert.deepEqual(tried, { result: "passed", saw: "9 steps" });
});

test("a change that does not hold is played there too, and its author hears what was seen", { timeout: 40_000 }, async (t) => {
  const { tried } = await askAndTry(t, game("steps > 50"));
  assert.deepEqual(tried, { result: "failed", saw: "9 steps" });
});

for (const [what, code] of [["does not compile", "const twice = 1; const twice = 2;"], ["throws while it starts", "throw new Error('no start');"]]) {
  test(`a trial page that ${what} says so at once, and the change goes live as not tried`, { timeout: 40_000 }, async (t) => {
    const { tried, frames, ms } = await askAndTry(t, game("true"), (html) => html.replace("<script type=\"module\">", (tag) => `${tag}\n${code}`));
    assert.deepEqual([tried, frames], [{ result: "none", saw: "" }, 1]);
    assert.ok(ms < 2500, `it took ${Math.round(ms)} ms`);
  });
}
