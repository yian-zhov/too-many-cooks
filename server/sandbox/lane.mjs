// The main process's end of one child process. It does one job at a time, so it is always known which piece is running.
import { spawn } from "node:child_process";
import { dirname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { readAnswer } from "./answer.mjs";
import { LIMITS } from "./limits.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const engine = fileURLToPath(import.meta.resolve("quickjs-emscripten-core"));
const MODULES = engine.slice(0, engine.lastIndexOf(`${sep}node_modules${sep}`) + `${sep}node_modules${sep}`.length);
const HEAP_MB = 128; // the child's own objects; the memory of the engines is not part of it

// No environment, and only the files it is made of. The permission model of Node 22 does not cover the network.
export const spawnChild = (args) => spawn(process.execPath, [
  "--permission", `--allow-fs-read=${HERE}${sep}*`, `--allow-fs-read=${MODULES}*`, `--max-old-space-size=${HEAP_MB}`, ...args,
], { cwd: HERE, env: {}, stdio: ["pipe", "pipe", "inherit"] });

export function createLane() {
  let child = null; // { process, ready }
  let generation = 0; // grows with every new child: whatever was opened in an older one is gone
  let settle = null; // of the job that is running

  function start() {
    const process = spawnChild([`${HERE}${sep}child.mjs`]);
    const boot = Promise.withResolvers();
    const me = { process, ready: boot.promise };
    let text = "";
    const bootTimer = setTimeout(() => process.kill("SIGKILL"), LIMITS.bootMs);
    const gone = () => {
      clearTimeout(bootTimer);
      boot.resolve(false);
      if (child !== me) return;
      child = null;
      settle?.({ fail: "crash" });
    };
    process.on("error", gone); // could not be started
    process.on("exit", gone);
    process.stdin.on("error", () => {}); // Written to while it was dying; "exit" tells the rest.
    process.stdout.setEncoding("utf8").on("data", (chunk) => {
      if (child !== me) return;
      text += chunk;
      if (text.length > LIMITS.output * 2) return kill("bad-output");
      const end = text.indexOf("\n");
      if (end < 0) return;
      const line = text.slice(0, end);
      text = text.slice(end + 1);
      if (line === `"ready"`) {
        clearTimeout(bootTimer);
        return boot.resolve(true);
      }
      settle?.(line);
    });
    generation++;
    child = me;
  }

  function kill(fail) {
    const dead = child;
    child = null;
    dead?.process.kill("SIGKILL");
    settle?.({ fail });
  }

  // Resolves to what the run did (see answer.mjs) or to { fail }, never rejects. The caller waits for it before the next one.
  async function run(job) {
    if (!child) start();
    const me = child;
    if (!(await me.ready) || child !== me) return { fail: "down" };
    const { promise, resolve } = Promise.withResolvers();
    // After a pause of this process the answer may be here already, unread: look at the pipe once before the kill.
    const timer = setTimeout(() => setImmediate(() => { if (settle === resolve) kill("timeout"); }), job.ms + LIMITS.graceMs);
    settle = resolve;
    child.process.stdin.write(`${JSON.stringify(job)}\n`);
    const answer = await promise;
    settle = null;
    clearTimeout(timer);
    return typeof answer === "string" ? readAnswer(answer) : answer;
  }

  return {
    run,
    drop(id) { child?.process.stdin.write(`${JSON.stringify({ drop: id })}\n`); },
    close: () => kill("stopped"),
    get generation() { return generation; },
    holds: (opened) => child !== null && opened === generation,
  };
}
