// Nothing on the server's side can ask a provider with a key.
import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("the server has no code that takes or uses a key", async () => {
  for (const name of (await readdir(new URL("../server", import.meta.url), { recursive: true })).filter((path) => path.endsWith(".mjs"))) {
    const code = await read(`server/${name}`);
    assert.doesNotMatch(code, /key-cook|from "\.\.\/tools|\bbearer\b|[^\w.]fetch\(/, name);
    if (name !== "index.mjs") assert.doesNotMatch(code, /apiKey/, name);
  }
  assert.deepEqual((await read("server/index.mjs")).match(/.*apiKey.*/g).map((line) => line.trim()), [`if (Object.hasOwn(body, "apiKey")) return send(res, 400, { error: "old" });`]);
});

test("the image holds nothing of the tools, and the server gets no proxy for requests of its own", async () => {
  for (const file of ["Dockerfile", ".dockerignore"]) assert.doesNotMatch(await read(file), /tools|key-cook/, file);
  assert.doesNotMatch(await read("compose.yaml"), /HTTPS_PROXY|USE_ENV_PROXY/);
});
