// Tries a change without a browser, for the eval. A model wrote the code, and the eval runs where there is network and a key,
// so every part runs in a process of its own: no environment, no key (keys are never passed on), no files but the project's,
// no child processes, no threads, 200 MB, 20 seconds.
// What is left: Node's permission model does not cover the network. Code that sets out to break free of the pretended browser
// can still open connections (through import("node:net")), but finds nothing there to send but itself and the project's files.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tryPiece } from "../public/trial-play.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url)), CHILD = fileURLToPath(new URL("./trial-child.mjs", import.meta.url));
const MOST_BYTES = 100_000;

export function partApart(order, ms = 20_000) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--permission", `--allow-fs-read=${ROOT}*`, "--max-old-space-size=200", "--disable-warning=SecurityWarning", CHILD], { cwd: ROOT, env: {}, stdio: ["pipe", "pipe", "ignore"] });
    let out = "", late = false;
    const alarm = setTimeout(() => { late = true; child.kill("SIGKILL"); }, ms);
    child.stdout.setEncoding("utf8").on("data", (d) => { out += d; if (out.length > MOST_BYTES) child.kill("SIGKILL"); });
    child.stdin.on("error", () => {}); // It died before it had read everything; "close" tells.
    child.once("close", (code) => {
      clearTimeout(alarm);
      if (late) return resolve({ hangs: true });
      if (code !== 0) return resolve(null);
      resolve(JSON.parse(out).answer);
    });
    child.stdin.end(JSON.stringify(order));
  });
}

// At most `most` processes at once, however many changes wait. What tryOut in server/kitchen.mjs asks for.
export function createTrier({ most = 2, ms } = {}) {
  const line = [];
  let running = 0;
  const pump = () => {
    if (running >= most || !line.length) return;
    running++;
    const { order, resolve } = line.shift();
    partApart(order, ms).then((r) => { running--; resolve(r); pump(); });
  };
  const part = (kind, html, check, next) => new Promise((resolve) => { line.push({ order: { kind, html, check, next }, resolve }); pump(); });
  return (draft) => tryPiece(draft, part);
}
