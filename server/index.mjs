import { createServer } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzip } from "node:zlib";
import { promisify } from "node:util";
import { createAbsence } from "./absence.mjs";
import { buildOf } from "./build.mjs";
import { createFiles, packed, sendPacked, takesGzip } from "./files.mjs";
import { createWorld, MAX_PIECES } from "./world.mjs";
import { createKitchen, STOVE } from "./kitchen.mjs";
import { createShared } from "./shared.mjs";
import { createRunner } from "./runner.mjs";
import { createHistory } from "./history.mjs";
import { renderPage, TABLES, wordsFor } from "./language.mjs";
import { createLive, RECENT } from "./live.mjs";
import { sharedAt, tagsFor } from "./share.mjs";
import { createDemoCook } from "./cook-demo.mjs";
import { menuFor, PROVIDERS } from "./menu.mjs";
import { addressOf, createAddressMark, loadSalt, publicId } from "./identity.mjs";
import { createLimiter, createShares, PROMPT_PACE, STICKER_PACE } from "./limiter.mjs";
import { originsFor } from "./origins.mjs";
import { createHung } from "./hung.mjs";
import { createTabs } from "./tabs.mjs";
import { createTickets } from "./tickets.mjs";
import { createTrials } from "./trials.mjs";
import { createTranslator } from "./translate.mjs";
import { createFaults } from "./faults.mjs";
import { createReactions, waitFor } from "./reactions.mjs";
import { ANSWER_CHARS, createRemoteCooks } from "./remote-cook.mjs";
import { openPack } from "./sticker-disk.mjs";
import { createStudio } from "./sticker-studio.mjs";
import { NAME_CHARS } from "./stickers.mjs";
import { createAdmin, isAdminPath, readAdminKey } from "./admin.mjs";
import { createDesk } from "./desk.mjs";
import { openReports } from "./reports.mjs";
import { downIn } from "./takedown.mjs";
import { readJson, send } from "./http.mjs";
import { holdsKey, saysKey } from "../public/key-shape.js";
import { createDial, createWire } from "./wire.mjs";
import { REACTIONS } from "../public/reaction-set.js";
import { STUCK_MS } from "../public/ledger.js";
import { LIBS } from "../public/libs.js";
import { HOME, NAME, pageOf } from "../public/place.js";
import { ModelError } from "../public/provider-stream.js";
import { checkKey, createKeyCook } from "../tools/key-cook.mjs"; // For stickers, translations and the key check, until the players' browsers ask for those themselves, too.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const env = process.env;
const PORT = Number(env.PORT ?? 4747);
const LISTEN_HOST = env.LISTEN_HOST ?? "127.0.0.1"; // Not "HOST": some shells set that by themselves.
const adminKey = readAdminKey(env); // Before anything is read or written: a weak key stops the start.
let site; // Its origins and policies.
const LOG = env.EVENT_LOG ?? join(ROOT, "data", "events.jsonl");
const TICK_MS = 100;
const SAVE_MS = 1000;
const DATA = `${LOG}.shared.json`;

