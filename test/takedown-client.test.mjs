// The keeper takes something down while the page is open: it leaves the screen and what the browser holds, in the real main page script.
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { menuFor, PROVIDERS } from "../server/menu.mjs";
import { wordsFor } from "../server/language.mjs";
import { readSticker } from "../server/sticker-check.mjs";
import { STEADY_MS } from "../public/steady.js";
import { El, openBrowser } from "./fake-dom.mjs";

const words = wordsFor("en"), t = (key) => words.words[key], MARK = /bad-(prompt|html|sticker|text|name)/;
const put = (rev, job, more) => ({ rev, t: "put", page: "home", name: "cat", box: [0, 0, 9, 9], prompt: `${job}-prompt`, job, at: rev, ...more });
const blank = ({ rev, t: kind, page, at }) => ({ rev, t: kind, page, at, down: true });
const piece = (rev, job, name = "cat") => ({ page: "home", name, box: [0, 0, 9, 9], html: `${job}-html`, rev, jobId: job, run: job, prompt: `${job}-prompt` });
const art = readSticker(`<svg viewBox="0 0 9 9"><circle r="4"><animate attributeName="r" values="1;4;1" dur="1s"/></circle></svg>`);

let history = [put(1, "good"), put(2, "bad", { tug: undefined }), put(3, "next", { tug: { round: 2, from: 1, against: "bad-prompt" } }), put(4, "bad", { name: "hat" })];
let pieces = [piece(3, "next"), piece(4, "bad", "hat")], mineList = [], pack = [{ id: "~bad", by: "x", name: "bad-sticker", uses: 1 }, { id: "~ok", by: "x", name: "fine", uses: 1 }];
let hold = null; // Set to keep /history waiting.
const browser = await openBrowser({ words, menu: { demo: true, providers: menuFor(PROVIDERS) }, async answer(url) {
  const { pathname, searchParams: q } = new URL(url, "http://x");
  if (pathname === "/history") {
    const rows = structuredClone(q.has("before") ? history.slice(0, Number(q.get("before")) - 1) : history);
    await hold;
    return Response.json(rows);
  }
  if (pathname === "/at") return Response.json(pieces.filter((p) => p.rev <= Number(q.get("rev"))));
  if (pathname === "/translate") return Response.json({ ticket: "t", body: { model: "deepseek-flash" }, rates: {}, canned: { text: "bad-text", waitMs: 0, chars: 99, everyMs: 0 } });
  if (pathname === "/mine") return Response.json(mineList);
  if (pathname === "/stickers") return Response.json({ rev: 1, stickers: pack });
  if (pathname.startsWith("/sticker/")) return Response.json(art);
  return Response.json({});
} });
const { $, sources, requests } = browser;
await import("../public/shell.js");

const settle = () => sleep(10);
const stage = () => $("stage").children[0], heard = () => stage().contentWindow.heard, sheet = () => heard().findLast((m) => m.pieces);
const fromStage = (data) => browser.page.dispatchEvent(Object.assign(new Event("message"), { source: stage().contentWindow, data }));
const state = { page: "home", people: 1, here: 1, queued: 0, duels: [], jobs: [], order: [], previews: [], gone: [], pages: [["home", 1]] };
const server = (more) => sources.at(-1).onmessage({ data: JSON.stringify({ ...state, ...more }) });
const mine = (data) => sources.at(-1).dispatchEvent(new MessageEvent("mine", { data: JSON.stringify({ jobs: [], ...data }) }));
const everywhere = () => ["log", "going", "latest", "spots", "taken", "again", "burnt", "what", "what-more", "marks", "works-list", "pack-list", "report-what", "report-things"].map((id) => [id, [$(id), ...$(id).all()].map((el) => `${el.textContent} ${JSON.stringify(el.attributes)} ${el.title ?? ""}`).join(" ")]);
const clean = (when) => { for (const [id, text] of everywhere()) assert.equal(MARK.test(text), false, `${id} ${when}: ${text.slice(0, 300)}`); };
const names = () => [...$("log").children].map((li) => li.textContent);

function takeDown() {
  const rev = history.length + 1;
  history = [...history.map((row) => (row.job === "bad" ? blank(row) : row.tug?.against === "bad-prompt" ? { ...row, tug: { round: row.tug.round, from: row.tug.from } } : row)), { rev, t: "takedown", page: "home", job: "bad", at: rev }];
  pieces = pieces.filter((p) => p.jobId !== "bad");
  server({ pieces, news: history.slice(-1), rev });
}

test("what is on the page is there first", async () => {
  fromStage({ ready: true });
  server({ pieces, news: history, rev: 4 });
  mine({ taken: [{ rev: 1, t: "put", page: "home", name: "cat", prompt: "bad-prompt" }] });
  assert.deepEqual(sheet().pieces.map((p) => p.jobId), ["next", "bad"]);
  assert.ok(MARK.test($("log").textContent) && MARK.test($("taken").textContent));
  const button = $("log").find("button").find((b) => b.textContent === t("translate"));
  await button.onclick();
  await settle();
  assert.ok($("log").textContent.includes("bad-text"));
});

