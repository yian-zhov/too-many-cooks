// What visitors have reported. Pure state; `write` keeps a line for each report, and openReports a file of them.
// Who reported is kept so that one person counts once. It stays in here and in that file: nothing that is handed out names anyone.
import { appendFileSync, existsSync, readFileSync } from "node:fs";

export const REASONS = ["illegal", "privacy", "scam", "other"];
export const MOST_REPORTERS = 200; // for one thing, until the keeper has looked: anyone can make up new ids
export const NOTE_CHARS = 300;

const keyOf = (kind, id) => `${kind}:${id}`;

export function createReports({ saved = [], write = () => {}, now = Date.now }) {
  const things = new Map(); // key -> { kind, id, reports, seen }; the first `seen` reports came before the keeper chose to ignore them
  const known = new Set(); // key and reporter

  function apply({ t, kind, id, who, reason, note, at }) {
    const key = keyOf(kind, id), one = things.get(key) ?? { kind, id, reports: [], seen: 0 };
    if (t === "ignore") return things.set(key, { ...one, seen: one.reports.length });
    known.add(`${key}\n${who}`);
    things.set(key, { ...one, reports: [...one.reports, { reason, note, at }] });
  }
  saved.forEach(apply);

  const keep = (line) => { write(line); apply(line); };
  const told = ({ kind, id, reports, seen }) => ({ kind, id, reports, ignored: reports.length > 0 && seen === reports.length });

  return {
    add(who, { kind, id, reason, note }) {
      const key = keyOf(kind, id), one = things.get(key);
      if (known.has(`${key}\n${who}`) || (one && one.reports.length - one.seen >= MOST_REPORTERS)) return;
      keep({ t: "report", kind, id, who, reason, note, at: now() });
    },
    // The thing leaves the open ones until someone new reports it. Its version stays the same, but its shared data does not.
    ignore: (kind, id) => keep({ t: "ignore", kind, id, at: now() }),
    // { kind, id, reports: [{ reason, note, at }], ignored }
    of: (kind, id) => told(things.get(keyOf(kind, id)) ?? { kind, id, reports: [], seen: 0 }),
    all: () => [...things.values()].map(told),
  };
}

export function openReports(log) {
  const file = `${log}.reports.jsonl`;
  const saved = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
  return createReports({ saved, write: (line) => appendFileSync(file, `${JSON.stringify(line)}\n`, { mode: 0o600 }) });
}
