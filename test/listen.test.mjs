// Where the server listens, and how it stops: what a container needs, without opening anything up for those who start it by hand.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";

const outside = Object.values(networkInterfaces()).flat().find((one) => one.family === "IPv4" && !one.internal)?.address;

async function start(t, dir, env = {}) {
  const child = spawn(process.execPath, ["server/index.mjs"], { env: { PATH: process.env.PATH, PORT: 0, EVENT_LOG: join(dir, "events.jsonl"), DEMO: "1", DEMO_PACE: "0.01", ...env }, stdio: ["ignore", "pipe", "inherit"] });
  const gone = new Promise((ok) => child.once("exit", (code, signal) => ok({ code, signal })));
  const stop = () => { child.kill("SIGTERM"); return gone; };
  t.after(stop);
  const said = await new Promise((ok, no) => { child.stdout.once("data", ok); child.once("exit", () => no(new Error("server died"))); });
  return { port: String(said).match(/^http:\/\/localhost:(\d+) /)[1], stop };
}
async function dirFor(t) {
  const dir = await mkdtemp(join(tmpdir(), "cooks-"));
  t.after(() => rm(dir, { recursive: true }));
  return dir;
}

test("only this machine can reach the server, unless LISTEN_HOST says otherwise", { skip: !outside && "no address besides loopback" }, async (t) => {
  const quiet = await start(t, await dirFor(t));
  assert.equal((await fetch(`http://127.0.0.1:${quiet.port}/`)).status, 200);
  await assert.rejects(fetch(`http://${outside}:${quiet.port}/`), (err) => err.cause.code === "ECONNREFUSED");
  const open = await start(t, await dirFor(t), { LISTEN_HOST: "0.0.0.0" });
  assert.equal((await fetch(`http://${outside}:${open.port}/`)).status, 200);
});
