// What a piece's server code can do, and what happens when versions change.
import test from "node:test";
import assert from "node:assert/strict";
import { withSandbox, until, wait, children, ECHO } from "./sandbox-kit.mjs";
import { browserScripts, takeServerCode, visibleSoFar } from "../server/sandbox/extract.mjs";

test("the server script is taken out of a piece's HTML, however it is written", () => {
  const cases = [
    [`<b>hi</b><script type="server">log(1)</script><script>x()</script>`, `<b>hi</b><script>x()</script>`, "log(1)"],
    [`<SCRIPT  defer TYPE = 'Server' >a < b</SCRIPT >!`, "!", "a < b"],
    [`<script type=server>1</script><script type=server>2</script>`, "", "1\n2"],
    [`<p></p><script type="server">never closed`, "<p></p>", "never closed"],
    [`<script>const s = '<script type="server">no';</script>`, `<script>const s = '<script type="server">no';</script>`, ""],
    [`<script type="module">x</script>`, `<script type="module">x</script>`, ""],
    [`<script data-type="server">x</script>`, `<script data-type="server">x</script>`, ""],
    [`<script title="a > b" type="server">x</script>`, "", "x"],
    [`<!-- <script type="server">x</script> --><i></i>`, `<!-- <script type="server">x</script> --><i></i>`, ""],
    [`plain`, "plain", ""],
    [`<!-- a --!><script type="server">x</script>`, "<!-- a --!>", "x"],
    [`<b></b><script type="server' >x</script>`, "<b></b>", ""],
  ];
  for (const [html, rest, code] of cases) assert.deepEqual(takeServerCode(html), { html: rest, code, check: "" }, html);
});

test("what browsers see of an unfinished answer only grows, and never holds server code", () => {
  const whole = `<b>1</b><script data-a="x>y" type="server">SECRET < 1</script><!-- <s --><script>if (1 < 2) go("<script type='server'>");</script><script type='server'>SECRET</script><i>2</i>`;
  let last = "";
  for (let n = 0; n <= whole.length; n++) {
    const now = visibleSoFar(whole.slice(0, n));
    assert.ok(now.startsWith(last), `${last} -> ${now}`);
    assert.equal(/SECRET|data-a/.test(now), false);
    last = now;
  }
  assert.equal(last, takeServerCode(whole).html);
  assert.deepEqual(browserScripts(whole), [`if (1 < 2) go("<script type='server'>");`]);
});

test("taking the script out is quick for HTML made to be slow", () => {
  for (const part of ["<script ", "<!--", `<script type="`, "<script a='", "</script", "<script type=server"]) {
    const from = performance.now();
    takeServerCode(part.repeat(24_000 / part.length));
    assert.ok(performance.now() - from < 100, part);
  }
});

test("a judge: reads and writes shared data, answers calls and knows who is asking", withSandbox(async ({ box, rooms }) => {
  rooms.put("game", "_secret", 7);
  box.start("game", `
    handle("guess", async (who, n) => {
      const right = n === shared.get("_secret");
      if (right) {
        await shared.add("score:" + who, 5);
        shared.push("winners", who);
        shared.send({ won: who });
        shared.set("_secret", null);
      }
      return { right, score: shared.get("score:" + who) ?? 0, keys: Object.keys(shared.all()) };
    });`, 1);
  assert.deepEqual(await box.call("game", "guess", [3], "ann"), { ok: true, value: { right: false, score: 0, keys: ["_secret"] } });
  assert.deepEqual(await box.call("game", "guess", [7], "bob"), { ok: true, value: { right: true, score: 5, keys: ["score:bob", "winners"] } });
  assert.equal(rooms.get("game", "score:bob"), 5);
  assert.deepEqual(rooms.get("game", "winners"), ["bob"]);
  assert.equal(rooms.get("game", "_secret"), undefined);
  assert.deepEqual(rooms.sent, [{ won: "bob" }]);
}));

