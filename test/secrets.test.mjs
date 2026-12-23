// Runs the real server against a fake provider and looks for players' keys and private ids everywhere others could read them.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { delta, ending, fakeModel, plan, promptOf, stepOf } from "./fake-model.mjs";
import { createSite, until } from "./site.mjs";

const KEY = "sk-MARKED-key-0123456789", BAD_KEY = "sk-MARKED-bad-9876543210";
const [ANN, BOB] = ["private-id-of-ann", "private-id-of-bob"];
const CHOICE = { provider: "deepseek", model: "deepseek-flash" }, ORDER = { ...CHOICE, apiKey: KEY }; // As a page from before the change sent it.
const site = createSite(), { start, post, watch, browse } = site;

test("a player's key and private id are found nowhere, whatever becomes of the prompt", { timeout: 70_000 }, async (t) => {
  const seenKeys = new Set(), calls = {}, orders = {}; // prompt -> the steps it took, and the body of its last one
  const { baseUrl } = await fakeModel(t, async (res, { authorization, body }) => {
    seenKeys.add(authorization);
    const key = authorization.slice(7);
    if (!body) return key === KEY ? res.end(JSON.stringify({ is_available: true })) : res.writeHead(401).end(`wrong key ${key}`);
    const prompt = promptOf(body), step = stepOf(body);
    (calls[prompt] ??= []).push(step);
    orders[prompt] = body;
    const ok = (chunk) => res.end(chunk + ending({ prompt_tokens: 1, total_tokens: 2 }));
    const [when, how] = prompt.split(" ");
    // The same trouble in each of the calls: "plan refused" fails in the first, "write refused" in the second.
    if (step === when && how === "refused") return res.writeHead(401).end(`wrong key ${key}`);
    if (step === when && how === "poor") return res.writeHead(402).end(`no money on ${key}`);
    if (step === when && how === "crash") return res.writeHead(500).end(`trouble with ${key}`);
    if (step === when && how === "garbled") return res.end(`data: {"oops": ${key}\n\n`);
    if (step === when && how === "prose") return ok(delta("I would rather not."));
    if (step === when && how === "slow") return; // Never answers.
    if (step === "plan") return ok(plan(prompt === "wipe it" ? { action: "wipe" } : { target: when }));
    const broken = when === "mend" && step === "write" ? `<script>let a; let a;</script>` : "";
    return ok(delta(`{"notes":{"is":"NOTED","keep":"NOTED","open":"NOTED"}}\n<b>${prompt}</b>${calls[prompt].length}${broken}`));
  });
  const dir = await mkdtemp(join(tmpdir(), "cooks-"));
  t.after(() => rm(dir, { recursive: true }));
  const first = await start(t, dir, { FAKE_MODEL: baseUrl });
  const browsers = new Map(), browserOf = (me) => { if (!browsers.has(me)) browsers.set(me, browse(t, me, { key: KEY, tried: { check: null, worse: [] } })); return browsers.get(me); };
  const [ann, bob] = [browserOf(ANN), browserOf(BOB)], replies = [];
  const ask = async (me, prompt) => (await browserOf(me).ask({ prompt })).status;

  // The page itself brings the menu and no key.
  const page = await (await fetch(`${site.base}/`)).text();
  const menu = JSON.parse(page.match(/<script id="menu" type="application\/json">(.*?)<\/script>/s)[1]);
  assert.equal(menu.demo, false);
  assert.deepEqual(menu.providers.map((p) => p.id), ["deepseek", "gemini"]);
  assert.deepEqual(Object.keys(menu.providers[0]).sort(), ["id", "keyPage", "models", "name", "regional"]);

  // What the server will not take.
  const refused = async (body) => { const res = await post(ANN, "/prompt", body), text = await res.text(); replies.push(text); return [res.status, JSON.parse(text).error]; };
  for (const [order, error] of [[{}, "model"], [ORDER, "old"], [{ ...ORDER, apiKey: "" }, "old"], [{ ...ORDER, apiKey: { KEY } }, "old"], [{ ...CHOICE, model: "gemini-3.8-flash" }, "model"], [{ ...CHOICE, provider: "constructor" }, "model"]]) {
    assert.deepEqual(await refused({ prompt: "never", ...order }), [400, error]);
  }

  // The ticket for a key check, and its limit. The key itself stays in the browser.
  const check = async (me, body, path = "/key-ticket") => { const res = await post(me, path, body), text = await res.text(); replies.push(text); return [res.status, JSON.parse(text)]; };
  const [status, given] = await check(ANN, { provider: "deepseek" });
  assert.deepEqual([status, Object.keys(given)], [200, ["ticket"]]);
  assert.deepEqual(await check(ANN, { provider: "evil" }), [400, { error: "model" }]);
  assert.deepEqual(await check(ANN, { provider: "deepseek", apiKey: KEY }), [400, { error: "old" }]);
  assert.deepEqual(await check(ANN, { provider: "deepseek", apiKey: BAD_KEY }, "/key"), [400, { error: "old" }]);
  const many = await Promise.all(Array.from({ length: 12 }, () => check(ANN, { provider: "deepseek" })));
  assert.ok(many.some(([code]) => code === 429));
  assert.equal((await check(BOB, { provider: "deepseek" }))[0], 200, "one person's tries do not lock out another");

  assert.equal(await ask(ANN, "title first"), 202);
  await until(() => bob.pieces.some((p) => p.html.includes("title first")), "success");

  // Every way to fail.
  const kinds = { refused: "model-key", poor: "model-balance", crash: "broken", garbled: "broken", prose: "declined", slow: "timeout" };
  const failures = Object.fromEntries(["plan", "write", "mend"].flatMap((step) => Object.entries(kinds).map(([how, why]) => [`${step} ${how}`, why])));
  // Onlookers are shown 12 prompts at a time, and one that is over keeps its place for four seconds. So each dozen waits for an empty list.
  const prompts = Object.keys(failures);
  for (const batch of [prompts.slice(0, 12), prompts.slice(12)]) {
    await until(() => ann.jobs.length === 0, "room for the next dozen");
    for (const [i, prompt] of batch.entries()) await ask(i % 3 ? `${BOB}-${i}` : BOB, prompt); // Nobody may send more than ten in a row.
    await until(() => batch.every((prompt) => ann.failed.has(prompt)), "failures");
  }
  assert.deepEqual(Object.fromEntries(ann.failed), failures);
  assert.ok(bob.mine.includes("plan refused") && !ann.mine.includes("plan refused"));

  assert.deepEqual([calls["plan poor"], calls["write poor"], calls["mend poor"]], [["plan"], ["plan", "write"], ["plan", "write", "mend"]]);

  // "It did not help": the same sentence once more, straight to the second call.
  const { id } = JSON.parse(ann.replies.find((r) => r.startsWith(`{"id"`)));
  const retry = async (me, again) => { const { status, said } = await browserOf(me).ask({ again }); return [status, said.error]; };
  assert.deepEqual(await refused({ again: id, ...ORDER }), [400, "old"]);
  for (const [me, again] of [[BOB, id], [ANN, "no-such-job"], [ANN, { id }]]) assert.deepEqual(await retry(me, again), [410, "gone"], "only one's own, and only while it is known");
  assert.deepEqual(await retry(ANN, id), [202, undefined]);
  await until(() => calls["title first"].length === 3, "again");
  assert.deepEqual(calls["title first"], ["plan", "write", "write"]);
  const more = await Promise.all(Array.from({ length: 4 }, () => retry(ANN, id)));
  assert.ok(more.some(([status, error]) => status === 429 && error === "fast"));

  // What a piece throws in its author's browser goes to the model and to nobody else.
  await ask(ANN, "throws first");
  const thrower = () => bob.pieces.find((p) => p.name === "throws")?.run;
  await until(thrower, "a piece that throws");
  const report = async (me, run, error) => (await post(me, "/broke", { run, error })).status;
  assert.deepEqual([await report(BOB, thrower(), "his words"), await report(ANN, thrower(), 5), await report(ANN, thrower(), "THROWN is not defined")], [409, 409, 200]);
  await ask(BOB, "throws second");
  await until(() => calls["throws second"]?.includes("write"), "the next request about it");
  assert.match(orders["throws second"].messages[1].content, /Errors its browser script threw:\n"THROWN is not defined"\n/);
  assert.equal(orders["throws second"].messages[1].content.includes("his words"), false);
  assert.equal(orders["throws second"].thinking.type, "enabled");
  const flood = await Promise.all(Array.from({ length: 12 }, () => report(ANN, "x", "x")));
  assert.ok(flood.includes(429));

  // Someone else's version of the same thing is live at once.
  await ask(ANN, "door red");
  await until(() => bob.pieces.some((p) => p.html.includes("door red")), "door");
  assert.deepEqual(await (await post(ANN, "/shared", { ops: [["home/door", "set", "k", "1"]] })).json(), { answers: [true] });
  await ask(BOB, "door blue");
  await until(() => ann.pieces.some((p) => p.html.includes("door blue")), "the other door");
  await post(ANN, "/crash", { run: "nobody" });

  // Only wiping a page is put to a vote.
  await ask(BOB, "wipe it");
  await until(() => ann.raw.includes(`"stage":"duel"`), "vote");
  for (const me of [ANN, BOB]) assert.equal((await post(me, "/vote", { page: "home", side: "a" })).status, 200);
  assert.equal((await post(ANN, "/vote", { page: "shop", side: "a" })).status, 409);
  await until(() => ann.raw.includes(`"t":"held"`), "end of the vote");
  assert.ok(ann.pieces.some((p) => p.html.includes("door blue")), "the room kept its page");

  const rows = await (await fetch(`${site.base}/history`)).json();
  const pages = await Promise.all([...rows, { rev: 0 }].map(async ({ rev }) => (await fetch(`${site.base}/at?rev=${rev}`)).text()));
  const rest = await Promise.all(["/", "/words", "/stage", "/history?before=99"].map(async (path) => (await fetch(site.base + path)).text()));
  for (const one of browsers.values()) one.close();
  await first.stop();

  // The salt outlives a restart, so ann is still the author she was.
  const second = await start(t, dir, { FAKE_MODEL: baseUrl });
  const late = watch(t, BOB), again = browse(t, ANN, { key: KEY });
  await again.ask({ prompt: "lamp" });
  await until(() => late.pieces.some((p) => p.name === "lamp"), "restart");
  for (const one of [late, again]) one.close();
  await second.stop();

  const names = await readdir(dir);
  assert.ok(names.includes("events.jsonl") && names.includes("events.jsonl.shared.json"), names.join());
  const files = await Promise.all(names.map((name) => readFile(join(dir, name), "utf8")));
  const authors = Object.fromEntries(files[names.indexOf("events.jsonl")].trim().split("\n").map((l) => JSON.parse(l).piece).filter(Boolean).map((p) => [p.prompt, p.author]));
  assert.equal(authors.lamp, authors["title first"]);
  assert.notEqual(authors["door blue"], authors["door red"]);

  assert.deepEqual([...seenKeys].sort(), [`Bearer ${KEY}`], "the provider did get the key");
  const places = { broadcasts: ann.raw + bob.raw + late.raw, history: JSON.stringify(rows), pages: pages.join(), rest: rest.join(), files: files.join(), output: first.out + second.out, replies: replies.join(), questions: [...browsers.values(), again].flatMap((one) => one.replies).join() };
  const sent = [...browsers.values(), again].flatMap((one) => one.posts);
  assert.ok(sent.some(({ path }) => path === "/answer") && !JSON.stringify(sent).includes("MARKED"), "no browser gave its key to our server with a prompt");
  assert.ok(places.output.includes("prompt failed") && !places.output.includes("trouble with"), "failures are logged, and what the provider said never came here");
  for (const [place, text] of Object.entries(places)) {
    assert.ok(text.length > 10, place);
    for (const secret of ["MARKED", ANN, BOB, ...(["files", "questions"].includes(place) ? [] : ["NOTED", "THROWN"])]) assert.equal(text.includes(secret), false, `${secret} in ${place}`);
  }
});

