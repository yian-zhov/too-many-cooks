// The keeper's key, from the environment or from a file.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readAdminKey } from "../server/admin.mjs";

const KEY = "k".repeat(32);

async function fileWith(t, text) {
  const dir = await mkdtemp(join(tmpdir(), "cooks-")), file = join(dir, "admin_key");
  t.after(() => rm(dir, { recursive: true }));
  await writeFile(file, text);
  return file;
}

test("the key comes from ADMIN_KEY or from the file that ADMIN_KEY_FILE names, without the end of its line", async (t) => {
  assert.equal(readAdminKey({}), undefined);
  assert.equal(readAdminKey({ ADMIN_KEY: KEY }), KEY);
  for (const end of ["", "\n", "\r\n"]) assert.equal(readAdminKey({ ADMIN_KEY_FILE: await fileWith(t, KEY + end) }), KEY, JSON.stringify(end));
  assert.equal(readAdminKey({ ADMIN_KEY_FILE: await fileWith(t, ` ${KEY}\n`) }), ` ${KEY}`, "only the end of the line goes");
});

test("a key that is too short, a file that is not there and two keys at once stop the start, and no message quotes a key", async (t) => {
  const short = "MARKED".padEnd(31, "x");
  const refused = (env, message) => assert.throws(() => readAdminKey(env), (err) => message.test(err.message) && !err.message.includes("MARKED") && !err.message.includes(KEY));
  refused({ ADMIN_KEY: short }, /^ADMIN_KEY needs at least 32 characters/);
  refused({ ADMIN_KEY_FILE: await fileWith(t, `${short}\n\n`) }, /^ADMIN_KEY_FILE needs at least 32 characters/);
  refused({ ADMIN_KEY_FILE: await fileWith(t, "") }, /^ADMIN_KEY_FILE needs at least 32 characters/);
  refused({ ADMIN_KEY_FILE: join(tmpdir(), "cooks-no-such-file") }, /ENOENT/);
  refused({ ADMIN_KEY: KEY, ADMIN_KEY_FILE: await fileWith(t, KEY) }, /^Set ADMIN_KEY or ADMIN_KEY_FILE, not both/);
  refused({ ADMIN_KEY: "", ADMIN_KEY_FILE: await fileWith(t, KEY) }, /not both/);
});
