import { createAgain } from "./again.js";
import { createAsk } from "./ask.js";
import { createAsking } from "./asking.js";
import { createAwake } from "./awake.js";
import { createBeware } from "./beware.js";
import { createBroke } from "./broke.js";
import { createDown } from "./down.js";
import { createEntered } from "./entered.js";
import { createFeed } from "./feed.js";
import { createFx } from "./fx.js";
import { createWords, translatePage } from "./i18n.js";
import { HOME, NAME, nameOf, pageOf, pathOf, THEME } from "./place.js";
import { createPlaces } from "./places.js";
import { createKeys } from "./keys.js";
import { withoutKeys } from "./key-shape.js";
import { createHeld, createHeldNote } from "./held.js";
import { createLead } from "./lead.js";
import { createLedger, STUCK_MS } from "./ledger.js";
import { createLibrary } from "./libs.js";
import { createNotes } from "./notes.js";
import { createOffers } from "./offers.js";
import { createOnline } from "./online.js";
import { createWatch } from "./own-key.js";
import { createPace } from "./pace.js";
import { createPanel } from "./panel.js";
import { createReactions } from "./reactions.js";
import { createSky } from "./reaction-sky.js";
import { createSheets } from "./sticker-sheets.js";
import { createStickers } from "./stickers.js";
import { createReplay } from "./replay.js";
import { createReport } from "./report.js";
import { createShare } from "./share.js";
import { createSteady } from "./steady.js";
import { snapshot } from "./shared-hub.js";
import { createLink } from "./shared-link.js";
import { createSite } from "./site.js";
import { createSpots } from "./spots.js";
import { createTaken } from "./taken.js";
import { fitView } from "./view.js";
import { createTranslations } from "./translate.js";
import { trialsFor } from "./trial.js";
import { createUpgrade } from "./upgrade.js";
import { createVotes } from "./votes.js";
import { createWorks } from "./works.js";

const $ = (id) => document.getElementById(id);
const words = createWords(JSON.parse($("words").textContent));
const { t } = words;
const menu = JSON.parse($("menu").textContent);

const STAGE = document.querySelector("meta[name=stage]").content;
const me = (localStorage.me ??= crypto.randomUUID());
// Every request with a body goes through here. A key may leave as `apiKey` and in no other way: whatever else is sent, others can read.
// What a trial saw comes from a hidden frame and an answer from the model, where nobody can type.
async function post(path, body) {
  const { apiKey: _, ...said } = body;
  if (path !== "/tried" && path !== "/answer" && watch.stops(said)) {
    beware.show();
    return Response.json({ error: "secret" }, { status: 400 });
  }
  return fetch(`${path}?me=${me}`, { method: "POST", body: JSON.stringify(body) });
}
async function getJson(path, signal) {
  const res = await fetch(path, { signal });
  if (!res.ok) throw new Error(`${path} answered ${res.status}`);
  return res.json();
}
const LOOK_MS = 500, MY_JOBS = 300;

let myJobs = new Set(JSON.parse(localStorage.jobs ?? "[]")); // My stickers' ids are among them.
function remember(id) {
  myJobs = new Set([...myJobs, id].slice(-MY_JOBS));
  localStorage.jobs = JSON.stringify([...myJobs]);
}
const isMine = (row) => myJobs.has(row.job);
const passOnError = createBroke({ isMine: (id) => myJobs.has(id), post: (news) => post("/broke", news) });

fitView(document.documentElement);
const fx = createFx($("fx"));
const spots = createSpots($("spots"), { isMine, t });
const fitNotes = createNotes($);
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const report = createReport({ $, words, point: spots.point, post: (body) => post("/report", body), things: () => (replay.view ? [...replay.view.pieces, ...replay.view.after] : site.shown.pieces)
  .filter((p) => p.jobId && ok(p)).toSorted((a, b) => b.rev - a.rev).map(({ jobId, prompt, name, box }) => ({ kind: "job", id: jobId, text: prompt, name, box })) });
