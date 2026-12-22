// The shell's end of the shared data: takes requests from the stage and passes them to the server.
// Everything from the stage is crowd input: only its shape and what must not leave are checked here, and nothing is run.
const MAX_QUEUE = 40, MAX_WAITING = 200, MAX_CALLS = 10;
const MAX_VALUE = 8 * 1024, MAX_BATCH = 32_000; // characters

const SECRET = "looks like an API key"; // As in server/shared.mjs.

const isText = (x) => typeof x === "string";
const wellFormed = (r) => Number.isInteger(r?.id) && isText(r.op) && r.op.length <= 8 && isText(r.piece) && r.piece.length <= 65 && isText(r.key) && isText(r.json);

// `post` sends a list of requests and resolves to one answer for each. `call` sends one call to a piece's server code
// and resolves to { ok, value } or { error }. `answer` gets [id, answer] pairs; a write is answered with true or the reason.
// `isSecret(piece, key, json)` finds API keys. They go no further than this.
export function createLink({ post, call, answer, isSecret = () => false, gapMs = 100 }) {
  let queue = [], busy = false, calls = 0, stage = {}; // `stage` is replaced on reset, so late answers find nobody.

  const waiting = () => queue.reduce((n, r) => n + r.ids.length, 0);

  function take(request) {
    if (!wellFormed(request)) return;
    const { id, piece, op, key, json } = request;
    if (key.length > 64) return answer([[id, "bad key"]]);
    if (json.length > MAX_VALUE) return answer([[id, "value too big"]]);
    if (isSecret(piece, key, json)) return answer([[id, op === "call" ? { error: SECRET } : SECRET]]);
    if (op === "call") return pass(id, { piece, name: key, args: json });
    const last = queue.findLast((r) => r.piece === piece && r.key === key);
    const folds = op === "set" && last?.op === "set";
    if (waiting() >= MAX_WAITING || (!folds && queue.length >= MAX_QUEUE)) return answer([[id, "too fast"]]);
    // A script that sets the same key on every frame costs one request per trip, with its newest value.
    queue = folds ? queue.map((r) => (r === last ? { ...r, json, ids: [...r.ids, id] } : r)) : [...queue, { ids: [id], piece, op, key, json }];
    flush();
  }

  // A call does not wait for the writes, nor they for it.
  async function pass(id, request) {
    if (calls >= MAX_CALLS) return answer([[id, { error: "too fast" }]]);
    calls++;
    const mine = stage;
    const result = await call(request).catch((e) => ({ error: e.message }));
    calls--;
    if (mine === stage) answer([[id, result]]);
  }

  // One trip at a time keeps the requests in order.
  async function flush() {
    if (busy || !queue.length) return;
    busy = true;
    const mine = stage;
    let size = 0;
    const cut = queue.findIndex((r) => (size += r.json.length) > MAX_BATCH);
    const batch = cut < 0 ? queue : queue.slice(0, cut);
    queue = queue.slice(batch.length);
    const pause = new Promise((r) => setTimeout(r, gapMs));
    const answers = await post(batch.map((r) => [r.piece, r.op, r.key, r.json])).catch((e) => batch.map(() => e.message));
    if (mine === stage) answer(batch.flatMap((r, i) => r.ids.map((id) => [id, answers[i]])));
    await pause;
    busy = false;
    flush();
  }

  return { take, reset() { queue = []; stage = {}; } };
}