test("changes made by browsers, and writes the page refused, are seen in the next run", withSandbox(async ({ box, rooms, logs }) => {
  box.start("p", `handle("all", () => shared.all()); handle("try", () => { shared.set("refused", 1); return shared.get("refused"); })`, 1);
  rooms.put("p", "a", 1);
  assert.deepEqual((await box.call("p", "all", [], "ann")).value, { a: 1 });
  rooms.put("p", "a", 2);
  assert.equal((await box.call("p", "try", [], "ann")).value, 1);
  assert.deepEqual((await box.call("p", "all", [], "ann")).value, { a: 2 });
  assert.match(logs.map((l) => l.text).join(), /refused.*piece is full/);
}));

test("every runs again and again until it is stopped", withSandbox(async ({ box, rooms }) => {
  box.start("p", `const stop = every(100, () => { shared.add("n", 1); if (shared.get("n") === 3) stop(); })`, 1);
  await until(() => rooms.get("p", "n") === 3, "three turns");
  await wait(300);
  assert.equal(rooms.get("p", "n"), 3);
}));

test("join runs for people already here and for newcomers, leave for those who go", withSandbox(async ({ box, rooms }) => {
  box.join("p", "ann");
  box.start("p", `on("join", (who) => shared.push("in", who)); on("leave", (who) => shared.push("out", who))`, 1);
  await until(() => rooms.get("p", "in"), "the first join");
  box.join("p", "bob");
  box.leave("p", "ann");
  box.join("p", "cat");
  box.leave("p", "cat");
  await until(() => rooms.get("p", "out"), "the leave");
  assert.deepEqual(rooms.get("p", "in"), ["ann", "bob"]);
  assert.deepEqual(rooms.get("p", "out"), ["ann"]);
}));

test("random, now, log and console work, and nothing of the server is there", withSandbox(async ({ box, logs }) => {
  box.start("p", `
    handle("tools", () => {
      log("hello", { a: 1 }); console.log("again");
      const n = Array.from({ length: 200 }, () => random(6));
      return { low: Math.min(...n), high: Math.max(...n), part: random(), other: Math.random(), now: now() };
    });
    handle("missing", () => ["fetch", "process", "require", "setTimeout", "std", "os", "WebAssembly", "Worker", "Deno"].filter((k) => k in globalThis));`, 1);
  const { value } = await box.call("p", "tools", [], "ann");
  assert.equal(value.low, 0);
  assert.equal(value.high, 5);
  assert.ok(value.part >= 0 && value.part < 1 && value.part !== value.other);
  assert.ok(Math.abs(value.now - Date.now()) < 2000);
  assert.deepEqual(logs.map((l) => l.text), [`hello {"a":1}`, "again"]);
  assert.deepEqual((await box.call("p", "missing", [], "ann")).value, []);
}));

test("calls that cannot be answered say why", withSandbox(async ({ box, stops }) => {
  box.start("p", `${ECHO}; handle("bad", () => nope.x); handle("later", () => new Promise(() => {})); handle("huge", () => "x".repeat(1e5))`, 1);
  assert.deepEqual(await box.call("none", "echo", [], "ann"), { ok: false, error: "no such piece" });
  assert.deepEqual(await box.call("p", "nothing", [], "ann"), { ok: false, error: "no such handler" });
  assert.deepEqual(await box.call("p", "constructor", [], "ann"), { ok: false, error: "no such handler" });
  assert.deepEqual(await box.call("p", "echo", ["x".repeat(5000)], "ann"), { ok: false, error: "too big" });
  assert.deepEqual(await box.call("p", "later", [], "ann"), { ok: false, error: "no answer" });
  assert.deepEqual(await box.call("p", "huge", [], "ann"), { ok: false, error: "answer too big" });
  const bad = await box.call("p", "bad", [], "ann");
  assert.equal(bad.error, "failed");
  assert.match(bad.detail, /ReferenceError.*nope.*line 1/);
  assert.deepEqual(await box.call("p", "echo", ["still here \0 \ud800 好"], "ann"), { ok: true, value: "still here \0 \ud800 好" });
  assert.deepEqual(stops, []);
}));