test("a key that draws a sticker, and its maker's private id, are found nowhere either", { timeout: 40_000 }, async (t) => {
  const seenKeys = new Set();
  const { baseUrl } = await fakeModel(t, (res, { authorization, body }) => {
    seenKeys.add(authorization);
    assert.equal(stepOf(body), "draw");
    const key = authorization.slice(7), how = promptOf(body);
    if (how === "refused") return res.writeHead(401).end(`wrong key ${key}`);
    if (how === "poor") return res.writeHead(402).end(`no money on ${key}`);
    if (how === "crash") return res.writeHead(500).end(`trouble with ${key}`);
    if (how === "garbled") return res.end(`data: {"oops": ${key}\n\n`);
    // A model that has seen a key somewhere and puts it where it is told of what was wrong.
    const svg = how === "still" ? `<svg viewBox="0 0 9 9"><circle r="4"/></svg>` : `<svg viewBox="0 0 9 9"><circle r="4"><animate attributeName="r" values="1;4;1" dur="1s"/></circle></svg>`;
    res.end(delta(svg) + ending({ prompt_tokens: 1000, total_tokens: 2000 }));
  });
  const dir = await mkdtemp(join(tmpdir(), "cooks-"));
  t.after(() => rm(dir, { recursive: true }));
  const first = await start(t, dir, { FAKE_MODEL: baseUrl });
  const bob = watch(t, BOB), players = [];
  const player = (me) => { const one = browse(t, me, { key: KEY }); players.push(one); return one; };
  for (const [body, error] of [[{}, "model"], [ORDER, "old"], [{ ...CHOICE, model: "x" }, "model"], [{ ...CHOICE, prompt: "  " }, "empty"]]) {
    const res = await post(ANN, "/sticker", { prompt: "never", ...body });
    assert.deepEqual([res.status, await res.json()], [400, { error }]);
  }
  for (const [i, [prompt, why]] of Object.entries({ refused: "model-key", poor: "model-balance", crash: "broken", garbled: "broken", still: "still" }).entries()) {
    const end = await player(`${BOB}-${i}`).sticker(prompt);
    assert.deepEqual([end.stage, end.why], ["failed", why]);
  }
  const ann = player(ANN);
  let id = null;
  const end = await ann.sticker("a cat", (line) => { id ??= line.id; });
  assert.equal(end.stage, "live");
  assert.ok(end.usd > 0);
  const get = async (path) => { const res = await fetch(site.base + path); return [res.status, await res.text(), res.headers]; };
  const [, pack] = await get("/stickers"), [status, art, headers] = await get(`/sticker/${id}`);
  const [one] = JSON.parse(pack).stickers;
  assert.deepEqual([one.id, one.name, one.uses, one.by.length], [id, "a cat", 0, 6]);
  assert.deepEqual([status, JSON.parse(art).loop, headers.get("content-type")], [200, 1, "application/json"]);
  assert.equal(headers.get("cache-control"), "private, no-cache");
  assert.deepEqual([(await get("/sticker/~nobody"))[0], (await get("/sticker/constructor"))[0]], [404, 404]);

  assert.equal((await post(BOB, "/react", { page: "home", hits: [[id, 5, 5], [id, 6, 6]] })).status, 200);
  assert.equal((await post(BOB, "/react", { page: "home", hits: [["~nobody", 5, 5]] })).status, 400);
  await until(() => bob.raw.includes(`["${id}",2,5,5,6,6]`) && bob.raw.includes(`"uses":[["${id}",2]]`), "it flies, by its id alone, and is counted");
  assert.equal(bob.raw.includes("circle"), false);
  const flood = await Promise.all(Array.from({ length: 5 }, () => ann.sticker("a cat")));
  assert.ok(flood.some((f) => f.error === "fast"));
  for (const one of players) one.close();
  bob.close();
  await first.stop();

  const second = await start(t, dir, { FAKE_MODEL: baseUrl });
  const again = JSON.parse((await get("/stickers"))[1]).stickers.find((s) => s.id === id);
  assert.deepEqual([again.name, again.by, again.uses], ["a cat", one.by, 2]);
  await second.stop();

  const files = await Promise.all((await readdir(dir)).map((name) => readFile(join(dir, name), "utf8")));
  assert.deepEqual([...seenKeys], [`Bearer ${KEY}`]);
  const places = { broadcasts: bob.raw, pack, art, files: files.join(), output: first.out + second.out, replies: players.flatMap((one) => one.replies).join(), sent: JSON.stringify(players.flatMap((one) => one.posts)) };
  for (const [place, text] of Object.entries(places)) for (const secret of ["MARKED", ANN, BOB]) assert.equal(text.includes(secret), false, `${secret} in ${place}`);
});

