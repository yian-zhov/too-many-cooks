// The real main page script, when its stream of news is cut off and comes back.
import test from "node:test";
import assert from "node:assert/strict";
import { applyFrame } from "../public/shared-hub.js";
import { menuFor, PROVIDERS } from "../server/cook-model.mjs";
import { wordsFor } from "../server/language.mjs";
import { openBrowser } from "./fake-dom.mjs";

const words = wordsFor("en");
const browser = await openBrowser({ words, menu: { demo: true, providers: menuFor(PROVIDERS) }, answer: async () => new Response("{}") });
const { $, page, sources } = browser;
browser.storage.jobs = JSON.stringify(["x5"]); // Change 5 is my own.
await import("../public/shell.js");

const change = (rev, more) => ({ rev, t: "put", page: "home", name: "cat", box: [0, 0, 9, 9], prompt: `p${rev}`, job: `x${rev}`, at: 0, ...more });
const piece = (name, rev) => ({ page: "home", name, box: [0, 0, 9, 9], html: `v${rev}`, rev, jobId: `x${rev}`, run: `x${rev}` });
const source = () => sources.at(-1);
const send = (event, data) => source().dispatchEvent(new MessageEvent(event, { data: JSON.stringify(data) }));
const state = (more) => source().onmessage({ data: JSON.stringify({ page: "home", people: 1, here: 1, queued: 0, duels: [], gone: [], jobs: [], order: [], previews: [], ...more }) });
const fail = () => source().dispatchEvent(new Event("error"));
const live = () => sources.filter((s) => !s.closed).length;
const frames = $("stage").children;
const [{ contentWindow: stage }] = frames;
const sharedNews = () => stage.heard.filter((m) => m.shared && !m.pieces);

const FIRST = { rooms: [], set: [["home/cat", "score", { ann: 1 }], ["home/cat", "old", 5]] };
send("shared", FIRST);
state({ pieces: [piece("cat", 2), piece("hat", 1)], news: [change(1, { name: "hat" }), change(2)], pages: [["home", 1], ["shop", 0]] });
page.dispatchEvent(Object.assign(new Event("message"), { source: stage, data: { ready: true } }));

// Time stands still in here, and chance is what the test says.
function hold(t, chance = 1 - 1e-9) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(Math, "random", () => chance);
}
// Ends an outage, whatever a test has left.
function comeBack(more) {
  if (source().closed) page.dispatchEvent(new Event("online"));
  send("shared", FIRST);
  state({ pieces: [piece("cat", 2), piece("hat", 1)], news: [change(1, { name: "hat" }), change(2)], pages: [["home", 1], ["shop", 0]], ...more });
}

test("a stream that was refused is opened again, one at a time, and the visitor sees that it is gone", (c) => {
  hold(c);
  const { length } = sources;
  fail();
  c.mock.timers.tick(60_000);
  assert.equal(sources.length, length + 1, "one try, which has not been answered yet");
  assert.equal(live(), 1);
  assert.equal(source().url, sources[0].url);
  assert.equal($("cut-off").hidden, false, "until there is news again");
  comeBack();
  assert.deepEqual([live(), $("cut-off").hidden], [1, true]);
});

test("each wait may be longer than the last, up to a limit, and nobody waits just as long as the others", (c) => {
  hold(c);
  const waits = (tries) => Array.from({ length: tries }, () => {
    const { length } = sources;
    fail();
    let ms = 0;
    for (; sources.length === length && ms < 100_000; ms += 100) c.mock.timers.tick(100);
    return ms;
  });
  assert.deepEqual(waits(6), [4000, 8000, 16_000, 30_000, 30_000, 30_000]);
  Math.random.mock.mockImplementation(() => 0);
  assert.deepEqual(waits(2), [1000, 1000]);
  Math.random.mock.mockImplementation(() => 0.5);
  assert.deepEqual(waits(1), [15_500]);
  comeBack();
  assert.deepEqual(waits(1), [2500], "it starts over once there was news");
  comeBack();
});

test("coming back to the tab or to the net tries at once, and only when the stream is gone", (c) => {
  hold(c);
  const seen = () => document.dispatchEvent(new Event("visibilitychange")), online = () => page.dispatchEvent(new Event("online"));
  const { length } = sources;
  seen(); online();
  assert.equal(sources.length, length, "it is there");
  fail();
  document.hidden = true; seen();
  assert.equal(sources.length, length, "nobody looks");
  document.hidden = false; seen();
  assert.equal(sources.length, length + 1);
  online(); seen();
  assert.equal(sources.length, length + 1, "one is on its way");
  fail(); online();
  assert.equal(sources.length, length + 2);
  c.mock.timers.tick(100_000);
  assert.deepEqual([sources.length, live()], [length + 2, 1], "the wait is over too");
  comeBack();
});

