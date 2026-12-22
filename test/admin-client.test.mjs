// The keeper's page in a stand-in for a browser. The test plays the server, and the stage where strangers' code would run.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setImmediate as tick } from "node:timers/promises";
import { El } from "./fake-dom.mjs";
import { Node, openStage, parse } from "./fake-stage.mjs";
import { REASONS as KNOWN } from "../server/reports.mjs";
import { REASONS } from "../public/admin/draw.js";

const KEY = "k".repeat(40), EVIL = `<img src=x onerror=alert(1)>`;
const settle = async () => { for (let i = 0; i < 20; i++) await tick(); };
const realInterval = globalThis.setInterval;
let visits = 0;

function serverOf() {
  const row = (id, count, more) => ({ kind: "job", id, page: "home", text: `prompt-${id}`, count, reasons: { illegal: count }, at: 5, state: "open", ...more });
  const box = [10, 10, 30, 30], place = (name, rev) => ({ page: "home", name, box, rev, live: true });
  const things = new Map([
    ["bad", { ...row("bad", 3, { text: EVIL, reasons: { illegal: 2, scam: 1 } }), notes: [{ reason: "scam", note: `note ${EVIL}`, at: 6 }], html: "<b>bad</b><script>go()</script>", code: "", pieces: [place("cat", 2)], data: [["home/cat", "k", `"v"`]],
      versions: [{ id: "old", page: "home", name: "cat", rev: 1, at: 1, prompt: "prompt-old", state: "open", live: false, holds: false }] }],
    ["~s", { kind: "sticker", id: "~s", text: "a sticker", count: 1, reasons: { other: 1 }, at: 7, state: "open", notes: [], art: { box: [0, 0, 9, 9], loop: 1, root: { tag: "g", set: {}, kids: [], moves: [{ target: "opacity", values: ["0", "1"], times: [0, 1], dur: 1, begin: 0, mode: "linear" }] } } }],
    ["old", { ...row("old", 0, { reasons: {}, at: undefined }), notes: [], html: "<b>old</b>", code: "", pieces: [place("cat", 1)], data: [], versions: [] }],
    ["none", { ...row("none", 1), notes: [], html: null, code: "", pieces: [], data: [], versions: [] }],
  ]);
  const server = { inside: false, asked: [], waits: new Map(), things, down: false };
  const answer = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => "text of a library" });
  server.fetch = async (url, { method = "GET", body } = {}) => {
    const { pathname, searchParams } = new URL(url, "http://localhost"), given = body && JSON.parse(body);
    server.asked.push([method, pathname, given ?? Object.fromEntries(searchParams)]);
    await server.waits.get(searchParams.get("id"));
    if (server.down) throw new TypeError("Failed to fetch");
    if (pathname.startsWith("/lib/")) return answer(200);
    if (pathname === "/admin/login") return (server.inside = given.key === KEY) ? answer(200, {}) : answer(401, { error: "key" });
    if (!server.inside) return answer(401, { error: "login" });
    if (pathname === "/admin/logout") { server.inside = false; return answer(200, {}); }
    if (pathname === "/admin/list") return answer(200, { items: [...things.values()].filter((i) => i.count || i.state === "down").toSorted((a, b) => b.count - a.count) });
    const id = searchParams.get("id") ?? given.id, thing = things.get(id);
    if (!thing) return answer(404, { error: "unknown" });
    if (pathname === "/admin/item") return answer(200, thing);
    const state = { takedown: "down", allow: "open", ignore: "ignored" }[given.action];
    if (thing.state === state) return answer(409, { error: "state" });
    things.set(id, { ...thing, state });
    const versions = things.get("bad").versions.map((v) => (v.id === id ? { ...v, state } : v));
    things.set("bad", { ...things.get("bad"), versions });
    return answer(200, {});
  };
  return server;
}

