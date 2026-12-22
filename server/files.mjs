// The files browsers are sent. They are read and compressed once, when the server starts: after an upgrade everyone who has a page open
// loads it at the same moment. A file's address has a hash of what is in it, so browsers keep it for good and ask only for what changed.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const FOREVER = "public, max-age=31536000, immutable", ASK = "no-cache";

export const takesGzip = (req) => /\bgzip\b/.test(req.headers["accept-encoding"]);

export function packed(content) {
  const text = Buffer.from(content);
  return { text, small: gzipSync(text), hash: createHash("sha256").update(text).digest("hex").slice(0, 16) };
}

// `keep` says that what is at this address never changes. Everything else is asked about each time, and sent only if it is another one.
export function sendPacked(req, res, { text, small, hash }, { keep = false, ...headers }) {
  const etag = `W/"${hash}"`, zipped = takesGzip(req); // Weak, because it stands for both forms.
  const all = { ...headers, etag, vary: "accept-encoding", "cache-control": keep ? FOREVER : ASK };
  if (req.headers["if-none-match"] === etag) return res.writeHead(304, all).end();
  res.writeHead(200, { ...all, ...(zipped && { "content-encoding": "gzip" }) }).end(zipped ? small : text);
}

export function createFiles(dir, names) {
  const files = new Map(names.map((name) => [name, packed(readFileSync(join(dir, name)))]));
  const get = (name) => files.get(name), addressOf = (name) => `/${name}?v=${get(name).hash}`;
  return {
    get, addressOf,
    // For a browser, which address to use for each script that another one imports by its name. A library is not imported but fetched.
    imports: () => JSON.stringify({ imports: Object.fromEntries(names.filter((name) => /^[^/]+\.js$/.test(name)).map((name) => [`/${name}`, addressOf(name)])) }),
    // The same for the files a page names itself.
    addressed: (html) => html.replace(/(?<= (?:href|src)=")\/([^"]+)(?=")/g, (path, name) => (files.has(name) ? addressOf(name) : path)),
  };
}
