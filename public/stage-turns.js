// Whose code runs when. A message sent in the same task as an endless loop never leaves this process,
// so code runs only after the shell has written down whose turn it is and said go.
// Everything that starts or resumes a script takes a turn: the script itself, what it awaits, its timers.
// `broke(owner, error)` hears of what a task throws.
// `nameOf(owner)` says who that is, { jobId, run }. The main page puts a hang down to whose turn it was. So nothing is used here that a piece
// could have changed for all, such as the methods of a list: it could then change the line, or whose turn it seems to be.
export function createTurns({ say, broke, nameOf }) {
  let first = null, last = null; // Those who wait: { owner, task, lastTask, began, jobId, next }, and a task is { fn, next }.
  let turn = null; // The one that is on. Its `jobId` is what was said: a new version may change its owner's.

  function next() {
    if (turn || !first) return;
    const { jobId, run } = nameOf(first.owner);
    turn = first;
    first = first.next;
    if (!first) last = null;
    turn.jobId = jobId;
    say({ running: jobId, script: run });
  }
  function done() {
    say({ ran: turn.jobId });
    turn = null;
  }

  // What one piece has waiting shares a turn, so the line is never longer than the page has pieces.
  function take(owner, fn) {
    const task = { fn, next: null };
    let waiting = first;
    while (waiting && waiting.owner !== owner) waiting = waiting.next;
    if (waiting) {
      waiting.lastTask.next = task;
      waiting.lastTask = task;
    } else {
      const one = { owner, task, lastTask: task, began: false, jobId: null, next: null };
      if (last) last.next = one; else first = one;
      last = one;
    }
    next();
  }

  function go(jobId) {
    if (turn?.jobId !== jobId || turn.began) return; // Its piece left the page while the go was on its way.
    turn.began = true;
    const { owner } = turn;
    for (let { task } = turn; task; task = task.next) {
      const { fn } = task;
      try { fn(); } catch (e) { broke(owner, e); }
    }
  }
  // Called from another listener of the same message: what the tasks resolved has run in between.
  function end() {
    if (!turn?.began) return;
    done();
    next();
  }

  function drop(owner) {
    for (let one = first, before = null; one; one = one.next) {
      if (one.owner !== owner) { before = one; continue; }
      if (before) before.next = one.next; else first = one.next;
      if (last === one) last = before;
    }
    if (turn?.owner !== owner) return;
    done();
    next();
  }

  return { take, go, end, drop };
}

// Reads what the main page says, and gives null for what anybody else does. A piece can make a message that names the main page as its sender,
// but not one that is trusted, and it can change what a message is read with. So that is taken before there is any piece.
export function createEar({ MessageEvent, parent: shell }) {
  const { apply, getOwnPropertyDescriptor } = Reflect;
  const reads = (name) => { const { get } = getOwnPropertyDescriptor(MessageEvent.prototype, name); return (e) => apply(get, e, []); };
  const dataOf = reads("data"), senderOf = reads("source");
  return (e) => (e.isTrusted && senderOf(e) === shell ? dataOf(e) : null);
}

const FAST_MS = 100;

// Once a script's top level has finished, its animation frames and fast timers run without a turn: a round trip each would be felt.
// Not when the shell asks for care, because something hung before and nobody knows what.
export const mayRunFree = (owner, delay, careful = false) => !careful && owner.settled && !(delay >= FAST_MS);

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
