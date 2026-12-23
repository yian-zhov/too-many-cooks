// Whether anybody is there to answer the questions that wait. A tab that works on one holds a tunnel to the provider and the stream of its
// page. A phone that sleeps loses both, and a moment later it may have them again, so only a while without either counts.
export const AWAY_MS = 15_000;

// `remote` are the cooks of server/remote-cook.mjs, `tabs` those of server/tabs.mjs.
// Returns the ids of the jobs whose question nobody came for, or whose tab is gone.
export function createAbsence({ remote, tabs, now = Date.now }) {
  // Since when nobody is there for it, or Infinity.
  function goneSince({ author, askedAt, tab, takenAt, line }) {
    if (tab === null) return askedAt;
    const noLine = line.openedAt === null ? takenAt : line.closedAt ?? Infinity;
    return Math.max(noLine, tabs.lostAt(author, tab));
  }
  return () => remote.asks().filter((ask) => now() - goneSince(ask) >= AWAY_MS).map((ask) => ask.jobId);
}