await mkdir(dirname(LOG), { recursive: true });
const events = existsSync(LOG) ? readFileSync(LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
if (events.some((e) => !(e.piece ?? e).page)) throw new Error(`${LOG} was written before the site had pages; start with a new event log`);
const world = createWorld({ history: events, onEvent: (e) => {
  appendFileSync(LOG, `${JSON.stringify(e)}\n`);
  history.add(e);
  data.apply(e);
  runner.apply(e);
}, isHere: (name) => page.isOpen(name) });
const history = createHistory(world.events);
const saved = existsSync(DATA) ? JSON.parse(readFileSync(DATA, "utf8")) : undefined;
if (Array.isArray(saved)) throw new Error(`${DATA} was written before shared data came back with its piece; move it away to start with empty data`);
if (saved?.rev > events.length) throw new Error(`${DATA} belongs to another event log, with more changes than ${LOG}; move it away to start with empty data`);
const data = createShared({ saved, down: downIn(events.slice(0, saved?.rev ?? 0)) });
// The page is saved at once and the data a moment later, so the data may have changes to catch up with.
for (const e of events.slice(saved?.rev)) data.apply(e);
const runner = createRunner({ data, quarantine: (jobId) => world.quarantine(jobId) });
for (const piece of Object.values(world.pieces)) runner.start(piece);
const salt = loadSalt(`${LOG}.salt`);
// Decided once, at startup. A model that fails is never replaced by the demo cook.
const demoCook = env.DEMO === "1" ? createDemoCook({ pace: Number(env.DEMO_PACE ?? 1) }) : null;
const MENU = JSON.stringify({ demo: Boolean(demoCook), providers: menuFor(PROVIDERS) }).replaceAll("<", "\\u003c");
const faults = createFaults({ pieces: () => world.pieces, authorOf: world.authorOf });
const trials = createTrials({ isHere: (author) => page.isHere(author) });
// The author's own browser asks the provider for each step of a prompt. The tickets for that are those of the tunnels, too.
const tabs = createTabs(), tickets = createTickets(), remote = createRemoteCooks({ tickets });
const kitchen = createKitchen({ world, absent: createAbsence({ remote, tabs }), burners: Number(env.BURNERS ?? STOVE.site), dryRun: runner.dryRun, faultsOf: faults.of, tryOut: trials.ask, pace: createShares(PROMPT_PACE) });
// At once, a whole page with its backdrop and effects; then one every two seconds.
const mayRestore = createLimiter({ perSecond: 0.5, burst: MAX_PIECES + 2 });
const mayRetry = createLimiter({ perSecond: 0.1, burst: 3 }); // It always thinks, which is slow and costs the most.
const mayReport = createLimiter({ perSecond: 0.2, burst: 10 });
// Reports of what should be taken down: a few for each person, and a ceiling for everyone together, because ids are free.
const mayFlag = createLimiter({ perSecond: 0.1, burst: 5 });
const siteMayFlag = createLimiter({ perSecond: 5, burst: 100 });
const mayCall = createLimiter({ perSecond: 10, burst: 20 });
// Every key check is a request to a provider: a few for each person, and a ceiling for everyone together.
const mayCheck = createLimiter({ perSecond: 0.2, burst: 6 });
const siteMayCheck = createLimiter({ perSecond: 5, burst: 50 });

const drawPace = createShares(STICKER_PACE);
const mayTranslate = createLimiter({ perSecond: 0.5, burst: 10 });
const translator = createTranslator({ history });
const { pack, save: saveUses } = openPack(LOG);
const packChanged = () => { list = null; }; // What sendPack keeps is out of date.
const studio = createStudio({ add(sticker) { pack.add(sticker); packChanged(); } });
const reactions = createReactions({ knows: (kind) => REACTIONS.has(kind) || pack.has(kind), used: pack.used, news: pack.news });
const PUBLIC = join(ROOT, "public"), BUILD = buildOf(PUBLIC, MENU);
const page = createLive({ build: BUILD, world, kitchen, data, history, visit: runner.visit, reactions, goneStickers: () => pack.down, askOf: remote.askOf, boot: randomUUID() });
const desk = createDesk({ world, kitchen, pack, data, reactions, reports: openReports(LOG), packChanged });
const admin = createAdmin({ key: adminKey, desk });
setInterval(() => {
  tickets.tick();
  remote.tick();
  page.tick();
}, TICK_MS);
const hung = createHung({ isLive: (run) => Object.values(world.pieces).some((p) => p.run === run), takeDown: world.quarantineScript });

// Shared data is written whole, at most once a second: a game changes it far too often for a log of every step.
let savedRev = data.rev;
function save() {
  if (savedRev === data.rev) return;
  writeFileSync(`${DATA}.tmp`, JSON.stringify({ rev: world.rev, ...data.save() }));
  renameSync(`${DATA}.tmp`, DATA);
  savedRev = data.rev;
}
setInterval(save, SAVE_MS);
setInterval(saveUses, SAVE_MS);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { runner.close(); save(); saveUses(); process.exit(0); });