test("a page that is visited while the stream is gone is asked for at once, and only that one", (c) => {
  hold(c);
  fail();
  location.pathname = "/p/shop";
  page.dispatchEvent(new Event("popstate"));
  assert.match(source().url, /page=shop$/);
  c.mock.timers.tick(100_000);
  assert.equal(live(), 1);
  fail();
  c.mock.timers.tick(100_000);
  assert.match(source().url, /page=shop$/);
  location.pathname = "/";
  page.dispatchEvent(new Event("popstate"));
  comeBack();
  assert.equal(live(), 1);
});

test("the new snapshot holds, old news is not told again, and what has not changed is left alone", (c) => {
  hold(c);
  $("prompt").value = "half a prom";
  send("mine", { jobs: [], taken: [{ rev: 1, t: "put", page: "home", name: "cat", prompt: "a dog instead" }] });
  const before = { frames: frames.length, tags: $("spots").children.length, notes: $("taken").children.length, log: $("log").children.length };
  assert.equal(before.notes, 1);
  fail();
  c.mock.timers.tick(60_000);
  stage.heard.length = 0;
  send("shared", { rooms: [], set: [["home/cat", "score", { ann: 1 }], ["home/cat", "new", 7]] });
  assert.equal(sharedNews().length, 0, "it waits for its page");
  state({ pieces: [piece("cat", 3), piece("hat", 1)], news: [change(1, { name: "hat" }), change(2), change(3)], pages: [["home", 1]] });

  assert.equal($("prompt").value, "half a prom");
  assert.deepEqual([frames.length, frames[0].contentWindow === stage], [before.frames, true], "the same stage");
  const sheet = stage.heard.findLast((m) => m.pieces);
  assert.deepEqual(sheet.pieces.map((p) => [p.name, p.rev]).sort(), [["cat", 3], ["hat", 1]]);
  assert.equal(sheet.shared, undefined, "the stage has its data already");
  assert.equal(sheet.enter ?? null, null);
  const { shared } = sharedNews()[0], had = applyFrame(new Map(), FIRST).rooms, now = applyFrame(had, shared);
  assert.equal(sharedNews().length, 1);
  assert.deepEqual(now.changed.map(([, key]) => key).sort(), ["new", "old"], "scripts hear only of what differs");
  assert.deepEqual(Object.fromEntries(now.rooms.get("home/cat")), { score: { ann: 1 }, new: 7 });
  assert.equal($("spots").children.length, before.tags, "no tag for what happened meanwhile");
  assert.equal($("log").children.length, before.log + 1);
  assert.equal($("place-list").children.length, 1, "a page that has gone is gone");

  state({ pieces: [piece("cat", 4), piece("hat", 1)], news: [change(4)] });
  assert.equal($("spots").children.length, before.tags + 1, "and what is new from here on is told");
  $("prompt").value = "";
});

test("with nothing new in the data, the stage hears nothing of it", (c) => {
  hold(c);
  fail();
  c.mock.timers.tick(60_000);
  stage.heard.length = 0;
  send("shared", { rooms: [], set: [["home/cat", "new", 7], ["home/cat", "score", { ann: 1 }]] });
  state({ pieces: [piece("cat", 4), piece("hat", 1)], news: [change(3), change(4)] });
  assert.equal(sharedNews().length, 0);
  assert.deepEqual([live(), $("cut-off").hidden], [1, true]);
});

test("a change of mine that is sent again does not wipe the note that I have lost it since", (c) => {
  hold(c);
  const noted = () => $("taken").textContent.includes("over yours");
  state({ pieces: [piece("cat", 6)], news: [change(5), change(6)] });
  send("mine", { jobs: [], taken: [{ rev: 5, t: "put", page: "home", name: "cat", prompt: "over yours" }] });
  assert.equal(noted(), true);
  fail();
  c.mock.timers.tick(60_000);
  send("shared", { rooms: [] });
  state({ pieces: [piece("cat", 6)], news: [change(5), change(6)] });
  assert.equal(noted(), true);
});
