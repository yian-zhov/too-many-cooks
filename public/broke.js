// Passes on what my own scripts throw, so that whoever changes the piece next is told: each error once, a few for each script.
// Someone else may have changed the looks of the piece since, so the stage tells of the version on screen and of the job its script is from.
// It comes from the stage, where the crowd's code runs, so nothing about it is taken for granted.
const EACH = 5, MOST_CHARS = 300;

export function createBroke({ isMine, post }) {
  const sent = new Map(); // run -> its errors so far

  return function take(news) {
    if (!Array.isArray(news)) return;
    const [, said, run] = news;
    if (typeof run !== "string" || typeof said !== "string" || !said.trim() || !isMine(run)) return;
    const error = said.trim().slice(0, MOST_CHARS), had = sent.get(run) ?? new Set();
    if (had.size >= EACH || had.has(error)) return;
    sent.set(run, had.add(error));
    post({ run, error });
  };
}
