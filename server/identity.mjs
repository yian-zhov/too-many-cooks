// A browser makes up a private id ("me"), and whoever knows it can vote and write as that person.
// So the rest of the server, the event log and everyone else only ever see a public id made from it.
import { createHmac, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";

const SALT_BYTES = 32;

// The salt is kept, so people stay who they were in the event log after a restart.
export function loadSalt(file) {
  if (!existsSync(file)) writeFileSync(file, randomBytes(SALT_BYTES).toString("hex"), { mode: 0o600 });
  const salt = readFileSync(file, "utf8");
  if (salt.length !== SALT_BYTES * 2) throw new Error(`${file} does not hold a whole salt`);
  return salt;
}

// Where a request comes from. Behind a proxy every connection is the proxy's, which then says in X-Client-IP who the visitor is. Anyone can
// send such a header, so it counts only if the server was told that a proxy sets it. Then a request without it is a mistake in the setup.
export function addressOf({ headers, socket }, isTold) {
  if (!isTold) return socket.remoteAddress;
  const address = headers["x-client-ip"];
  if (!isIP(address)) throw new Error("TRUST_CLIENT_IP is set, but the proxy sent no address in X-Client-IP");
  return address;
}

// Whoever has an IPv6 address has a whole /64 of them, so its first four groups are what counts. An IPv4 address may come written as an IPv6 one.
export function networkOf(address) {
  const [, plain] = address.match(/^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/i) ?? [];
  if (plain) return plain;
  const [front, back = []] = address.split("%")[0].split("::").map((part) => (part ? part.split(":") : []));
  const groups = [...front, ...Array(8 - front.length - back.length).fill("0"), ...back];
  return groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(":");
}

// Turns an address into a mark that tells whether two requests came from the same network, and nothing else. The salt is made anew at every
// start and kept nowhere, so a mark is worth nothing outside this process. Marks stay in memory: never in a file, the output or a broadcast.
export function createAddressMark() {
  const salt = randomBytes(SALT_BYTES);
  return (address) => createHmac("sha256", salt).update(networkOf(address)).digest("base64url");
}

export const publicId = (salt, me) => createHmac("sha256", salt).update(me).digest("base64url").slice(0, 22);
