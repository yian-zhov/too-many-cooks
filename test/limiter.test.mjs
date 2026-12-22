import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLimiter } from "../server/limiter.mjs";
import { loadSalt, publicId } from "../server/identity.mjs";

test("a burst is allowed, then one at a time, each person for themselves", () => {
  let t = 0;
  const allows = createLimiter({ perSecond: 0.5, burst: 3, now: () => t });
  assert.deepEqual(Array.from({ length: 5 }, () => allows("ann")), [true, true, true, false, false]);
  assert.equal(allows("bob"), true);
  t = 1999;
  assert.equal(allows("ann"), false);
  t = 2000;
  assert.deepEqual([allows("ann"), allows("ann")], [true, false]);
  t = 1e6;
  assert.deepEqual(Array.from({ length: 4 }, () => allows("ann")), [true, true, true, false]);
});

test("a public id is stable, one-way, and different under another salt", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "salt-"));
  t.after(() => rm(dir, { recursive: true }));
  const file = join(dir, "salt");
  const salt = loadSalt(file);
  assert.equal(loadSalt(file), salt);
  assert.equal((await stat(file)).mode & 0o077, 0, "nobody else may read the salt");
  assert.ok((await readFile(file, "utf8")).length >= 64);
  const id = publicId(salt, "ann");
  assert.equal(publicId(salt, "ann"), id);
  assert.notEqual(publicId(salt, "bob"), id);
  assert.notEqual(publicId(salt, id), id, "a public id is no use as a private one");
  assert.notEqual(publicId(loadSalt(join(dir, "other")), "ann"), id);
  await writeFile(file, "");
  assert.throws(() => loadSalt(file), /salt/);
});