async function open(server = serverOf(), { login = true } = {}) {
  const html = (await readFile(new URL("../public/admin/index.html", import.meta.url), "utf8")).replace("__STAGE__", "http://s{n}.localhost");
  const { head, body } = parse(html.replace(/<!--.*?-->|<!doctype html>/gs, ""), (tag) => new Node(tag));
  const all = () => [...head.all(), ...body.all()];
  for (const el of all()) {
    if (el.getAttribute("id")) el.id = el.getAttribute("id");
    if (el.getAttribute("content")) el.content = el.getAttribute("content");
    el.hidden = el.getAttribute("hidden") !== null;
    if (el.tagName === "select") el.value = el.find("option")[0].getAttribute("value");
  }
  const page = new EventTarget(), clock = { t: 0 }, beats = [];
  const document = Object.assign(new EventTarget(), { hidden: false, createElement: (tag) => new Node(tag), getElementById: (id) => all().find((el) => el.id === id) ?? null, querySelector: () => all().find((el) => el.getAttribute("name") === "stage") });
  const globals = { document, fetch: server.fetch, performance: { now: () => clock.t }, setInterval: (fn) => beats.push(fn), addEventListener: page.addEventListener.bind(page) };
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  El.focused = null;
  await import(`../public/admin/admin.js?visit=${++visits}`);
  globalThis.setInterval = realInterval; // The stage in these tests needs its own.
  await settle();
  const $ = document.getElementById;
  const click = async (el) => { assert.ok(el, "there is no such button"); el.onclick(); await settle(); };
  const button = (within, text) => $(within).find("button").find((b) => !b.hidden && b.textContent === text);
  const enter = async (key) => { $("key").value = key; $("login").onsubmit(new Event("submit", { cancelable: true })); await settle(); };
  const pick = (text) => click($("list").find("button").find((b) => b.textContent.includes(text)));
  const frame = () => $("screen").find("iframe")[0];
  const fromStage = async (data, source = frame().contentWindow) => { page.dispatchEvent(Object.assign(new Event("message"), { source, data })); await settle(); };
  if (login) await enter(KEY);
  return { $, server, click, button, enter, pick, frame, fromStage, clock, document, tickClock: (ms) => { clock.t += ms; beats.forEach((beat) => beat()); }, acts: () => server.asked.filter(([, path]) => path === "/admin/act").map(([, , body]) => body) };
}

test("only the form is there until the right key is given, and the key stays nowhere", async () => {
  const { $, enter, server } = await open(serverOf(), { login: false });
  assert.deepEqual([$("login").hidden, $("desk").hidden, $("logout").hidden, $("wrong").textContent], [false, true, true, ""]);
  await enter("not the key");
  assert.match($("wrong").textContent, /not the key/i);
  assert.deepEqual([$("key").getAttribute("aria-invalid"), El.focused, $("desk").hidden], ["true", $("key"), true]);
  await enter(KEY);
  assert.deepEqual([$("login").hidden, $("desk").hidden, $("logout").hidden, $("key").value, $("key").getAttribute("aria-invalid")], [true, false, false, "", null]);
  assert.equal(server.asked.filter(([, path]) => path === "/admin/list").length, 2);
});

test("the list keeps the server's order, says why, and shows what is waiting first", async () => {
  const server = serverOf();
  server.things.set("gone", { ...server.things.get("none"), id: "gone", text: "prompt-gone", state: "down", count: 9 });
  const { $, pick } = await open(server), rows = () => $("list").find("button").map((b) => b.textContent);
  assert.deepEqual(rows().map((text) => [EVIL, "a sticker", "prompt-none"].findIndex((one) => text.includes(one))), [0, 1, 2]);
  assert.match(rows()[0], /3 people.*Illegal: 2.*Scam: 1/);
  $("which").value = "all"; $("which").onchange();
  assert.equal(rows().length, 4);
  assert.match(rows()[0], /prompt-gone.*Taken down/);
  $("which").value = "ignored"; $("which").onchange();
  assert.deepEqual([rows(), $("none").hidden], [[], false]);
  $("which").value = "open"; $("which").onchange();
  await pick(EVIL);
  assert.equal(El.focused, $("title"));
  assert.equal($("title").textContent, EVIL, "as text");
  assert.ok($("more").textContent.includes(`note ${EVIL}`));
  assert.ok($("more").textContent.includes(`<script>go()</script>`), "the code, to read");
  assert.equal($("list").find("button")[0].getAttribute("aria-current"), "true");
  assert.deepEqual(Object.keys(REASONS).toSorted(), KNOWN.toSorted());
});

