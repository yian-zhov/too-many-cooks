// Errors that a piece's browser script threw while the script's author was watching, for whoever changes the piece next.
// The text comes from a browser that runs strangers' code: it is only ever shown to the model, as data.
export const FAULTS_EACH = 5, FAULT_CHARS = 300;

// `authorOf(run)` is who wrote that script. Others may have changed the looks of the piece since.
export function createFaults({ pieces, authorOf }) {
  const byRun = new Map(); // run -> the errors of that script

  function add(author, run, text) {
    const there = new Set(Object.values(pieces()).map((p) => p.run));
    if (typeof text !== "string" || !text.trim() || !there.has(run) || authorOf(run) !== author) return false;
    for (const id of byRun.keys()) if (!there.has(id)) byRun.delete(id);
    byRun.set(run, [...new Set([...of(run), text.trim().slice(0, FAULT_CHARS)])].slice(0, FAULTS_EACH));
    return true;
  }
  const of = (run) => byRun.get(run) ?? [];

  return { add, of };
}