const sky = createSky($("reactions"), { number: words.number, sheets: createSheets({ load: (id) => getJson(`/sticker/${id}`) }) });
const reactions = createReactions({ $, onDraw: fitNotes, storage: localStorage, sky, page: () => site.page, post: async (body) => {
  const res = await post("/react", body);
  if (!res.ok) throw new Error(`/react answered ${res.status}`);
  return res.json();
}, onPick: () => stickers.drawPicked(), onThrow: () => stickers.hide(), onClose: () => stickers.hide() });

let frame, ready = false, lastBeat = 0, running = null; // { job, run } of the turn that is on: the version on screen, and the job its script is from
let stageNo = Math.floor(Math.random() * 1e9); // Random, so a reload or a second tab does not meet a stuck process.
let sheetNo = 0;
let seal; // What the stage puts on all it says. A piece on it does not know it, so it cannot say that another one hung.
let scripts = []; // [job id, run] of what runs on the stage, the last started last, as it said when it drew the last sheet.
let stagePage = null; // The page whose shared data the stage has.
const pace = createPace();
let playsAt = 0, resting; // When the stage may start to play, and the timer until then.
let touched = false; // The visitor clicked or pressed a key on this stage.
let getsKeyboard = false; // It was in the stage before this one. A frame keeps it only once its page is there.
let from = null; // Where on the screen the page being visited opens from.
const held = createHeld({ storage: localStorage }), ledger = createLedger({ storage: localStorage, session: sessionStorage });
let careful = false; // Something hung and nobody knows what, so on this stage every script waits for its turn, also for each frame.
let drawn = new Set(); // The jobs this stage has drawn something of.

// What the keeper takes down leaves everything this browser holds, at once.
const down = createDown({ load: () => getJson("/history"), onChange(news) {
  const { went } = news;
  spots.clear();
  report.drop(went);
  for (const holder of [offers, feed, replay, taken, works, again]) holder.forget(news);
  if (went.has(burnt?.id)) setBurnt(null);
  mine = mine.filter((j) => !went.has(j.id));
  drawMine();
  // A script may have left something outside its own piece, so only a new stage is surely without it.
  if ([...went].some((job) => drawn.has(job))) openStage();
} });
const ok = (p) => !held.has(p.run) && !down.has(p.jobId);
const steady = createSteady({ ok });
let repaint = null; // A piece on screen is due for its newest version then.

const NOTHING = { page: null, enter: null, past: false, pieces: [], after: [], changed: [], split: 50, duels: [], previews: [] };
const tellStage = (message) => frame.contentWindow.postMessage(message, "*");

