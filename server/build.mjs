// Which version of the site this is, for pages that were open while it was replaced: a mark of all that browsers are sent.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// `dir` is the folder with the files, `more` whatever else a page is made from.
export function buildOf(dir, ...more) {
  const hash = createHash("sha256");
  const add = (part) => hash.update(`${part.length} `).update(part);
  for (const file of readdirSync(dir, { recursive: true }).sort()) {
    const path = join(dir, file);
    if (statSync(path).isFile()) { add(file); add(readFileSync(path)); }
  }
  more.forEach(add);
  return hash.digest("hex").slice(0, 16);
}