test("strangers' code runs only when asked for, on the other origin, and can do nothing with this page", async () => {
  const { $, pick, click, frame, fromStage, server } = await open();
  await pick(EVIL);
  assert.equal(frame(), undefined);
  await click($("show"));
  const first = frame();
  assert.deepEqual([first.sandbox, first.inert, Boolean(first.title)], ["allow-scripts", true, true]);
  assert.match(first.src, /^http:\/\/s\d+\.localhost\/stage$/);
  const heard = first.contentWindow.heard;
  await fromStage({ ready: true }, {});
  assert.deepEqual(heard, [], "from another window");
  await fromStage({ ready: true });
  assert.deepEqual([heard.length, heard[0].past, heard[0].pieces.map((p) => [p.name, p.html, p.jobId])], [1, true, [["cat", "<b>bad</b><script>go()</script>", "bad"]]]);
  await fromStage({ running: "bad", script: "bad" });
  assert.deepEqual(heard[1], { go: "bad" });
  await fromStage({ lib: "matter" });
  assert.deepEqual(heard[2], { lib: "matter", texts: ["text of a library"] });

  const before = server.asked.length;
  for (const data of [null, "text", 7, { shared: { id: 1, piece: "home/cat", op: "set", key: "k", json: "1" } }, { visit: "shop", at: [1, 1] }, { broke: ["bad", "Error", "bad"] }, { act: "takedown" }, { beat: true }]) await fromStage(data);
  assert.deepEqual([server.asked.length, heard.length, $("desk").hidden], [before, 3, false]);

  await click($("use"));
  assert.deepEqual([first.inert, $("use").getAttribute("aria-pressed")], [false, "true"]);
  await click($("show"));
  assert.deepEqual([frame(), $("use").hidden], [undefined, true]);
  await click($("show"));
  assert.notEqual(frame().src, first.src, "a new origin each time");
  assert.equal(frame().inert, true);
  await pick("prompt-none");
  assert.equal(frame(), undefined, "it does not stay beside something else");
});

test("the real stage draws what the page sends it, and its script gets no live data", async () => {
  const server = serverOf(), stage = await openStage();
  server.things.set("bad", { ...server.things.get("bad"), html: `<b>bad</b><script>shared.set("k", 1); root.querySelector("b").textContent = String(shared.get("k"));</script>` });
  const { $, pick, click, frame, fromStage } = await open(server);
  await pick(EVIL); await click($("show")); await fromStage({ ready: true });
  await stage.send(frame().contentWindow.heard[0]);
  assert.deepEqual(await stage.letRun(), ["bad"]);
  assert.equal(stage.outers().length, 1);
  assert.equal(stage.outers()[0].children[0].shadowRoot.find("b")[0].textContent, "undefined");
  assert.equal(stage.heard.some((m) => m.shared), false);
});

test("a theme is shown on something it can dress, and what a prompt moved is listed", async () => {
  const server = serverOf(), stage = await openStage(), item = server.things.get("bad");
  server.things.set("bad", { ...item, html: "<style>button{color:red}</style>", moved: ["hat", "dog"], pieces: [{ ...item.pieces[0], name: "@theme", box: [0, 0, 100, 100] }] });
  const { $, pick, click, frame, fromStage } = await open(server);
  await pick(EVIL); await click($("show")); await fromStage({ ready: true });
  await stage.send(frame().contentWindow.heard[0]);
  const root = stage.outers()[0].children[0].shadowRoot;
  assert.deepEqual([stage.outers().length, root.find("button").length, root.adoptedStyleSheets[0].text], [1, 1, "button{color:red}"]);
  assert.match($("desk").textContent, /What it moved.*hat.*dog/);
});

test("a preview that hangs is closed, and the page goes on", async () => {
  const { $, pick, click, frame, fromStage, tickClock, document } = await open();
  await pick(EVIL); await click($("show")); await fromStage({ ready: true });
  tickClock(5000); await fromStage({ beat: true }); tickClock(5000);
  assert.ok(frame(), "it still answers");
  document.hidden = true; tickClock(60_000); document.hidden = false; tickClock(500);
  assert.ok(frame(), "a browser slows down what is not in front");
  tickClock(9000);
  assert.equal(frame(), undefined);
  assert.match($("say").textContent, /stopped answering/);
  assert.equal($("show").textContent, "Show the preview");
});

test("a sticker is only ever a picture", async () => {
  const { $, pick, click, frame } = await open();
  await pick("a sticker"); await click($("show"));
  const pictures = $("screen").find("img");
  assert.ok(pictures.length > 10, "every moment of it, because what is wrong may show for only one");
  assert.ok(pictures.every((img) => img.src.startsWith("data:image/svg+xml,") && img.alt));
  assert.deepEqual([frame(), $("use").hidden], [undefined, true]);
});

test("one click takes down, one undoes, one ignores, and it is said", async () => {
  const { $, pick, button, click, acts } = await open();
  await pick(EVIL);
  assert.ok(button("actions", "Ignore"));
  await click(button("actions", "Take down"));
  assert.match($("say").textContent, /^Taken down/);
  assert.deepEqual([El.focused, $("list").find("button").length], [$("title"), 2]);
  assert.deepEqual($("actions").find("button").map((b) => b.textContent), ["Undo the takedown"]);
  await click(button("actions", "Undo the takedown"));
  await click(button("actions", "Ignore"));
  assert.match($("facts").textContent, /Ignored/);
  assert.deepEqual($("actions").find("button").map((b) => b.textContent), ["Take down"], "it is ignored already");
  assert.deepEqual(acts(), ["takedown", "allow", "ignore"].map((action) => ({ kind: "job", id: "bad", action })));
});

