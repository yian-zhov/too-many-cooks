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

export const publicId = (salt, me) => createHmac("sha256", salt).update(me).digest("base64url").slice(0, 22);