test("a new version takes over: the old one stops and its late results are dropped", withSandbox(async ({ box, rooms, stops }) => {
  box.start("p", `every(100, () => shared.add("old", 1)); handle("what", () => { shared.set("late", 1); return "old"; })`, 1);
  await until(() => rooms.get("p", "old") >= 1, "the old version");
  const late = box.call("p", "what", [], "ann");
  await null; // The call is with the old version now. Its answer cannot be read before this test waits for something, however slow the machine is.
  box.start("p", `handle("what", () => "new")`, 2);
  const frozen = rooms.get("p", "old");
  assert.deepEqual(await late, { ok: false, error: "stopped" });
  assert.deepEqual(await box.call("p", "what", [], "ann"), { ok: true, value: "new" });
  await wait(300);
  assert.equal(rooms.get("p", "late"), undefined);
  assert.equal(rooms.get("p", "old"), frozen);
  box.stop("p");
  assert.deepEqual(await box.call("p", "what", [], "ann"), { ok: false, error: "no such piece" });
  assert.deepEqual(stops, []);
}));

test("when the child is killed, pieces come back by themselves and are not blamed", withSandbox(async ({ box, rooms, stops }) => {
  box.start("p", `${ECHO}; every(100, () => shared.add("n", 1))`, 1);
  for (let round = 0; round < 4; round++) {
    const before = rooms.get("p", "n") ?? 0;
    await until(() => rooms.get("p", "n") > before, "a turn");
    children().forEach((pid) => process.kill(pid, "SIGKILL"));
  }
  const before = rooms.get("p", "n");
  await until(() => rooms.get("p", "n") > before, "a turn after the last kill");
  assert.deepEqual(await box.call("p", "echo", [1], "ann"), { ok: true, value: 1 });
  assert.deepEqual(stops, []);
}));

test("when the child is killed during a call, that caller is told and the next one is served", withSandbox(async ({ box, stops }) => {
  box.start("p", `${ECHO}; handle("slow", () => { const end = Date.now() + 40; while (Date.now() < end); })`, 1);
  await box.call("p", "echo", [1], "ann");
  const lost = box.call("p", "slow", [], "ann");
  children().forEach((pid) => process.kill(pid, "SIGKILL"));
  assert.deepEqual(await lost, { ok: false, error: "crash" });
  assert.deepEqual(await box.call("p", "echo", [2], "ann"), { ok: true, value: 2 });
  assert.deepEqual(stops, []);
}));

test("dry run: good code passes, bad code gets an error a model can use", withSandbox(async ({ box, rooms }) => {
  assert.deepEqual(await box.dryRun(`${ECHO}; every(1000, () => shared.add("n")); on("join", (who) => shared.set(who, 1))`), { ok: true, handlers: ["echo"] });
  const cases = [
    ["const a = 1;\nlet = ;", "error", /SyntaxError.*line 2/],
    ["const a = 1;\n\nnope();", "error", /ReferenceError.*nope.*line 3/],
    ["every(1000, () => nope())", "error", /ReferenceError.*nope/],
    [`on("join", async () => { nope() })`, "error", /ReferenceError.*nope/],
    [`on("click", () => {})`, "error", /join.*leave/],
    [`every("soon", () => {})`, "error", /every/],
    [`handle("x", 5)`, "error", /handle/],
    ["for (;;);", "timeout", /too long/],
    ["const a = []; for (;;) a.push({})", "memory", /memory/],
    ["for (let i = 0; i < 1e4; i++) shared.set('k' + i, i)", "error", /too many writes/],
    ["for (let i = 0; i < 9; i++) every(1000, () => {})", "error", /at most 8/],
    ["//" + "x".repeat(30_000), "code", /too long/],
    ["throw null", "error", /null/],
  ];
  for (const [code, reason, error] of cases) {
    const answer = await box.dryRun(code);
    assert.equal(answer.ok, false, code.slice(0, 60));
    assert.equal(answer.reason, reason, `${code.slice(0, 60)}: ${answer.error}`);
    assert.match(answer.error, error);
    assert.ok(answer.error.length <= 300);
  }
  assert.equal((await box.dryRun(`shared.get("list").map((x) => x)`)).ok, false);
  assert.equal((await box.dryRun(`shared.get("list").map((x) => x)`, [["list", "[1]"]])).ok, true);
  assert.deepEqual(rooms.sent, []);
}));
