// The limits in front of the server are named by path. A path that the server no longer has would leave its successor without a limit.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const limits = read("deploy/common.caddy").match(/^\(limits\) \{[\s\S]*?^\}/m)[0];
const paths = [...limits.matchAll(/^\s*path (.+)$/gm)].flatMap(([, list]) => list.trim().split(/\s+/));

test("every path with a limit of its own in Caddy is one that the server answers", () => {
  const server = ["index", "admin", "wire"].map((name) => read(`server/${name}.mjs`)).join("\n");
  assert.ok(paths.length >= 9, paths.join(" "));
  assert.deepEqual(paths.filter((path) => !server.includes(path.replace(/\*$/, ""))), []);
});

test("whatever makes a model work, checks a key or reports has a limit", () => {
  const needed = ["/prompt", "/sticker", "/translate", "/key-ticket", "/report", "/take", "/answer", "/wire/*", "/events", "/admin/login"];
  assert.deepEqual(needed.filter((path) => !paths.includes(path)), []);
});
