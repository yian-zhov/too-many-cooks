// Films "one sentence, still being typed": somebody writes in a guestbook while nine others change everything around it.
// The site, the server, the browsers and the timeline are real, and what the camera saw is judged. Only the answers of the
// model are written beforehand, in film/pieces.mjs, so it costs nothing and is the same every time. The browsers ask for them
// directly, without the tunnel and its TLS: nobody but the provider can answer there.
//
//   node tools/film.mjs DIR            records into DIR, judges, and makes film.mp4, film.webp and cover.jpg
//   node tools/film.mjs record DIR     all but film.mp4, on a machine without ffmpeg
//   node tools/film.mjs mp4 DIR        film.mp4 from what was recorded
//
// Needs Playwright with its Chromium (NODE_PATH may say where it is), and an ffmpeg with libx264 for film.mp4.
// Exits 1 if anything it checks is not as it should be.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { evenly, writeFrames, writeMp4, writeWebp } from "./film/encode.mjs";
import { startModel } from "./film/model.mjs";
import { BEFORE, CHANGES, LENGTH, NOTES_BEFORE, SENTENCE, TYPING } from "./film/pieces.mjs";
import { judge, watchList, watchStage } from "./film/watch.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url)), PORT = 4747, BASE = `http://localhost:${PORT}`;
const SIZE = { width: 1280, height: 720 }, SMALL = { width: 400, height: 640 }, COVER_AT = 21_500;
// The last one: a script that Playwright puts in place counts as one from the internet, and such a script may not ask a server on this machine.
const FLAGS = ["--no-sandbox", "--site-per-process", "--enable-unsafe-swiftshader", "--disable-features=LocalNetworkAccessChecks"];
const nap = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
const say = (text) => console.log(`${(performance.now() / 1000).toFixed(1)} ${text}`);
async function until(what, test, ms = 15_000) {
  for (const end = Date.now() + ms; Date.now() < end; await nap(50)) if (await test()) return;
  throw new Error(`waited too long for ${what}`);
}

async function startSite() {
  const app = spawn(process.execPath, ["server/index.mjs"], { cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), EVENT_LOG: join(mkdtempSync(join(tmpdir(), "film-")), "events.jsonl") } });
  const site = { app, out: "" };
  for (const stream of [app.stdout, app.stderr]) stream.on("data", (text) => { site.out += text; });
  await until("the site", () => site.out.includes("http://"));
  return site;
}

// What the browsers run in place of public/ask-worker.js.
const workerFor = (model) => `import { askProvider } from "/provider-ask.js";
const running = new Map();
// Without the headers it is a request that every page may send, and nobody is asked beforehand.
const send = ({ path, method, body, signal }) => fetch("${model.url}" + path, { method, body, signal });
onmessage = async ({ data: { id, ask, stop } }) => {
  if (stop) return running.get(id)?.abort();
  const control = new AbortController();
  running.set(id, control);
  try {
    postMessage({ id, done: await askProvider(send, { ...ask, signal: control.signal, onText: (text) => postMessage({ id, text }) }) });
  } catch (err) {
    if (!control.signal.aborted) console.error(err.message);
    postMessage({ id, failed: { kind: err.kind ?? "other" } });
  } finally {
    running.delete(id);
  }
};`;

const history = async () => (await fetch(`${BASE}/history`)).json();
const stageOf = (page) => page.frames().findLast((frame) => /\/stage/.test(frame.url()));
async function inPiece(page, name, run, arg) {
  const root = await stageOf(page).evaluateHandle((name) => document.querySelector(`.page>.piece[data-name="${name}"]>.inside`)?.shadowRoot ?? null, name);
  return await root.evaluate((root) => root !== null) ? root.evaluate(run, arg) : null;
}
const notesOn = async (page) => (await inPiece(page, "guestbook", (root) => [...root.querySelectorAll("li")].map((li) => li.textContent))) ?? [];