test("a key that translates a prompt is found nowhere either, and only the prompt of a change can be sent", { timeout: 40_000 }, async (t) => {
  const seenKeys = new Set(), sent = [];
  const { baseUrl } = await fakeModel(t, (res, { authorization, body }) => {
    seenKeys.add(authorization);
    sent.push(body);
    const key = authorization.slice(7), how = JSON.parse(body.messages[1].content.split("\nText: ")[1]);
    if (how === "refused") return res.writeHead(401).end(`wrong key ${key}`);
    if (how === "poor") return res.writeHead(402).end(`no money on ${key}`);
    if (how === "busy") return res.writeHead(429).end(`slow down ${key}`);
    if (how === "crash") return res.writeHead(500).end(`trouble with ${key}`);
    if (how === "garbled") return res.end(`data: {"oops": ${key}\n\n`);
    res.end(delta("TRANSLATED") + ending({ prompt_tokens: 1000, total_tokens: 2000 }));
  });
  const dir = await mkdtemp(join(tmpdir(), "cooks-"));
  t.after(() => rm(dir, { recursive: true }));
  const prompts = ["a cat", "refused", "poor", "busy", "crash", "garbled", "a dog", "taken"];
  const put = (prompt, i) => ({ t: "put", rev: i + 1, at: 1, piece: { page: "home", name: `n${i}`, box: [0, 0, 9, 9], html: "", author: "x", prompt, jobId: `j${i}`, rev: i + 1, at: 1 } });
  const past = [...prompts.map(put), { t: "takedown", rev: 9, at: 1, page: "home", job: "j7", places: ["home/n7"] }];
  await writeFile(join(dir, "events.jsonl"), past.map((e) => `${JSON.stringify(e)}\n`).join(""));
  const first = await start(t, dir, { FAKE_MODEL: baseUrl });
  const bob = watch(t, BOB);
  await until(() => bob.pieces.length === 7, "the page");
  const ask = async (body) => { const res = await post(ANN, "/translate", { lang: "de", ...CHOICE, ...body }); return [res.status, await res.json()]; };
  for (const [body, status, error] of [[{ rev: 1, apiKey: KEY }, 400, "old"], [{ rev: 1, model: "x" }, 400, "model"], [{ rev: 1, lang: "constructor" }, 400, "lang"], [{ rev: 1, lang: undefined }, 400, "lang"],
    [{ rev: 99 }, 404, "rev"], [{ text: "my own words", prompt: "my own words" }, 404, "rev"], [{ rev: 8 }, 410, "down"], [{ rev: 9 }, 404, "rev"]]) assert.deepEqual(await ask(body), [status, { error }]);
  const [, { body: question }] = await ask({ rev: 1, text: "my own words" });
  assert.equal(JSON.stringify(question).includes("my own words"), false);

  const [ann, cid] = [ANN, "private-id-of-cid"].map((me) => browse(t, me, { key: KEY }));
  const { text, usd } = await ann.translate(1);
  assert.equal(text, "TRANSLATED");
  assert.ok(usd > 0);
  for (const [i, why] of ["model-key", "model-balance", "model-rate", "broken", "broken"].entries()) assert.equal((await ann.translate(i + 2)).word, `why-${why}`);
  const flood = await Promise.all(Array.from({ length: 14 }, () => ann.translate(1)));
  assert.ok(flood.some(({ word }) => word === "too-fast"));
  assert.equal((await cid.translate(1)).text, "TRANSLATED", "one person's clicks do not lock out another");

  const history = await (await fetch(`${site.base}/history`)).text();
  for (const one of [bob, ann, cid]) one.close();
  await first.stop();
  const files = await Promise.all((await readdir(dir)).map((name) => readFile(join(dir, name), "utf8")));
  assert.deepEqual([...seenKeys], [`Bearer ${KEY}`]);
  const places = { broadcasts: bob.raw, history, files: files.join(), output: first.out, replies: [...ann.replies, ...cid.replies].join(), sent: JSON.stringify([ann.posts, cid.posts]) };
  for (const [place, all] of Object.entries(places)) for (const secret of ["MARKED", ANN, BOB, "TRANSLATED"]) assert.equal(all.includes(secret), false, `${secret} in ${place}`);
});

