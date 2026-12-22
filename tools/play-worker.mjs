// One game in a thread of its own, so that tools/eval-judge.mjs can end it.
import { parentPort, workerData } from "node:worker_threads";
import { play, relay } from "./play.mjs";

process.on("unhandledRejection", () => {}); // A browser writes it to the console and goes on.
parentPort.postMessage(typeof workerData === "string" ? await play(workerData) : await relay(workerData.was, workerData.is));
