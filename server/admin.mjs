// The keeper's way in: one secret from ADMIN_KEY or ADMIN_KEY_FILE, sessions, and the desk over HTTP. Everything under /admin comes here before anything else.
// Tries are not counted. A limit for everyone would let any stranger lock the keeper out, and there is no address to tell people apart by.
// A key this long cannot be guessed instead, so the server does not start with a shorter one.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { hasPart, sendPart } from "./admin-page.mjs";
import { readJson, send } from "./http.mjs";

export const MIN_KEY = 32; // characters
export const SESSION_MS = 12 * 60 * 60_000;
const MAX_BODY = 1000;
const COOKIE = "keeper", FRESH = { "cache-control": "no-store" };
const DONE = { ok: 200, unknown: 404, state: 409 };

export const isAdminPath = (path) => path === "/admin" || path.startsWith("/admin/");

// The key, undefined if there is none, or an error that does not quote it.
// A file is for containers: whoever may inspect one sees its environment.
export function readAdminKey({ ADMIN_KEY, ADMIN_KEY_FILE }) {
  if (ADMIN_KEY !== undefined && ADMIN_KEY_FILE !== undefined) throw new Error("Set ADMIN_KEY or ADMIN_KEY_FILE, not both");
  const [name, key] = ADMIN_KEY_FILE === undefined ? ["ADMIN_KEY", ADMIN_KEY] : ["ADMIN_KEY_FILE", readFileSync(ADMIN_KEY_FILE, "utf8").replace(/[\r\n]+$/, "")];
  if (key !== undefined && key.length < MIN_KEY) throw new Error(`${name} needs at least ${MIN_KEY} characters; leave it out to have no admin page`);
  return key;
}

// Returns the handler (req, res, url, site), where `site` comes from origins.mjs. Without a key nothing is there.
export function createAdmin({ key, desk, now = Date.now }) {
  if (key === undefined) return (req, res) => send(res, 404, {});
  const pepper = randomBytes(32), sessions = new Map(); // hash of the token -> when it ends. The token itself is only in the keeper's browser.
  const digest = (text) => createHmac("sha256", pepper).update(text).digest(); // Two of these have the same length, whatever was typed.
  const expected = digest(key);
  const hash = (token) => createHash("sha256").update(token).digest("hex");

  const tokenOf = (req) => (req.headers.cookie ?? "").split(";").map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) ?? "";
  const isKeeper = (req) => (sessions.get(hash(tokenOf(req))) ?? 0) > now();
  const cookie = (token, seconds, origin) => ({ "set-cookie": `${COOKIE}=${token}; Path=/admin; Max-Age=${seconds}; HttpOnly; SameSite=Strict${origin.startsWith("https:") ? "; Secure" : ""}` });

  function login(res, given, origin) {
    if (typeof given !== "string" || !timingSafeEqual(digest(given), expected)) return send(res, 401, { error: "key" }, FRESH);
    for (const [old, end] of sessions) if (end <= now()) sessions.delete(old);
    const token = randomBytes(32).toString("base64url");
    sessions.set(hash(token), now() + SESSION_MS);
    return send(res, 200, {}, { ...FRESH, ...cookie(token, SESSION_MS / 1000, origin) });
  }

  const reads = {
    "/admin/list": () => desk.list(),
    "/admin/item": (query) => desk.item(query.get("kind"), query.get("id")),
  };
  const writes = {
    "/admin/logout"(req, res, body, origin) {
      sessions.delete(hash(tokenOf(req)));
      return send(res, 200, {}, { ...FRESH, ...cookie("", 0, origin) });
    },
    "/admin/act"(req, res, { kind, id, action }) {
      const result = desk.act(kind, id, action);
      return send(res, DONE[result], result === "ok" ? {} : { error: result }, FRESH);
    },
  };

  return async function admin(req, res, { pathname, searchParams }, site) {
    if (req.method === "GET" && hasPart(pathname)) return sendPart(res, pathname, site);
    const origin = site.shell;
    const read = req.method === "GET" && Object.hasOwn(reads, pathname), write = req.method === "POST" && Object.hasOwn(writes, pathname);
    const entering = req.method === "POST" && pathname === "/admin/login";
    if (!read && !write && !entering) return send(res, 404, {});
    if (!read && req.headers.origin !== origin) return send(res, 403, { error: "origin" });
    if (!entering && !isKeeper(req)) return send(res, 401, { error: "login" }, FRESH);
    if (read) {
      const found = reads[pathname](searchParams);
      return found ? send(res, 200, found, FRESH) : send(res, 404, { error: "unknown" }, FRESH);
    }
    const body = await readJson(req, MAX_BODY).catch(() => null);
    if (!body) return send(res, 400, { error: "body" });
    return entering ? login(res, body.key, origin) : writes[pathname](req, res, body, origin);
  };
}