const SEALED = "lib/sealed-tls-1.0.0/"; // See tls/build.sh.
const TYPES = { wasm: "application/wasm", html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8" };
const files = createFiles(PUBLIC, ["shell.js", "fx.js", "style.css", "i18n.js", "feed.js", "feed-list.js", "spots.js", "replay.js", "timeline.js", "pager.js", "keys.js", "key-shape.js", "own-key.js", "beware.js", "lead.js", "ledger.js", "held.js", "pace.js", "panel.js", "provider-stream.js", "provider-ask.js", "sealed-fetch.js", "ask-worker.js", "ask.js", "asking.js", "awake.js", "light-dismiss.js", "view.js", "shared-hub.js", "shared-link.js", "place.js", "places.js", "site.js", "stream.js", "upgrade.js", "incoming.js", "text-delta.js", "steady.js", "votes.js", "taken.js", "notes.js", "again.js", "broke.js", "translate.js", "down.js", "entered.js", "offers.js", "report.js", "trial.js", "trial-play.js", "online.js", "works.js", "share.js", "libs.js", "reactions.css", "reactions.js", "reaction-set.js", "reaction-own.js", "reaction-swarm.js", "reaction-sky.js", "stickers.css", "stickers.js", "sticker-film.js", "sticker-sheets.js", "sticker-order.js", `${SEALED}tls.js`, `${SEALED}tls_bg.wasm`, ...Object.values(LIBS).flat().map((file) => `lib/${file}`)]);
const IMPORTS = files.imports(), PAGE = files.addressed(readFileSync(join(PUBLIC, "index.html"), "utf8")).replace("__IMPORTS__", () => IMPORTS);
// The list of addresses is the only script that may be written into the page itself.
const MAY_RUN = `; script-src 'self' 'sha256-${createHash("sha256").update(IMPORTS).digest("base64")}';`;
const STAGE_PARTS = ["lib/meriyah-7.4.7/meriyah.umd.min.js", "stage-pulse.js", "key-shape.js", "stage-doors.js", "stage-guard.js", "stage-stay.js", "place.js", "piece-scope.js", "shared-hub.js", "stage-turns.js", "stage-links.js", "stage-libs.js", "stage-slots.js", "stage-smash.js", "stage-glide.js", "stage-skin.js", "stage-morph.js", "stage-keep.js", "stage-handover.js"]; // Inlined, because the stage may not load anything.
const TRIAL_PARTS = ["lib/meriyah-7.4.7/meriyah.umd.min.js", "stage-pulse.js", "stage-doors.js", "piece-scope.js", "stage-skin.js", "stage-keep.js", "stage-libs.js", "trial-clock.js", "trial-shared.js", "trial-play.js"];
function inlined(...names) {
  const [html, ...parts] = names.map((name) => readFileSync(join(PUBLIC, name), "utf8"));
  return packed(html.replace("/* __PARTS__ */", () => parts.join("\n")));
}
const FRAMES = { "/stage": inlined("stage.html", ...STAGE_PARTS), "/trial": inlined("trial.html", ...TRIAL_PARTS) };
const STAGE_SCRIPTS = Object.values(FRAMES).flatMap(({ text }) => [...text.toString().matchAll(/<script(?: type="module")?>([\s\S]*?)<\/script>/g)].map(([, code]) => createHash("sha256").update(code).digest("base64")));
// JSON writes a character with up to six, and after a break an answer may come all at once.
const MAX_BODY = { "/shared": 100_000, "/call": 16_000, "/tried": 16_000, "/answer": ANSWER_CHARS.write * 6 + 1_000 }, MAX_OTHER_BODY = 4_000, MAX_REQUESTS = 40;

const REPORTED = { ok: 200, report: 400, unknown: 404, down: 410, fast: 429 };
const UNREAD = { rev: 404, down: 410 }; // Why the prompt of a change cannot be translated.
const REFUSED = { "own-pages": 409, "pages-fast": 429, "site-full": 503, "server-full": 503, "own-prompts": 429, "network-busy": 429, "day-full": 429 }; // See server/pages.mjs.
const UNSENT = { ...REFUSED, fast: 429 }; // What the kitchen may say of a prompt instead of taking it.
const TAKEN = { taken: 409, gone: 410, bad: 400 }; // Why a tab does not get the question it came for.
const BROUGHT = { ok: 200, gap: 409, gone: 410, bad: 400 }; // What became of a part of an answer.
const RESTORED = { ok: 200, author: 403, rev: 404, live: 409, down: 410, fast: 429, ...REFUSED };

const zip = promisify(gzip);
async function sendBig(req, res, body) {
  const text = JSON.stringify(body);
  if (!takesGzip(req)) return res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(text);
  res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", "content-encoding": "gzip" }).end(await zip(text, { level: 4 }));
}

// Draws a sticker while its maker waits: the answer is a line of JSON for each step. It goes on if they leave, because it is paid for.
function drawSticker(res, author, { prompt, cook }) {
  let open = true;
  const early = []; // What is told before it is known that there will be a sticker.
  const tell = (line) => { if (!open) return; if (res.headersSent) res.write(`${JSON.stringify(line)}\n`); else early.push(line); };
  const end = studio.make({ author, prompt, cook, tell });
  if (end === "busy") return send(res, 409, { error: "busy" });
  if (end === "full") return send(res, 503, { error: "full" });
  res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
  early.forEach(tell);
  res.on("close", () => { open = false; });
  return end.then(() => { if (open) res.end(); });
}

// The pack is the same for everyone and changes with every throw, so it is written at most once in two seconds, and when a sticker comes or goes.
const LIST_MS = 2000, KEPT = "private, no-cache";
let list = null; // { at, text, small }
function sendPack(req, res) {
  if (!list || Date.now() - list.at > LIST_MS) {
    const text = JSON.stringify(pack.list());
    list = { at: Date.now(), text, small: zip(text) };
  }
  return sendMade(req, res, list.text, list.small, "no-store");
}
async function sendMade(req, res, text, small, cache) {
  const zipped = takesGzip(req);
  res.writeHead(200, { "content-type": "application/json", vary: "accept-encoding", "cache-control": cache, ...(zipped && { "content-encoding": "gzip" }) }).end(zipped ? await small : text);
}

// The list in a JSON text, or null.
function listFrom(text) {
  try {
    const list = JSON.parse(text);
    return Array.isArray(list) ? list : null;
  } catch {
    return null;
  }
}

const isBehindProxy = env.TRUST_CLIENT_IP === "1", markOf = createAddressMark();

// The cook for one prompt, or the code of what is wrong with the order. The demo asks nobody.
function promptCook(author, { provider, model }) {
  if (demoCook) return { cook: demoCook };
  try {
    return { cook: remote.cookFor({ author, provider, model }) };
  } catch {
    return { error: "model" };
  }
}

const TAKES_KEY = new Set(["/sticker", "/translate", "/key"]); // Until the players' browsers ask for these themselves, too.
// The same for a sticker or a translation, which still come with a key.
function cookFor({ provider, model, apiKey }) {
  if (demoCook) return { cook: demoCook };
  try {
    return { cook: createKeyCook({ provider, model, apiKey }) };
  } catch (err) {
    return { error: err instanceof ModelError ? "key" : "model" };
  }
}

async function handle(req, res) {
  const url = new URL(req.url, site.shell);
  if (isAdminPath(url.pathname)) return admin(req, res, url, site);
  const me = String(url.searchParams.get("me") ?? "").slice(0, 40);
  const pageAsked = url.searchParams.get("page") ?? HOME;
  const viewer = me && publicId(salt, me); // The private id goes no further than this line.
  if (req.method === "POST") {
    if (req.headers.origin !== site.shell) return send(res, 403, { error: "origin" });
    if (!viewer) return send(res, 400, { error: "me" });
    const body = await readJson(req, MAX_BODY[url.pathname] ?? MAX_OTHER_BODY).catch(() => null);
    if (!body) return send(res, 400, { error: "body" });
    // From a page that is older than this server. Its key is not used, kept or written down.
    if (Object.hasOwn(body, "apiKey") && !TAKES_KEY.has(url.pathname)) return send(res, 400, { error: "old" });
    const address = markOf(addressOf(req, isBehindProxy)); // Nothing but this mark goes further.
    // A key belongs in `apiKey`. In any other place it is a mistake or a trick, and others would read it. Shared data is looked at one by one,
    // in shared.mjs. What a trial saw comes from a piece alone, and an answer from the model: nobody can type there.
    const { apiKey: _, ops: __, result: ___, ...said } = body;
    if (url.pathname !== "/answer" && saysKey(said)) return send(res, 400, { error: "secret" });
    if (url.pathname === "/prompt" && Object.hasOwn(body, "again")) {
      const { cook, error } = promptCook(viewer, body);
      if (error) return send(res, 400, { error });
      if (!mayRetry(viewer)) return send(res, 429, { error: "fast" });
      const id = kitchen.retry(viewer, body.again, cook, address);
      if (id === "gone") return send(res, 410, { error: "gone" });
      if (Object.hasOwn(UNSENT, id)) return send(res, UNSENT[id], { error: id });
      return id ? send(res, 202, { id }) : send(res, 503, { error: "full" });
    }
    if (url.pathname === "/prompt") {
      const prompt = String(body.prompt ?? "").trim().slice(0, 280);
      if (!prompt) return send(res, 400, { error: "empty" });
      const page = body.page ?? HOME;
      if (typeof page !== "string" || !NAME.test(page)) return send(res, 400, { error: "page" });
      const { cook, error } = promptCook(viewer, body);
      if (error) return send(res, 400, { error });
      const no = kitchen.refusal({ author: viewer, address }, page);
      if (no) return send(res, REFUSED[no], { error: no });
      const id = kitchen.submit(prompt, viewer, cook, page, null, address);
      if (Object.hasOwn(UNSENT, id)) return send(res, UNSENT[id], { error: id });
      return id ? send(res, 202, { id }) : send(res, 503, { error: "full" });
    }
    // A tab of the author comes for a question. The number 0, which no question has, says that somebody is there again. Any other may come
    // from a hidden page whose tunnel broke, and must bring back nobody's prompt.
    if (url.pathname === "/take") {
      const { id, n, tab } = body;
      if (n === 0 && kitchen.back(viewer, id)) return send(res, 202, {}); // It is in line, and its next question comes with the news.
      const { is, ...asked } = remote.take(viewer, { id, n, tab });
      return is === "ok" ? sendBig(req, res, asked) : send(res, TAKEN[is], { error: is });
    }
    if (url.pathname === "/answer") {
      const { is, at } = tickets.answer(viewer, body);
      return send(res, BROUGHT[is], { at });
    }
    if (url.pathname === "/sticker") {
      const prompt = String(body.prompt ?? "").trim().slice(0, NAME_CHARS);
      if (!prompt) return send(res, 400, { error: "empty" });
      const { cook, error } = cookFor(body);
      if (error) return send(res, 400, { error });
      const tooFast = drawPace({ author: viewer, address });
      return tooFast ? send(res, 429, { error: tooFast }) : drawSticker(res, viewer, { prompt, cook });
    }
    if (url.pathname === "/translate") {
      const { rev, lang } = body, found = translator.look(rev); // A change by its number. Whatever text is sent along is not looked at.
      if (typeof lang !== "string" || !Object.hasOwn(TABLES, lang)) return send(res, 400, { error: "lang" });
      if (found !== "ok") return send(res, UNREAD[found], { error: found });
      const { cook, error } = cookFor(body);
      if (error) return send(res, 400, { error });
      if (!mayTranslate(viewer)) return send(res, 429, { error: "fast" });
      const answer = await translator.translate({ rev, lang, cook });
      return send(res, answer.error ? UNREAD[answer.error] : 200, answer);
    }
    if (url.pathname === "/key" && !demoCook) {
      if (!Object.hasOwn(PROVIDERS, body.provider)) return send(res, 400, { error: "model" });
      if (!mayCheck(viewer) || !siteMayCheck("everyone")) return send(res, 429, { error: "fast" });
      const { valid, kind } = await checkKey({ provider: body.provider, apiKey: body.apiKey });
      return send(res, 200, { valid, kind });
    }
    if (url.pathname === "/vote") return send(res, world.vote(body.page, viewer, body.side) ? 200 : 409, {});
    if (url.pathname === "/restore") {
      const { rev, page } = body;
      if (page !== undefined && (typeof page !== "string" || !NAME.test(page))) return send(res, 400, { error: "page" });
      const result = !Number.isInteger(rev) ? "rev" : mayRestore(viewer) ? world.restore(viewer, rev, page, kitchen.refusal, address) : "fast";
      return send(res, RESTORED[result], result === "ok" ? {} : { error: result });
    }
    if (url.pathname === "/report") {
      const result = mayFlag(viewer) && siteMayFlag("everyone") ? desk.report(viewer, body) : "fast";
      return send(res, REPORTED[result], result === "ok" ? {} : { error: result });
    }
    if (url.pathname === "/crash") {
      const { run, tab, ms } = body;
      // Told by the page after the one that hung. If that one was gone at once, it crashed or was closed, and nothing hung.
      if (tab !== undefined && tabs.stoodFor(viewer, tab, ms) < STUCK_MS) return send(res, 200, {});
      hung.vote(viewer, run);
      return send(res, 200, {});
    }
    if (url.pathname === "/tried") return send(res, trials.answer(viewer, body.id, body.result) ? 200 : 410, {});
    // What a script threw in its author's browser.
    if (url.pathname === "/broke") return mayReport(viewer) ? send(res, faults.add(viewer, body.run, body.error) ? 200 : 409, {}) : send(res, 429, { error: "fast" });
    if (url.pathname === "/react") return reactions.add(viewer, body) === null ? send(res, 400, { error: "react" }) : send(res, 200, { wait: waitFor(page.count) });
    if (url.pathname === "/shared") {
      if (!Array.isArray(body.ops) || body.ops.length > MAX_REQUESTS) return send(res, 400, { error: "ops" });
      const answers = body.ops.map((op) => (Object.hasOwn(world.pieces, op?.[0]) ? data.write(viewer, op) : "no such piece"));
      return send(res, 200, { answers });
    }
    if (url.pathname === "/call") {
      const args = listFrom(body.args);
      if (typeof body.piece !== "string" || typeof body.name !== "string" || !args) return send(res, 400, { error: "call" });
      if (saysKey(args)) return send(res, 400, { error: "secret" });
      if (!mayCall(viewer)) return send(res, 200, { error: "too fast" });
      const { ok, value, error } = await runner.call(body.piece, body.name, args, viewer); // Not its "detail", which quotes the server code's own errors.
      return send(res, 200, ok ? { ok, value } : { error });
    }
    return send(res, 404, {});
  }
  if (!NAME.test(pageAsked) || holdsKey(pageAsked)) return send(res, 400, { error: "page" });
  if (url.pathname === "/events") {
    const small = takesGzip(req);
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", vary: "accept-encoding", ...(small && { "content-encoding": "gzip" }) });
    if (viewer) for (const leave of [tabs.open(viewer, String(url.searchParams.get("tab") ?? "").slice(0, 40)), hung.open(viewer)]) res.on("close", leave);
    return page.join(res, viewer, pageAsked, small);
  }
  // Asked for when a browser's language changes while the page is open.
  if (url.pathname === "/words") {
    return res.writeHead(200, { "content-type": "application/json", vary: "accept-language", "cache-control": "no-cache" }).end(JSON.stringify(wordsFor(req.headers["accept-language"])));
  }
  if (url.pathname === "/history") {
    const before = url.searchParams.get("before");
    if (before === null) return sendBig(req, res, history.rows);
    const end = Number(before) - 1;
    return Number.isInteger(end) && end >= 0 ? sendBig(req, res, history.rows.slice(Math.max(0, end - RECENT), end)) : send(res, 400, { error: "before" });
  }
  if (url.pathname === "/at") {
    const from = url.searchParams.get("from");
    const pieces = history.page(Number(url.searchParams.get("rev") ?? NaN), pageAsked, from === null ? null : Number(from));
    return pieces ? sendBig(req, res, pieces) : send(res, 400, { error: "rev" });
  }
  if (url.pathname === "/stickers") return sendPack(req, res);
  // Only data, never an SVG: opened by itself, that would be a page of this origin.
  // What an id stands for never changes, so it could be kept for a year, but then a proxy or a browser would go on handing out what was
  // taken down. So only the visitor's own browser may keep it, and has to ask each time. That costs a request with an empty answer
  // for each sticker someone sees again.
  if (url.pathname.startsWith("/sticker/")) {
    const id = url.pathname.slice("/sticker/".length), one = pack.art(id), etag = `"${id}"`;
    if (!one) return send(res, 404, { error: "gone" }, { "cache-control": "no-store" });
    res.setHeader("etag", etag);
    if (req.headers["if-none-match"]?.replace(/^W\//, "") === etag) return res.writeHead(304, { "cache-control": KEPT, vary: "accept-encoding" }).end();
    return sendMade(req, res, one.text, one.gz, KEPT);
  }
  if (url.pathname === "/mine") return viewer ? sendBig(req, res, history.works(viewer)) : send(res, 400, { error: "me" });
  if (url.pathname === "/draft") {
    const draft = viewer && trials.draftFor(viewer, url.searchParams.get("id"));
    return draft ? sendBig(req, res, draft) : send(res, 410, { error: "gone" });
  }
  if (Object.hasOwn(FRAMES, url.pathname)) return sendPacked(req, res, FRAMES[url.pathname], { "content-type": TYPES.html, "content-security-policy": site.stagePolicy });
  const shared = sharedAt(url.pathname, history.rows);
  if (!shared && !pageOf(url.pathname)) {
    const name = url.pathname.slice(1), file = files.get(name);
    if (!file) return send(res, 404, {});
    // A library's path holds its version, so what is there never changes.
    return sendPacked(req, res, file, { keep: name.startsWith("lib/") || url.searchParams.get("v") === file.hash, "content-type": TYPES[name.split(".").pop()], "content-security-policy": name === "ask-worker.js" ? site.workerPolicy : site.shellPolicy });
  }
  const words = wordsFor(req.headers["accept-language"]);
  // The tags go in last: they hold the crowd's words, in which nothing may be filled in.
  // No cache may keep the page: an old copy would never have the version its stream names, and would load itself again and again.
  res.writeHead(200, { "content-type": TYPES.html, "content-security-policy": site.shellPolicy + MAY_RUN, vary: "accept-language", "cache-control": "no-store" }).end(renderPage(PAGE, words).replace("__STAGE__", () => site.stage).replace("__VERSION__", () => BUILD).replace("__MENU__", () => MENU)
    .replace("__SHARED__", () => JSON.stringify(shared)).replace("__TAGS__", () => tagsFor(shared, history.rows, words, `${site.shell}${url.pathname}`)));
}

// Sealed bytes from a player's browser to its provider.
const wire = createWire({ tickets, origin: () => site.shell, addressOf: (req) => markOf(addressOf(req, isBehindProxy)), dial: createDial(env.EGRESS) });
const server = createServer((req, res) => handle(req, res).catch((err) => {
  console.error(err);
  if (!res.headersSent) send(res, 500, {});
})).listen(PORT, LISTEN_HOST, () => {
  site = originsFor(env, server.address().port, STAGE_SCRIPTS);
  console.log(`${site.shell} (${demoCook ? "demo cook" : "players bring their own keys"})`);
});
server.on("upgrade", wire.upgrade);
