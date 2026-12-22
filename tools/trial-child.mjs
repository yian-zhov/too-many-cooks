// One part of a trial in a process of its own: { kind, html, check, next } on stdin, the outcome on stdout. See tools/trial-apart.mjs.
import { text } from "node:stream/consumers";
import { playPart } from "./play.mjs";

const { kind, html, check, next } = JSON.parse(await text(process.stdin));
const print = process.stdout.write.bind(process.stdout), leave = process.exit.bind(process);
// The model's code can reach the real global object. These are the short ways to the network from there.
for (const name of ["fetch", "WebSocket", "EventSource", "process"]) delete globalThis[name];
for (const name of Object.keys(console)) console[name] = () => {};
const answer = await playPart(kind, html, check, next);
print(JSON.stringify({ answer }), () => leave(0));
