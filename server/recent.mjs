// The answers of the last ten minutes, for whoever says that one of them did not help.
const KEEP_MS = 10 * 60_000, MOST = 1000;

export function createRecent({ now }) {
  let answers = []; // { jobId, author, prompt, plan, changes, at }

  const fresh = () => answers.filter((a) => now() - a.at < KEEP_MS);
  return {
    // `changes` are the edits of an answer, or "" if it was whole new code.
    add(answer) { answers = [...fresh(), { ...answer, at: now() }].slice(-MOST); },
    find: (author, jobId) => fresh().find((a) => a.jobId === jobId && a.author === author),
  };
}
