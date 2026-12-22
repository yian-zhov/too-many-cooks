// Keeps the pack beside the event log: a line for each sticker that came, went or was taken down, and the counts in a file of their own, because those change all the time.
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createPack } from "./stickers.mjs";

function writeWhole(file, text) {
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
}

export function openPack(log, options = {}) {
  const file = `${log}.stickers.jsonl`, usesFile = `${log}.sticker-uses.json`;
  const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
  const gone = new Set(lines.filter(({ t }) => t === "drop").map(({ id }) => id));
  const made = lines.filter(({ t, id }) => t === "add" && !gone.has(id));
  const decided = new Map(lines.filter(({ t }) => t === "takedown" || t === "allow").map((line) => [line.id, line])); // The last word on each.
  const down = [...decided.values()].filter(({ t }) => t === "takedown");
  // What has left the pack is forgotten here, so the file does not grow for ever. What was taken down is not.
  if (gone.size) writeWhole(file, [...made, ...down].map((one) => `${JSON.stringify(one)}\n`).join(""));
  const uses = existsSync(usesFile) ? JSON.parse(readFileSync(usesFile, "utf8")) : {};
  const pack = createPack({ ...options, saved: { made, uses, down: down.map(({ id }) => id) }, write: (line) => appendFileSync(file, `${JSON.stringify(line)}\n`) });
  return {
    pack,
    save() {
      const now = pack.takeUses();
      if (now) writeWhole(usesFile, JSON.stringify(now));
    },
  };
}
