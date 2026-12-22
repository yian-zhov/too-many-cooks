// The child process: takes one job per line from the main process and answers each with one line.
import { createInterface } from "node:readline";
import { openInstance } from "./engine.mjs";

const instances = new Map(); // id -> run
const say = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

say("ready");
for await (const line of createInterface({ input: process.stdin })) {
  const { drop, id, ...job } = JSON.parse(line);
  if (drop !== undefined) {
    instances.delete(drop);
    continue;
  }
  if (job.code !== undefined) instances.set(id, await openInstance());
  const answer = instances.get(id)(job);
  if (answer.fail) instances.delete(id);
  say(answer);
}
