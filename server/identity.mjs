// A browser makes up a private id ("me"), and whoever knows it can vote and write as that person.
// So the rest of the server, the event log and everyone else only ever see a public id made from it.
import { createHmac, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const SALT_BYTES = 32;

// The salt is kept, so people stay who they were in the event log after a restart.
export function loadSalt(file) {
  if (!existsSync(file)) writeFileSync(file, randomBytes(SALT_BYTES).toString("hex"), { mode: 0o600 });
  const salt = readFileSync(file, "utf8");
  if (salt.length !== SALT_BYTES * 2) throw new Error(`${file} does not hold a whole salt`);
  return salt;
}

// Turns an API key into a mark that tells whether two prompts were paid with the same one, and nothing else. The salt is made anew at every
// start and kept nowhere, so a mark is worth nothing outside this process. Marks stay in memory: never in a file, the output or a broadcast.
export function createKeyMark() {
  const salt = randomBytes(SALT_BYTES);
  return (apiKey) => createHmac("sha256", salt).update(apiKey).digest("base64url");
}

export const publicId = (salt, me) => createHmac("sha256", salt).update(me).digest("base64url").slice(0, 22);