test("a takedown clears the page, the list, the notes and the translations at once", async () => {
  let go;
  hold = new Promise((r) => { go = r; });
  const old = stage(), before = requests.length;
  takeDown();
  clean("at once, with nothing fetched yet");
  assert.notEqual(stage(), old, "a script of it may have left something outside its piece, so the stage starts anew");
  assert.ok(names().some((text) => text.includes(t("change-gone"))), "a placeholder stands where it was");
  assert.equal(names().some((text) => text.includes(t("change-takedown"))), false, "the takedown itself is no entry");
  assert.equal($("taken").children.length, 1, "what I lost can still be brought back");
  go(); hold = null;
  await settle();
  clean("after the list was fetched again");
  assert.ok(requests.slice(before).length <= 3);
  fromStage({ ready: true });
  assert.deepEqual(sheet().pieces.map((p) => p.jobId), ["next"]);
});

test("an undo brings the entries back", async () => {
  history = [...history.map((row) => (row.rev === 2 ? put(2, "bad") : row.rev === 4 ? put(4, "bad", { name: "hat" }) : row)), { rev: 6, t: "allow", page: "home", job: "bad", at: 6 }, { rev: 7, t: "put", page: "home", name: "hat", box: [0, 0, 9, 9], at: 7, why: "allowed" }];
  pieces = [...pieces, { ...piece(7, "bad", "hat") }];
  server({ pieces, news: history.slice(-2), rev: 7 });
  await settle();
  assert.ok($("log").textContent.includes("bad-prompt"));
  assert.equal($("log").textContent.includes(t("change-gone")), false);
  assert.equal($("log").textContent.includes("bad-text"), false, "the translation is not kept meanwhile");
  await sleep(STEADY_MS + 50); // A piece never changes twice in that time, so nothing flickers.
  assert.ok(sheet().pieces.some((p) => p.jobId === "bad"));
});

test("the replay loses it too, wherever it stands, and its list is fetched anew after an undo", async () => {
  pieces = [...pieces, piece(4, "bad", "hat")]; // As it was at that moment.
  $("replay").onclick();
  await settle();
  $("seek").value = 4; $("seek").oninput({ target: $("seek") });
  await sleep(100);
  assert.ok(MARK.test($("what").textContent));
  assert.ok(sheet().past && sheet().pieces.some((p) => p.jobId === "bad"));
  takeDown();
  clean("in the replay");
  assert.equal($("what").children[0].textContent, t("change-gone"));
  fromStage({ ready: true });
  await settle();
  assert.equal(JSON.stringify(heard()).includes("bad-html"), false);
  const rev = history.length + 1;
  history = [...history.map((row) => (row.rev === 4 ? put(4, "bad", { name: "hat" }) : row)), { rev, t: "allow", page: "home", job: "bad", at: rev }];
  server({ news: history.slice(-1), rev });
  await settle();
  assert.ok($("what").textContent.includes("bad-prompt"));
  $("replay").onclick();
});

test("a history that was on its way when it happened is not believed", async () => {
  let go;
  hold = new Promise((r) => { go = r; });
  $("replay").onclick();
  takeDown();
  go(); hold = null;
  await settle();
  clean("after a late answer");
  $("replay").onclick();
  clean("with the replay closed");
});

test("my work shows a placeholder instead of the prompt, and a report never offers it", async () => {
  mineList = [{ page: "home", name: "hat", live: null, versions: [{ rev: 4, at: 4, down: true }, { rev: 1, at: 1, prompt: "hangs", down: true }] }];
  await $("my-work").onclick();
  await settle();
  const [gone, hung] = [...$("works-list").children[0].children].flatMap((el) => (el.className === "version" ? [el] : [...el.children].filter((e) => e.className === "version")));
  assert.equal(gone.find("b")[0].textContent, t("change-gone"));
  assert.deepEqual([gone.find("q").length, gone.find("button").length], [0, 0]);
  assert.ok(hung.textContent.includes("hangs") && !hung.textContent.includes(t("change-gone")));
  assert.equal($("works-list").textContent.includes("undefined"), false);
  $("works").close();
});

test("a sticker that is taken down leaves the pack, the hand and the report", async () => {
  $("react").onclick();
  $("pack-open").onclick({ detail: 1 });
  await settle();
  const cell = () => [...$("pack-list").children].find((el) => el.dataset.kind === "~bad");
  cell().onclick({ detail: 1 });
  await settle();
  assert.equal($("aim").hidden, false);
  $("pack-flag").onclick();
  cell().onclick({ detail: 1 });
  assert.ok($("report").open && $("report-what").textContent.includes("bad-sticker"));
  server({ gone: ["~bad"] }); // The list may be two seconds old, so it still has it.
  clean("the pack");
  assert.equal($("aim").hidden, true);
  assert.equal($("report-say").textContent, t("report-down"));
  $("pack-open").onclick({ detail: 1 }); $("pack-open").onclick({ detail: 1 });
  await settle();
  assert.equal(cell(), undefined, "an old list does not bring it back");
  assert.equal($("pack-list").children.length, 1);
  server({ gone: [] });
  await settle();
  assert.ok(cell(), "but an undo does");
  const before = El.focused;
  browser.page.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
  assert.deepEqual([$("tray").hidden, El.focused], [false, before], "Escape is for the open dialog");
  $("report").close();
  browser.page.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
  assert.equal($("tray").hidden, true);
  assert.ok(El);
});
