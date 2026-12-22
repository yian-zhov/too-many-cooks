// Real sandboxes for the tests: the real engine in a real child process, on top of the real shared data.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSandbox } from "../server/sandbox/index.mjs";

export const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export async function until(check, what, ms = 8000) {
  const end = performance.now() + ms;
  while (!check()) {
    assert.ok(performance.now() < end, `gave up waiting for ${what}`);
    await wait(5);
  }
}

// A stand-in for the page's data: the interface the sandbox asks for, without limits of its own.
function createRooms() {
  const rooms = new Map(), sent = [];
  const roomOf = (piece) => rooms.get(piece) ?? rooms.set(piece, new Map()).get(piece);
  const steps = {
    set: (room, key, json) => (json === "null" ? room.delete(key) : room.set(key, json)),
    add: (room, key, json) => room.set(key, String(Number(room.get(key) ?? 0) + Number(json))),
    push: (room, key, json) => room.set(key, JSON.stringify([...JSON.parse(room.get(key) ?? "[]"), JSON.parse(json)])),
  };
  return {
    sent,
    read: (piece) => [...roomOf(piece)],
    write: (piece, ops) => ops.map(([op, key, json]) => {
      if (key === "refused") return "piece is full";
      if (op === "send") sent.push(JSON.parse(json));
      else steps[op](roomOf(piece), key, json);
      return true;
    }),
    get: (piece, key) => { const json = roomOf(piece).get(key); return json === undefined ? undefined : JSON.parse(json); },
    put: (piece, key, value) => roomOf(piece).set(key, JSON.stringify(value)),
  };
}

export const children = () => readFileSync(`/proc/self/task/${process.pid}/children`, "utf8").split(" ").filter(Boolean).map(Number);

// Runs one test with a sandbox, and fails it if this process ever stopped answering for long.
export const withSandbox = (body, { stall = 200 } = {}) => async (t) => {
  const stops = [], logs = [];
  const rooms = createRooms();
  const box = createSandbox({ state: rooms, onStop: (stop) => stops.push(stop), onLog: (line) => logs.push(line) });
  let last = performance.now(), worst = 0;
  const beat = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; }, 5);
  try {
    await body({ box, rooms, stops, logs, t });
  } finally {
    clearInterval(beat);
    box.close();
  }
  worst = Math.max(worst, performance.now() - last);
  t.diagnostic(`longest pause of the main process: ${worst.toFixed(0)} ms`);
  assert.ok(worst < stall, `the main process stood still for ${worst.toFixed(0)} ms`);
};

export const ECHO = `handle("echo", (who, x) => x)`;
