// The five suites in one shape: { id, start, steps: [{ prompt } or { again: true }], ...what the judge needs }.
import { createWorld } from "../server/world.mjs";
import { CASES } from "./eval-cases.mjs";
import { KEEP_CASES } from "./eval-keep-cases.mjs";
import { PAGE_CASES } from "./eval-page-cases.mjs";
import { eventsOf, SOMEONE } from "./eval-scenes.mjs";
import { STICKER_CASES } from "./eval-sticker-cases.mjs";
import { TRIAGE_CASES } from "./eval-triage-cases.mjs";
import { TURN_CASES } from "./eval-turn-cases.mjs";

const startOf = (pieces) => Object.values(pieces).map(({ name, box, html }) => ({ name, box, html, author: SOMEONE, prompt: `add the ${name}` }));

export const SUITES = {
  triage: TRIAGE_CASES.map((c) => ({ ...c, steps: [{ prompt: c.prompt }] })),
  edit: [...TURN_CASES, ...KEEP_CASES],
  page: PAGE_CASES,
  sticker: STICKER_CASES,
  new: CASES.map((c) => ({ ...c, start: startOf(c.pieces), steps: [{ prompt: c.prompt }] })),
};

export const worldOf = ({ start }) => createWorld({ history: eventsOf(start) });

export function caseOf(suite, id) {
  const found = Object.hasOwn(SUITES, suite) && SUITES[suite].find((c) => c.id === id);
  if (!found) throw new Error(`there is no case ${id} in suite ${suite}`);
  return found;
}