test("the demo answers only when the server was started for it, needs no key and opens no tunnel", { timeout: 20_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "cooks-"));
  t.after(() => rm(dir, { recursive: true }));
  const server = await start(t, dir, { DEMO: "1", DEMO_PACE: "0.01", FAKE_MODEL: "http://127.0.0.1:1" });
  assert.match(await (await fetch(`${site.base}/`)).text(), /"demo":true/);
  const ann = browse(t, ANN);
  assert.equal((await ann.ask({ prompt: "cat" })).status, 202);
  await until(() => ann.pieces.some((p) => p.name === "cat"), "cat");
  assert.equal((await ann.translate(1)).text, "[de] cat");
  assert.equal((await ann.sticker("a cat")).stage, "live");
  const { ticket } = await (await post(ANN, "/key-ticket", { provider: "deepseek" })).json();
  const socket = new WebSocket(`${site.base.replace("http", "ws")}/wire/deepseek?ticket=${ticket}`);
  await new Promise((resolve, reject) => { socket.onerror = resolve; socket.onopen = () => reject(new Error("a tunnel")); });
  ann.close();
  await server.stop();
});

test("no mark is made of a key, and neither an address nor its mark is found anywhere", { timeout: 40_000 }, async (t) => {
  const { baseUrl } = await fakeModel(t, (res, { body }) => {
    const prompt = promptOf(body);
    if (prompt === "fail") return res.writeHead(500).end("trouble");
    res.end((stepOf(body) === "plan" ? plan({ target: "cat" }) : delta(`{}\n<b>${prompt}</b>`)) + ending({ prompt_tokens: 1, total_tokens: 2 }));
  });
  const dir = await mkdtemp(join(tmpdir(), "cooks-")), apart = await mkdtemp(join(tmpdir(), "marks-")), KEY_MARKS = join(apart, "marks");
  t.after(() => Promise.all([dir, apart].map((one) => rm(one, { recursive: true }))));
  const server = await start(t, dir, { FAKE_MODEL: baseUrl, KEY_MARKS, TRUST_CLIENT_IP: "1" }), replies = [];
  const ADDRESSES = ["203.0.113.77", "198.51.100.88"];
  const [ann, bob] = [[ANN, KEY], [BOB, BAD_KEY]].map(([me, key], i) => browse(t, me, { key, headers: { "x-client-ip": ADDRESSES[i] } }));
  const send = async (me, path, body, from) => { const res = await post(me, path, body, { "x-client-ip": from }), text = await res.text(); replies.push(text); return [res.status, JSON.parse(text).error]; };

  assert.deepEqual(await send(ANN, "/prompt", { prompt: "never", page: "home", ...ORDER }, ADDRESSES[0]), [400, "old"]);
  assert.equal((await ann.ask({ prompt: "one" })).status, 202);
  await until(() => bob.pieces.length === 1, "it is live");
  assert.deepEqual(await send(ANN, "/restore", { rev: 1, page: "shop" }, ADDRESSES[1]), [200, undefined]);
  assert.equal((await bob.ask({ prompt: "fail" })).status, 202);
  await until(() => bob.failed.has("fail"), "one that fails");
  const history = await (await fetch(`${site.base}/history`)).text();
  for (const one of [ann, bob]) one.close();
  await server.stop();

  const marks = [...new Set((await readFile(KEY_MARKS, "utf8")).trim().split("\n"))];
  assert.equal(marks.length, 2, "one for each address and none for the two keys");
  const files = await Promise.all((await readdir(dir)).map((name) => readFile(join(dir, name), "utf8")));
  const places = { broadcasts: bob.raw, history, files: files.join(), output: server.out, replies: [...replies, ...ann.replies, ...bob.replies].join() };
  for (const [place, text] of Object.entries(places)) {
    assert.ok(text.length > 10, place);
    for (const secret of ["MARKED", ANN, BOB, ...ADDRESSES, ...marks]) assert.equal(text.includes(secret), false, `${secret} in ${place}`);
  }
});
