// One game in a thread of its own, so that tools/eval-judge.mjs can end it.
import { parentPort, workerData } from "node:worker_threads";
import { play } from "./play.mjs";

process.on("unhandledRejection", () => {}); // A browser writes it to the console and goes on.
parentPort.postMessage(await play(workerData));