const openLibrary = createLibrary(async (path) => {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path} answered ${res.status}`);
  return res.text();
});
async function lend(name) {
  const asker = frame, message = await openLibrary(name);
  if (asker === frame) tellStage(message);
}

function parsed(json) {
  try { return JSON.parse(json); } catch { return json; }
}
// For the scripts on the stage. A refusal of the whole request is thrown as the reason they get, in the words of server/shared.mjs.
async function askData(path, body) {
  const res = await post(path, body);
  if (!res.ok) throw new Error(res.status === 429 ? "too fast" : `${path} answered ${res.status}`);
  return res.json();
}
const link = createLink({
  answer: (answers) => tellStage({ answers }),
  post: async (ops) => (await askData("/shared", { ops })).answers,
  call: (request) => askData("/call", request),
  isSecret(piece, key, json) {
    const found = watch.stops([key, parsed(json)], piece);
    if (found) beware.show();
    return found;
  },
});

// A place for the crowd's code, on an origin that was never used before.
function newFrame(path) {
  const it = document.createElement("iframe");
  it.sandbox = "allow-scripts";
  it.title = t("title");
  it.src = `${STAGE.replace("{n}", stageNo++)}${path}`;
  return it;
}
function openStage(wait = 0) {
  ready = false; setRunning(null); lastBeat = performance.now();
  clearTimeout(resting);
  playsAt = lastBeat + wait;
  touched = getsKeyboard = false;
  scripts = [];
  seal = undefined;
  stagePage = null;
  drawn = new Set();
  entered.clear();
  link.reset();
  frame = newFrame("/stage");
  // A stage loads once. Another page in its place may come without the guard of stage-guard.js.
  let loads = 0;
  const mine = frame;
  mine.onload = () => { if (++loads > 1 && mine === frame) stageLeft(); };
  $("stage").replaceChildren(frame);
}
// A piece has asked for a new stage after a click, or the page has left although stage-stay.js keeps it from that. Which piece
// did that cannot be proved, so none is to blame.
function stageLeft() {
  const hadKeyboard = document.activeElement === frame;
  openStage(pace.waitAfter(touched));
  getsKeyboard = hadKeyboard;
}
// The stage is there. Until this it has nobody's code.
function play() {
  ready = true;
  pace.begins();
  paint();
}

const entered = createEntered({ page: globalThis, document, frame: () => frame, show: (on) => $("stage").classList.toggle("entered", on) });
const lead = createLead({ page: globalThis, frame: () => frame, tell: tellStage });
$("skip").onclick = () => $(replay.open ? "seek" : "prompt").focus();

const tryMine = trialsFor({ newFrame, post, lend: openLibrary, draftAt: (id) => `/draft?me=${me}&id=${id}` });
// What sends a request with the player's own key, once there is one.
const order = () => (menu.demo ? {} : keys.order()), askKey = (how) => panel.open({ wait: true, ...how });
const offers = createOffers({ flag: report.flag, translator: () => createTranslations({ words, order, askKey, post: (body) => post("/translate", body) }) });
const replay = createReplay({ $, here: () => site.page, words, getJson, translation: offers.below, onView: paint, onSplit: () => { if (ready) tellStage({ split: replay.view.split }); } });

function paint() {
  const { view } = replay, { page, pieces, rooms, state } = site.shown;
  $("ask").hidden = $("duels").hidden = replay.open;
  reactions.rest(replay.open);
  $("fx").classList.toggle("off", replay.open);
  $("replay").textContent = t(replay.open ? "back" : "replay");
  $("replay").classList.toggle("hot", replay.open);
  const isThing = ({ name }) => name !== THEME;
  $("hello").hidden = view ? [...view.pieces, ...view.after].some(isThing) : pieces.some(isThing) || state.previews.length > 0;
  $("hello").textContent = t(page === HOME ? "hello" : "page-empty");
  if (!ready || (!page && !view)) return;
  const now = view ? null : steady(page, pieces);
  clearTimeout(repaint);
  if (now && now.wait !== null) repaint = setTimeout(paint, now.wait);
  const sheet = view
    ? { ...NOTHING, ...view, past: true, pieces: view.pieces.filter(ok), after: view.after.filter(ok) }
    : { ...NOTHING, page, pieces: now.pieces, duels: state.duels, previews: state.previews };
  const numbered = { ...sheet, no: ++sheetNo, careful };
  heldNote.show(view ? [] : pieces);
  drawn = new Set([...drawn, ...[...sheet.pieces, ...sheet.after].map((p) => p.jobId), ...sheet.previews.map((p) => p.id)]);
  // The first sheet of a page brings its shared data along: the scripts of two pages must not see each other's.
  const first = !view && stagePage !== page;
  tellStage(first ? { ...numbered, enter: from, shared: snapshot(rooms) } : numbered);
  if (first) { stagePage = page; from = null; }
}

function setRunning(next) {
  if (next) ledger.begin(next.run); else if (running) ledger.end();
  running = next;
}

// The script that started last. The list comes from the stage, where the crowd's code runs, so it may be anything.
function newestScript() {
  const last = Array.isArray(scripts) ? scripts.at(-1) : null;
  return Array.isArray(last) && typeof last[1] === "string" ? last[1] : undefined;
}

addEventListener("message", ({ source, data }) => {
  if (source !== frame.contentWindow || !data) return;
  if (data.ready) seal ??= data.seal; // Until then it has nobody's code.
  if (data.seal !== seal) return;
  lastBeat = performance.now();
  if (data.ready && !ready) {
    if (getsKeyboard) frame.focus();
    const wait = playsAt - lastBeat;
    if (wait > 0) resting = setTimeout(play, wait); else play();
  }
  if (data.touched && navigator.userActivation.isActive) touched = true;
  if (data.again && touched) { stageLeft(); return; } // "Play again" in a piece. The next one needs another click.
  if (data.secret) beware.show();
  if (data.before) lead.asked(data.before);
  if (data.drawn) { scripts = data.scripts; tellLedger(); }
  if (data.running) { setRunning({ job: data.running, run: data.script }); tellStage({ go: running.job }); } // Written down first: after the go it may be too late.
  if (data.ran === running?.job) setRunning(null);
  if (typeof data.stuck === "string" && !held.has(data.stuck)) { blame(data.stuck); paint(); } // It ended by itself, see stage-pulse.js. The others go on.
  // Nothing on a replayed page may write to the live data, whatever its code sends.
  if (data.shared && !replay.view) link.take(data.shared);
  if (data.lib) lend(data.lib);
  if (data.broke && !replay.open) passOnError(data.broke);
  // The stage checks that there was a click. It is the crowd's ground, so this checks again with the browser.
  if (data.visit && !replay.open && NAME.test(data.visit) && navigator.userActivation.isActive) visit(data.visit, { at: placeOf(data.at) });
});

// For what stage-pulse.js cannot end. Where the stage has a process of its own, this page goes on: it drops the stage and opens a new one.
// Where it has none, this page stands still as well, and the one that is loaded after it reads what ledger.js has kept.
// Only a script whose turn it was is to blame, for everyone. If there was none, the next stage gives turns for everything. Should that hang
// outside of a turn, too, the script that started last is held back in this browser alone, so that it comes to an end.
let lastLook = performance.now();
setInterval(() => {
  const now = performance.now(), slept = now - lastLook > 3 * LOOK_MS; // This page itself was busy or asleep, and what the stage has said meanwhile is not read yet.
  lastLook = now;
  ledger.alive();
  if (document.hidden || slept) { lastBeat = now; return; }
  if (now - lastBeat >= STUCK_MS) dropStage();
}, LOOK_MS);
function blame(run, more) { held.add(run); post("/crash", { run, ...more }); }
function dropStage() {
  if (ready) { // A stage that never got ready ran nobody's code.
    if (running) blame(running.run); else unexplained(careful, newestScript());
  }
  openStage();
}
function unexplained(wasCareful, newest) {
  if (wasCareful && typeof newest === "string") held.add(newest);
  careful = true;
}
function tellLedger() { ledger.stage({ careful, newest: newestScript() }); }
document.addEventListener("visibilitychange", () => { lastBeat = performance.now(); ledger.show(!document.hidden); });
addEventListener("pagehide", () => ledger.leave());
addEventListener("pageshow", ({ persisted }) => { if (persisted) ledger.show(!document.hidden); });

// The key is read from storage only in keys.js, and goes only to ask-worker.js. Until everything is asked there, it also goes to /prompt,
// /sticker, /translate and /key. The stage never hears of it.
const keys = createKeys({ providers: menu.providers, storage: localStorage });
const watch = createWatch({ keys: keys.all });
// `menu.sealed`: this browser asks the model itself. The server does not say so yet. Once it does, the other way goes, and this name with it.
const { ask, check: checkHere } = createAsk({ keyOf: keys.of, post });
const awake = createAwake({ document, wakeLock: navigator.wakeLock });
const asking = createAsking({ ask, post, tab: ledger.id, storage: localStorage, document, onLost: giveBackLost, onBusy(is) {
  awake.keep(is);
  $("answering").hidden = !is;
  fitNotes();
} });
const chosen = () => (menu.demo ? {} : menu.sealed ? keys.chosen() : keys.order());
const panel = createPanel({ $, words, providers: menu.providers, keys, onReady: () => $("ask").requestSubmit(), async check(provider, apiKey) {
  if (menu.sealed) return checkHere(provider, apiKey);
  try {
    const res = await post("/key", { provider, apiKey });
    return res.ok ? await res.json() : { valid: false, kind: res.status === 429 ? "rate" : "other" };
  } catch {
    return { valid: false, kind: "other" };
  }
} });
$("model").hidden = $("beware-key").hidden = menu.demo; // The demo cook needs neither a model nor a key.
const beware = createBeware({ $, openPanel: () => panel.open(), report: () => $("flag").onclick(), onClose: () => tellStage({ calm: true }) });
const stickers = createStickers({ $, words, calm, load: getJson, post: (body) => post("/sticker", body), reactions: () => reactions,
  order, askKey, mine: { has: (id) => myJobs.has(id), add: remember }, report: (thing) => report.open([thing]),
  onGone(ids) { ids.forEach((id) => { reactions.drop(id); sky.drop(id); }); report.drop(ids); } });

// My last prompt that came to nothing. It stays until it is clicked or another prompt goes out.
const KEY_TROUBLE = { "why-model-key": "key-bad", "why-model-balance": "key-empty" };
const told = new Set();
let burnt = null; // { prompt, word, usd, id }; no id if the prompt never became a job

function drawBurnt() {
  $("burnt").hidden = !burnt;
  if (!burnt) return;
  const parts = [["b", t(burnt.word)], ["span", burnt.prompt], ["i", t(KEY_TROUBLE[burnt.word] ? "key-change" : "reuse")],
    ...(typeof burnt.usd === "number" ? [["small", t("cost", { usd: words.dollars(burnt.usd) })]] : [])].map(([tag, text]) => {
    const el = document.createElement(tag);
    el.textContent = text;
    return el;
  });
  parts[1].dir = "auto";
  $("burnt").replaceChildren(...parts);
}
function setBurnt(next) { burnt = next; drawBurnt(); fitNotes(); }

// Puts a prompt back to be sent again, unless the next one is already being typed.
function giveBack(prompt) {
  if ($("prompt").value) return false;
  $("prompt").value = prompt;
  return true;
}

// A new start of the server knows nothing of what was being made. The newest prompt goes back into the field, the others wait behind the note.
let lost = [];
function giveBackLost(prompts) {
  lost = [...prompts, ...lost];
  nextLost();
}
function nextLost() {
  if (burnt || !lost.length) return;
  const prompt = lost.at(-1);
  lost = lost.slice(0, -1);
  giveBack(prompt);
  setBurnt({ prompt, word: "restarted" });
}

$("burnt").onclick = () => {
  const { prompt, word } = burnt;
  setBurnt(null);
  if (KEY_TROUBLE[word]) panel.open({ wait: giveBack(prompt), word: KEY_TROUBLE[word] });
  else { giveBack(prompt); $("prompt").focus(); }
  nextLost();
};

function row(j) {
  const li = document.createElement("li");
  const [stage, text, code] = ["b", "span", "code"].map((tag) => document.createElement(tag));
  const redone = j.redo && ["queued", "aiming", "thinking", "writing"].includes(j.stage);
  stage.textContent = redone ? t("again") : j.stage !== "queued" ? t(`stage-${j.stage}`) : t("ahead", { n: j.ahead });
  if (j.stage === "thinking") stage.textContent += ` ${words.seconds(j.secs)}`;
  text.dir = "auto";
  text.textContent = j.prompt;
  code.textContent = j.stage === "writing" ? j.tail.replace(/\s+/g, " ") : "";
  li.append(stage, text, code);
  if (j.page !== site.page) {
    const hop = document.createElement("button");
    hop.type = "button"; hop.className = "hop"; hop.dir = "auto";
    hop.textContent = nameOf(j.page, t);
    hop.onclick = () => visit(j.page);
    li.append(hop);
  }
  return li;
}

const REFUSED = new Set(["own-pages", "pages-fast", "site-full", "server-full", "own-prompts", "network-busy", "day-full"]); // See server/pages.mjs.
const wordOf = (error) => (error === "fast" ? "too-fast" : REFUSED.has(error) ? `why-${error}` : undefined);

const votes = createVotes({ $, t, async cast(page, side) {
  try {
    return (await post("/vote", { page, side })).ok;
  } catch (e) {
    console.warn(e.message);
    return false;
  }
} });

// Puts one of my own versions back, or on `page`. Resolves to "ok" or the word for why not.
async function restore(rev, page) {
  try {
    const res = await post("/restore", { rev, page });
    if (res.ok) return "ok";
    const { error = "retry" } = await res.json(); // A server in trouble gives no reason.
    return wordOf(error) ?? error;
  } catch (e) {
    console.warn(e.message);
    return "retry";
  }
}
// "That did not help": the same request about the same piece, this time with thought.
async function askAgain(id, prompt) {
  const order = chosen();
  if (!order) { panel.open({ wait: false }); return "key-missing"; }
  try {
    const res = await post("/prompt", { again: id, ...order });
    const answer = await res.json();
    if (res.ok) {
      remember(answer.id);
      if (menu.sealed) asking.add({ id: answer.id, prompt, page: site.page, ...order });
      return "ok";
    }
    return { gone: "stage-gone", full: "full", key: "key-bad" }[answer.error] ?? wordOf(answer.error) ?? "retry";
  } catch (e) {
    console.warn(e.message);
    return "retry";
  }
}
const again = createAgain({ $, words, ask: askAgain, onDraw: fitNotes });
const heldNote = createHeldNote({ $, words, held, onFree: paint, onDraw: fitNotes });
const works = createWorks({ $, words, here: () => site.page, load: () => getJson(`/mine?me=${me}`), restore });
const taken = createTaken({ $, words, isMine, here: () => site.page, restore, onDraw: fitNotes });

const feed = createFeed({ $, words, isMine, getJson, translation: offers.below, flag: report.flag, point: spots.point, here: () => site.page, visit, compare({ rev, page }) {
  spots.clear();
  if (!matchMedia("(min-width: 900px)").matches) $("feed").open = false;
  visit(page);
  from = null; // The comparison opens at once, so there is nothing to fly into.
  replay.enter(rev, true);
  paint();
} });

const online = createOnline({ $, words, calm });

function drawRoom() {
  const { page, state } = site.shown;
  document.title = page === HOME ? t("title") : `${page} · ${t("title")}`;
  online.update(state);
  const said = [state.queued && t("queued", { n: state.queued }), menu.demo && t("demo")].filter(Boolean);
  $("room").hidden = !said.length;
  $("room").textContent = said.join(" · ");
}

let mine = []; // My prompts, as the server last told them. What came to nothing and what can be asked again have notes of their own.
function drawMine() {
  $("mine").replaceChildren(...mine.filter((j) => j.stage !== "failed" && !(j.stage === "live" && j.again)).map(row));
  for (const j of mine) {
    if (j.stage !== "failed" || told.has(j.id)) continue;
    told.add(j.id);
    setBurnt({ prompt: j.prompt, word: `why-${j.why}`, usd: j.usd, id: j.id });
  }
  again.update(mine);
  fitNotes();
}

// The browser's language changed while the page is open: new words in place, and whatever is being typed stays.
addEventListener("languagechange", async () => {
  const next = await getJson("/words");
  words.use(next);
  translatePage(document, next, t);
  frame.title = t("title");
  votes.retell();
  taken.retell();
  again.retell();
  heldNote.retell();
  works.retell();
  feed.retell();
  panel.retell();
  stickers.retell();
  report.retell();
  drawBurnt();
  replay.retell();
  places.retell();
  if (site.shown.page) drawRoom();
  online.retell();
  drawMine();
  paint();
});

const placeOf = (at) => (Array.isArray(at) && at.length === 2 && at.every((n) => n >= 0 && n <= 100) ? at : [50, 50]);

createShare({ $, t, at: () => replay.at });

// Out of the replay. A link to one change has done its work then, and the address is that of the page again.
function backToNow() {
  replay.leave();
  if (!pageOf(location.pathname)) history.replaceState(null, "", pathOf(site.page));
}

// Takes this visitor to another page, and nobody else.
function visit(page, { at = [50, 50], push = true } = {}) {
  if (page === site.page) return;
  if (watch.stops(page, "@visits")) return beware.show(); // Everyone can see which pages people are on, also a key in parts.
  if (replay.open) backToNow();
  if (push) history.pushState(null, "", pathOf(page));
  from = at;
  spots.clear();
  reactions.leave();
  site.visit(page);
}
addEventListener("popstate", () => visit(pageOf(location.pathname), { push: false }));

const places = createPlaces({ $, words, visit });
const upgrade = createUpgrade({ $, storage: sessionStorage, reload: () => location.reload() });
const site = createSite({
  version: $("version").content,
  onNewer: upgrade.start,
  open: (page) => new EventSource(`/events?me=${me}&tab=${ledger.id}&page=${page}`),
  onState(s, first) {
    const { page } = s, here = (one) => one.page === page;
    if (s.news) down.read(s.news); // First, so that nothing below shows what has just been taken down.
    stickers.gone(s.gone);
    if (first && from) places.warp(page, from);
    drawRoom();
    places.draw({ page, here: s.here, pages: s.pages, busy: new Set(s.jobs.map((j) => j.page)) });
    fx.update(s.jobs.filter(here), Math.max(0, s.queued - s.jobs.filter((j) => j.stage === "queued").length));
    feed.update(s.jobs, s.news);
    if (s.news && !first && !replay.open && !document.hidden) spots.announce(s.news.filter(here));
    votes.update(s.duels);
    if (s.news) taken.update([], s.news);
    if (!replay.open) paint();
  },
  onMine({ jobs, taken: lost, boot }) {
    mine = jobs;
    if (menu.sealed) asking.update({ jobs, boot });
    tryMine(jobs);
    drawMine();
    if (lost) taken.update(lost, []);
  },
  // News for a page the stage does not show yet comes with that page.
  onReactions: reactions.show,
  onStickers: stickers.onNews,
  onCut(is) { $("cut-off").hidden = !is; },
  onShared(news) { if (ready && stagePage === site.shown.page) tellStage({ shared: news }); },
});

$("ask").onsubmit = (e) => {
  e.preventDefault();
  return upgrade.during(send());
};
async function send() {
  const prompt = $("prompt").value.trim();
  if (!prompt) return $("prompt").focus();
  const order = chosen();
  if (!order) return panel.open({ wait: true });
  $("prompt").value = "";
  setBurnt(null);
  again.clear();
  let error = "retry";
  try {
    const res = await post("/prompt", { prompt, page: site.page, ...order });
    const answer = await res.json();
    if (res.ok) {
      remember(answer.id);
      if (menu.sealed) asking.add({ id: answer.id, prompt, page: site.page, ...order });
      return nextLost();
    }
    error = answer.error;
  } catch (e) {
    console.warn(e.message);
  }
  if (error === "secret") { // Only what is no key comes back into the field.
    const left = withoutKeys(prompt);
    if (left !== prompt && !watch.stops(left)) giveBack(left);
    return beware.show();
  }
  const back = giveBack(prompt);
  if (error === "key") return panel.open({ wait: back, word: "key-bad" });
  setBurnt({ prompt, word: error === "full" ? "full" : wordOf(error) ?? "retry" });
}

$("replay").onclick = () => {
  if (replay.open) return backToNow();
  spots.clear();
  replay.enter();
  paint();
};

// What the page before this one could not say any more.
for (const { run, tab, ms } of ledger.left.stuck) blame(run, { tab, ms });
if (ledger.left.silent) unexplained(ledger.left.silent.careful, ledger.left.silent.newest);
openStage();
const shared = JSON.parse($("share-of").textContent); // What the link that was followed shows: { page, rev } or { page, play }, or null.
site.visit(shared ? shared.page : pageOf(location.pathname));
if (shared?.play) replay.tellAll();
else if (shared) replay.enter(shared.rev, true);
if (shared) paint();
upgrade.restore();
