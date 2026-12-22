// Whose code runs when. A message sent in the same task as an endless loop never leaves this process,
// so code runs only after the shell has written down whose turn it is and said go.
// Everything that starts or resumes a script takes a turn: the script itself, what it awaits, its timers.
// `broke(owner, error)` hears of what a task throws.
export function createTurns({ say, broke }) {
  let line = [], turn = null; // { owner, tasks, began }, and `jobId` once it has been said: a new version may change its owner's

  function next() {
    if (turn || !line.length) return;
    const [{ owner, ...first }, ...rest] = line;
    turn = { ...first, owner, jobId: owner.jobId };
    line = rest;
    say({ running: turn.jobId, script: owner.run });
  }
  function done() {
    say({ ran: turn.jobId });
    turn = null;
  }

  // What one piece has waiting shares a turn, so the line is never longer than the page has pieces.
  function take(owner, task) {
    const waiting = line.find((t) => t.owner === owner);
    if (waiting) waiting.tasks.push(task);
    else line = [...line, { owner, tasks: [task], began: false }];
    next();
  }

  function go(jobId) {
    if (turn?.jobId !== jobId || turn.began) return; // Its piece left the page while the go was on its way.
    turn.began = true;
    const { owner, tasks } = turn;
    for (const task of tasks) {
      try { task(); } catch (e) { broke(owner, e); }
    }
  }
  // Called from another listener of the same message: what the tasks resolved has run in between.
  function end() {
    if (!turn?.began) return;
    done();
    next();
  }

  function drop(owner) {
    line = line.filter((t) => t.owner !== owner);
    if (turn?.owner !== owner) return;
    done();
    next();
  }

  return { take, go, end, drop };
}

const FAST_MS = 100;

// Once a script's top level has finished, its animation frames and fast timers run without a turn: a round trip each would be felt.
export const mayRunFree = (owner, delay) => owner.settled && !(delay >= FAST_MS);

// The `shared` object with its answers and its news brought by turns. `resume(task)` asks for one.
export function sharedByTurns(shared, resume) {
  const answered = (write) => (...args) => new Promise((resolve) => { write(...args).then((ok) => resume(() => resolve(ok))); });
  return Object.freeze({
    ...shared,
    set: answered(shared.set), add: answered(shared.add), push: answered(shared.push), send: answered(shared.send),
    on(key, fn) {
      let first = true; // The first call comes at once, inside the turn that is already on.
      shared.on(key, (...args) => (first ? fn(...args) : resume(() => fn(...args))));
      first = false;
    },
    onMessage: (fn) => shared.onMessage((message) => resume(() => fn(message))),
  });
}
