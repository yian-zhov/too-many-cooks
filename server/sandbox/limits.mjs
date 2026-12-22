// Every limit of the server code that pieces bring. Sizes are characters unless they say otherwise.
export const LIMITS = {
  pieces: 40, // on the whole site; the world lets the oldest one go before there are more. Full ones cost about 12 MB each
  code: 24_000,
  memoryPages: 256, // 16 MB, the least this engine starts with; about 10 MB of it is free for the piece
  stackBytes: 256 * 1024, // the engine's own limit has to come before the host's stack is full
  openMs: 250, // running a piece's code from the top
  runMs: 50, // one call, one turn of a timer, or one group of joins and leaves
  graceMs: 500, // then the process is killed: a native loop never looks at the clock
  bootMs: 10_000,
  budgetPerSecond: 500, // ms of the child's time, shared equally by the pieces
  budgetBurst: 200, // ms
  strikes: 3, // timeouts, memory errors and crashes within strikeMs end a piece
  strikeMs: 60_000,
  calls: 50, // waiting, per piece
  callWaitMs: 3000,
  people: 200, // joins and leaves handled in one run
  args: 4 * 1024,
  answer: 8 * 1024,
  ops: 100, // writes in one run, together at most opsSize
  opsSize: 64 * 1024,
  key: 64, // the next three as in shared.mjs, which counts bytes and has the last word
  value: 8 * 1024,
  message: 1024,
  timers: 8,
  timerMs: 100,
  timerMaxMs: 86_400_000, // a day; Node fires a timer beyond 2 ** 31 ms at once
  handlers: 50,
  lines: 20, // log lines in one run
  line: 300,
  linesPerSecond: 5,
  linesBurst: 20,
  output: 512 * 1024, // everything one run hands back
};
