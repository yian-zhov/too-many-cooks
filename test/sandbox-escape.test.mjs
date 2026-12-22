// Ways out: from the engine to its host, and from the child process to the machine.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { text } from "node:stream/consumers";
import { withSandbox, children, ECHO } from "./sandbox-kit.mjs";
import { spawnChild } from "../server/sandbox/lane.mjs";

test("the usual escapes find no host behind the engine", withSandbox(async ({ box, stops }) => {
  const roots = [
    "this", "globalThis", `Function("return this")()`, `(0, eval)("this")`, `[].constructor.constructor("return this")()`,
    "log.constructor('return this')()", "shared.get.constructor('return this')()", "Object.getPrototypeOf(async () => {}).constructor('return this')()",
    "(() => { try { null.x } catch (e) { return e.constructor.constructor('return this')() } })()",
    "(() => { try { (function f() { f() })() } catch (e) { return e.constructor.constructor('return this')() } })()",
  ];
  box.start("evil", `
    handle("root", async (who, i) => {
      const g = (await [${roots.map((r) => `() => ${r}`).join()}][i]()) ?? globalThis;
      return { same: g === globalThis, found: ["process", "require", "module", "Buffer", "fetch", "WebAssembly", "std", "os", "setInterval"].filter((k) => k in g) };
    });
    handle("load", async () => { const out = []; for (const name of ["fs", "node:fs", "std", "os", "./child.mjs", "/etc/passwd"]) out.push(await import(name).then(() => "loaded", () => "refused")); return out; });
    handle("frames", () => { Error.prepareStackTrace = (e, frames) => frames; const e = new Error(); return typeof e.stack; });
    handle("args", (...args) => args.map((a) => a?.constructor?.constructor === Function || a?.constructor === String));
  `, 1);
  for (let i = 0; i < roots.length; i++) assert.deepEqual((await box.call("evil", "root", [i], "ann")).value, { same: true, found: [] }, roots[i]);
  assert.deepEqual((await box.call("evil", "load", [], "ann")).value, Array(6).fill("refused"));
  assert.deepEqual((await box.call("evil", "args", [{}], "ann")).value, [true, true]);
  assert.equal((await box.call("evil", "frames", [], "ann")).ok, true);
  assert.deepEqual(stops, []);
}));

test("pieces cannot see each other", withSandbox(async ({ box }) => {
  box.start("a", `globalThis.mine = 1; Object.prototype.leak = 1; ${ECHO}`, 1);
  assert.equal((await box.call("a", "echo", [1], "ann")).ok, true);
  box.start("b", `handle("look", () => [typeof mine, typeof ({}).leak])`, 1);
  assert.deepEqual((await box.call("b", "look", [], "ann")).value, ["undefined", "undefined"]);
}));

test("the running child has no environment variables", withSandbox(async ({ box }) => {
  process.env.SANDBOX_TEST_SECRET = "do-not-leak";
  box.start("p", ECHO, 1);
  await box.call("p", "echo", [1], "ann");
  const [pid] = children();
  assert.equal(readFileSync(`/proc/${pid}/environ`, "utf8"), "");
}));

// As if someone had already broken out of the engine: plain Node code, started the way the child is.
async function inside(code) {
  const child = spawnChild(["--input-type=module", "--eval", `const out = await (async () => { ${code} })(); console.log(JSON.stringify(out));`]);
  return JSON.parse(await text(child.stdout));
}
const REFUSED = "ERR_ACCESS_DENIED";

test("code that broke out of the engine still gets no files, processes, workers or environment", async () => {
  const out = await inside(`
    const fs = await import("node:fs"), cp = await import("node:child_process"), wt = await import("node:worker_threads");
    const tryIt = (fn) => { try { fn(); return "allowed"; } catch (e) { return e.code; } };
    return {
      env: Object.keys(process.env),
      passwd: tryIt(() => fs.readFileSync("/etc/passwd")),
      app: tryIt(() => fs.readFileSync(${JSON.stringify(new URL("../server/index.mjs", import.meta.url).pathname)})),
      data: tryIt(() => fs.readdirSync(${JSON.stringify(new URL("..", import.meta.url).pathname)})),
      environ: tryIt(() => fs.readFileSync("/proc/" + process.ppid + "/environ")),
      write: tryIt(() => fs.writeFileSync("/tmp/x", "x")),
      spawn: tryIt(() => cp.spawnSync("id")),
      worker: tryIt(() => new wt.Worker("1", { eval: true })),
      kill: tryIt(() => process.kill(process.ppid, 0)),
    };`);
  const { env, kill, ...rest } = out;
  assert.deepEqual(env, []);
  assert.deepEqual(rest, { passwd: REFUSED, app: REFUSED, data: REFUSED, environ: REFUSED, write: REFUSED, spawn: REFUSED, worker: REFUSED });
  assert.equal(kill, "allowed"); // Known gap: the permission model does not cover signals.
});

// This one records a gap, so nobody believes the permission model closes it. The engine has no network of its own;
// what cuts off code that broke out of the engine has to come from the machine.
test("the permission model does not cut the network on Node 22", { skip: Number(process.versions.node.split(".")[0]) !== 22 }, async () => {
  const server = createServer((req, res) => res.end("reached")).listen(0, "127.0.0.1");
  await new Promise((resolve) => { server.once("listening", resolve); });
  try {
    assert.equal(await inside(`return (await fetch("http://127.0.0.1:${server.address().port}")).text();`), "reached");
  } finally {
    server.close();
  }
});
