// The keeper's page and its parts, from public/admin/. Whoever knows the address may load them: they hold the form for the key and nothing that was reported.
import { readFile } from "node:fs/promises";

const PARTS = {
  "/admin": ["index.html", "text/html"],
  "/admin/admin.js": ["admin.js", "text/javascript"],
  "/admin/draw.js": ["draw.js", "text/javascript"],
  "/admin/preview.js": ["preview.js", "text/javascript"],
  "/admin/admin.css": ["admin.css", "text/css"],
};

export const hasPart = (path) => Object.hasOwn(PARTS, path);

export async function sendPart(res, path, { stage, shellPolicy }) {
  const [file, type] = PARTS[path], text = await readFile(new URL(`../public/admin/${file}`, import.meta.url), "utf8");
  res.writeHead(200, { "content-type": `${type}; charset=utf-8`, "content-security-policy": shellPolicy, "cache-control": "no-cache" }).end(text.replace("__STAGE__", () => stage));
}