// Where the middle of the text field is in the window.
async function fieldOf(page) {
  const at = await inPiece(page, "guestbook", (root) => { const { x, y, width, height } = root.querySelector("textarea").getBoundingClientRect(); return [x + width / 2, y + height / 2]; });
  const [x, y, scale] = await (await stageOf(page).frameElement()).evaluate((frame) => { const box = frame.getBoundingClientRect(); return [box.x, box.y, box.width / frame.offsetWidth]; });
  return [x + at[0] * scale, y + at[1] * scale];
}

// When each key is pressed: an uneven hand, a little slower after a comma, the same in every run.
function rhythm(text, { from, to }) {
  let dice = 7;
  const weights = [...text].map((_, i) => { dice = (dice * 48271) % 2147483647; return 0.7 + (dice / 2147483647) * 0.6 + (text[i - 1] === "," ? 2.2 : 0); });
  const all = weights.reduce((a, b) => a + b, 0);
  let sum = 0;
  return weights.map((w) => { sum += w; return from + ((to - from) * sum) / all; });
}

async function record(dir) {
  mkdirSync(dir, { recursive: true });
  const { chromium } = createRequire(import.meta.url)("playwright");
  const model = await startModel([...BEFORE, ...CHANGES]), site = await startSite(), errors = [];
  // Programs of their own, so that the nine do not slow down the one who is filmed. They have asked for less motion, which spares the machine.
  const [filmed, ...crowd] = await Promise.all([1, 2, 3, 4].map(() => chromium.launch({ args: FLAGS }))), contexts = () => [filmed, ...crowd].flatMap((browser) => browser.contexts());
  try {
    // One browser identity for each of them, with a key of their own that no provider has ever seen.
    async function enter(who, browser, more) {
      const context = await browser.newContext({ locale: "en-US", ...more }), page = await context.newPage();
      await context.addInitScript((who) => { if (location.hostname === "localhost") Object.assign(localStorage, { me: `film-${who}-0123456789`, "key.deepseek": `sk-film-${who}-not-a-real-key` }); }, who);
      await context.route(/\/ask-worker\.js/, (route) => route.fulfill({ contentType: "text/javascript", body: workerFor(model) }));
      page.on("pageerror", (e) => errors.push(`${who}: ${e.message}`));
      page.on("console", (line) => { if (line.type() === "error") errors.push(`${who}: ${line.text()}`); });
      await page.goto(BASE);
      return page;
    }
    const host = await enter("host", crowd[0], { viewport: SMALL, reducedMotion: "reduce" });
    for (const { prompt } of BEFORE) {
      await host.fill("#prompt", prompt);
      await host.press("#prompt", "Enter");
    }
    await until("the page as it is at the start", async () => (await history()).filter(({ t }) => t === "put").length === BEFORE.length, 60_000);
    say(`${BEFORE.length} pieces are live`);
    await host.context().close();
    const typist = await enter("typist", filmed, { viewport: SIZE }), others = new Map();
    for (const [i, { who }] of CHANGES.entries()) others.set(who, await enter(who, crowd[i % crowd.length], { viewport: SMALL, reducedMotion: "reduce" }));
    const everyone = [typist, ...others.values()];
    for (const [i, page] of everyone.entries()) await until(`the plate of ${i}`, () => inPiece(page, "dumplings", (root) => root.host.dataset.angle !== undefined), 40_000);
    for (const [i, text] of NOTES_BEFORE.entries()) {
      await inPiece([...others.values()][i], "guestbook", (root, text) => { root.querySelector("textarea").value = text; root.querySelector("button").click(); }, text);
      await until("the first notes", async () => (await notesOn(typist)).length === i + 1);
    }
    await typist.mouse.click(...await fieldOf(typist));
    await nap(2_500); // The site has calmed down, and nothing of the start is on its way any more.
    say(`${everyone.length} browser identities are here`);

    await stageOf(typist).evaluate(watchStage);
    await typist.evaluate(watchList);
    const camera = await typist.context().newCDPSession(typist), frames = [];
    camera.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
      camera.send("Page.screencastFrameAck", { sessionId }).catch(() => {}); // The last one may come after the end.
      frames.push({ at: metadata.timestamp * 1000, jpeg: Buffer.from(data, "base64") });
    });
    await camera.send("Page.startScreencast", { format: "jpeg", quality: 90, maxWidth: SIZE.width, maxHeight: SIZE.height, everyNthFrame: 1 });
    await until("the first picture", () => frames.length > 0);
    const start = Date.now();
    let typed = 0, late = 0;
    async function type() {
      for (const [i, due] of rhythm(SENTENCE, TYPING).entries()) {
        await nap(start + due - Date.now());
        late = Math.max(late, Date.now() - start - due);
        await typist.keyboard.type(SENTENCE[i]);
        typed++;
      }
      await nap(600);
      const sentAt = Date.now();
      await typist.keyboard.press("Enter");
      return sentAt;
    }
    async function change({ at, who, prompt }) {
      const page = others.get(who);
      await page.fill("#prompt", prompt);
      await nap(start + at - Date.now());
      await page.press("#prompt", "Enter");
    }
    const [sentAt] = await Promise.all([type(), ...CHANGES.map(change)]);
    await nap(start + LENGTH - Date.now());
    await camera.send("Page.stopScreencast");

    const watched = await stageOf(typist).evaluate(() => ({ rows: globalThis.filmRows, blurs: globalThis.filmBlurs, ticks: globalThis.filmTicks }));
    const past = await history(), seen = await typist.evaluate(() => globalThis.filmSeen);
    const notes = (await notesOn(typist)).map((text) => ({ text })), other = await notesOn(others.get("ada"));
    if (model.seen.unknown.length) errors.push(`the model was asked for something else: ${model.seen.unknown[0]}`);
    errors.push(...site.out.split("\n").filter((line) => /prompt failed|answer failed|Error/.test(line)));
    const verdicts = judge({ ...watched, seen, typed, sentence: SENTENCE, notes, other, history: past, changes: CHANGES, errors, sentAt, frames: frames.map(({ at }) => at) });
    writeFrames(dir, frames);
    writeFileSync(join(dir, "watched.json"), JSON.stringify({ start, sentAt, late, ...watched, seen, history: past }));
    writeFileSync(join(dir, "verdicts.json"), JSON.stringify(verdicts, null, 1));
    writeFileSync(join(dir, "cover.jpg"), evenly(frames, 30)[Math.round((COVER_AT / 1000) * 30)].jpeg);
    say(`a key came at most ${Math.round(late)} ms late, and the model was asked ${model.seen.requests} times`);
    for (const { name, ok, saw } of verdicts) say(`${ok ? "ok  " : "FAIL"} ${name} | ${saw}`);

    await Promise.all(everyone.map((page) => page.context().close()));
    const blank = await filmed.newPage();
    say(await writeWebp(dir, blank));
    return verdicts.every(({ ok }) => ok);
  } catch (e) {
    for (const [i, context] of contexts().entries()) await context.pages()[0]?.screenshot({ path: join(dir, `failed-${i}.png`), timeout: 5000 }).catch((why) => say(why.message));
    say(`pages: ${errors.join(" | ") || "no errors"}`);
    throw e;
  } finally {
    await Promise.all([filmed, ...crowd].map((browser) => browser.close()));
    site.app.kill("SIGKILL");
    if (process.env.FILM_LOG) writeFileSync(join(dir, "site.log"), site.out);
  }
}

const [first, second] = process.argv.slice(2), step = second ? first : "all", dir = second ?? first;
if (!dir || !["all", "record", "mp4"].includes(step)) { console.error("node tools/film.mjs [record|mp4] DIR"); process.exit(2); }
const fine = step === "mp4" || await record(dir);
if (step !== "record" && fine) say(await writeMp4(dir)); // There is no film of a run that failed.
process.exit(fine ? 0 : 1);