test("another version of the same piece is taken down by itself, or opened", async () => {
  const { $, pick, button, click, acts, server } = await open();
  await pick(EVIL);
  await click(button("more", "Take down"));
  assert.deepEqual([acts(), server.things.get("bad").state], [[{ kind: "job", id: "old", action: "takedown" }], "open"]);
  assert.equal(El.focused.textContent, "prompt-old");
  assert.ok(button("more", "Undo the takedown") && button("actions", "Take down"));
  await click(button("more", "Look at it"));
  assert.equal($("title").textContent, "prompt-old");
  assert.match($("facts").textContent, /Nobody has reported it/);
});

test("versions that may hold what was taken down are listed with it, apart from the others, and each is decided on", async () => {
  const server = serverOf(), bad = server.things.get("bad"), heir = (id, live) => ({ ...bad.versions[0], id, rev: 3, prompt: `prompt-${id}`, live, holds: true });
  server.things.set("bad", { ...bad, versions: [heir("heir-2", true), heir("heir-1", false), ...bad.versions] });
  for (const id of ["heir-1", "heir-2"]) server.things.set(id, { ...server.things.get("old"), id, text: `prompt-${id}` });
  const { $, pick, button, click, acts } = await open(server), titles = (id) => $(id).find("p").filter((p) => p.id?.startsWith("version-")).map((p) => p.textContent);
  await pick(EVIL);
  assert.deepEqual([titles("holders"), titles("more")], [["prompt-heir-2", "prompt-heir-1"], ["prompt-old"]]);
  await click(button("actions", "Take down"));
  assert.match($("say").textContent, /^Taken down.*2 later versions may still hold some of it/);
  assert.deepEqual(acts().map((a) => a.id), ["bad"], "the others stay until the keeper decides");
  await click(button("holders", "Take down"));
  assert.deepEqual([acts().at(-1), El.focused.textContent], [{ kind: "job", id: "heir-2", action: "takedown" }, "prompt-heir-2"]);
  assert.match($("say").textContent, /1 later version may still hold some of it/);
  await click(button("holders", "Take down"));
  assert.equal(/may still/.test($("say").textContent), false);
  assert.deepEqual(titles("holders").length, 2, "still there, to undo");
  await pick("a sticker");
  assert.equal($("holders").textContent, "");
});

test("what cannot be done is said: it was so already, the server is away, there is nothing to show", async () => {
  const { $, pick, button, click, server } = await open();
  await pick("prompt-none");
  assert.equal($("show").hidden, true);
  assert.match($("no-preview").textContent, /never/);
  server.things.set("none", { ...server.things.get("none"), state: "down" });
  await click(button("actions", "Take down"));
  assert.match($("say").textContent, /already/);
  assert.ok(button("actions", "Undo the takedown"), "and the page is up to date");
  server.down = true;
  await click(button("actions", "Undo the takedown"));
  assert.match($("say").textContent, /did not answer/);
});

test("of two that were opened the last one stays, however slow the first is", async () => {
  const { $, pick, server } = await open(), slow = Promise.withResolvers();
  server.waits.set("bad", slow.promise);
  await pick(EVIL); await pick("a sticker");
  slow.resolve(); await settle();
  assert.equal($("title").textContent, "a sticker");
});

test("when the login ends, strangers' code and words are gone before the key is asked for", async () => {
  for (const how of ["logout", "ended"]) {
    const { $, pick, click, frame, button, server } = await open();
    await pick(EVIL); await click($("show")); await click($("use"));
    if (how === "logout") await click($("logout"));
    else { server.inside = false; await click(button("actions", "Take down")); }
    assert.deepEqual([frame(), $("desk").hidden, $("login").hidden, El.focused], [undefined, true, false, $("key")], how);
    assert.equal(["list", "title", "facts", "holders", "more", "screen"].map((id) => $(id).textContent).join(""), "", how);
    assert.equal(/ended/.test($("wrong").textContent), how === "ended");
  }
});

test("the way back goes to the row that was opened", async () => {
  const { $, pick, click } = await open();
  await pick("a sticker"); await click($("back"));
  assert.equal($("item").hidden, true);
  assert.ok(El.focused.textContent.includes("a sticker"));
});
