// Data that pieces share between everyone's browsers: pure state, no I/O. Values are kept as JSON text.
// A piece is named by its id, "page/name", and viewers get the data of the page they are on.
import { saysKey } from "../public/key-shape.js";
import { HOME, idOf } from "../public/place.js";
import { createLimiter } from "./limiter.mjs";
import { createSealed } from "./sealed.mjs";
import { applyDown } from "./takedown.mjs";

export const LIMITS = {
  key: 64, // characters
  value: 8 * 1024, // bytes of JSON, like every size below
  keys: 200, // per piece
  piece: 64 * 1024,
  page: 96 * 1024, // a whole piece and a half, so the three pages one person may keep alone take half of what all pages have together
  home: 192 * 1024, // for home, which has the most pieces and whose space no other page can take
  total: 768 * 1024,
  items: 100, // in a list made with push
  message: 1024,
  messagesPerTick: 4096,
  perSecond: 20, // requests per person
  burst: 40,
};

const on = (page) => (piece) => piece.startsWith(`${page}/`);
const bytes = (text) => Buffer.byteLength(text);
const entryId = (piece, key) => `${piece}\n${key}`;

const NOTHING = { entries: [], eras: [], lots: [] };

// `down` are the jobs that were taken down when `saved` was made. What came later is applied like any other change.
export function createShared({ now = Date.now, saved = NOTHING, down: downThen = new Set() } = {}) {
  const entries = new Map(); // id -> entry, the longest unchanged first
  const rooms = new Map(); // piece -> { data, bytes, opened, gone }; data is key -> JSON text, gone is the version of its last lost key
  const eras = new Map(saved.eras.map(([piece, jobs]) => [piece, new Set(jobs)])); // piece on a page -> the job ids it has had since its data began
  const sealed = createSealed(saved.lots);
  const allows = createLimiter({ perSecond: LIMITS.perSecond, burst: LIMITS.burst, now });
  let down = downThen;
  let version = 0, closed = 0; // closed is the version at which a whole piece last lost its data
  let total = 0, messages = [], messageBytes = 0, messageBudget = LIMITS.messagesPerTick;

  // Says why not, or changes one key. json === null deletes it.
  function store(piece, key, json) {
    const id = entryId(piece, key);
    const old = entries.get(id);
    if (json === (old?.json ?? null)) return true;
    const room = rooms.get(piece) ?? emptyRoom();
    const grows = sizeOf(key, json) - (old?.size ?? 0);
    if (json !== null && bytes(json) > LIMITS.value) return "value too big";
    if (!old && room.data.size >= LIMITS.keys) return "too many keys";
    if (grows > 0 && room.bytes + grows > LIMITS.piece) return "piece is full";
    if (grows > 0 && isOnFullPage(piece, grows)) return "page is full";
    if (grows > 0 && !on(HOME)(piece) && total - sizeOn(HOME) + grows > LIMITS.total - LIMITS.home) return "site is full";
    put(piece, key, json);
    return true;
  }

  const pageOfPiece = (piece) => piece.slice(0, piece.indexOf("/"));
  const sizeOn = (page) => [...rooms].reduce((sum, [piece, room]) => (on(page)(piece) ? sum + room.bytes : sum), 0);
  const isOnFullPage = (piece, grows, page = pageOfPiece(piece)) => sizeOn(page) + grows > (page === HOME ? LIMITS.home : LIMITS.page);

  const emptyRoom = () => ({ data: new Map(), bytes: 0, opened: version, gone: version });
  const sizeOf = (key, json) => (json === null ? 0 : bytes(key) + bytes(json));

  function put(piece, key, json) {
    const id = entryId(piece, key), room = rooms.get(piece) ?? emptyRoom();
    const size = sizeOf(key, json), grows = size - (entries.get(id)?.size ?? 0);
    version++;
    total += grows;
    entries.delete(id);
    if (json === null) room.data.delete(key);
    else {
      entries.set(id, { piece, key, json, size, version });
      room.data.set(key, json);
    }
    rooms.set(piece, { ...room, bytes: room.bytes + grows, gone: json === null ? version : room.gone });
  }

  function add(piece, key, n) {
    const old = JSON.parse(entries.get(entryId(piece, key))?.json ?? "0");
    if (typeof n !== "number" || typeof old !== "number" || !Number.isFinite(old + n)) return "not a number";
    return store(piece, key, String(old + n));
  }

  function push(piece, key, json) {
    const old = JSON.parse(entries.get(entryId(piece, key))?.json ?? "[]");
    if (!Array.isArray(old)) return "not a list";
    if (bytes(json) + 2 > LIMITS.value) return "value too big";
    const items = [...old.map((item) => JSON.stringify(item)), json].slice(-LIMITS.items);
    let size = items.reduce((sum, item) => sum + bytes(item) + 1, 1);
    let first = 0;
    while (size > LIMITS.value) size -= bytes(items[first++]) + 1;
    return store(piece, key, `[${items.slice(first).join()}]`);
  }

  function send(piece, json) {
    if (bytes(json) > LIMITS.message) return "message too big";
    if (messageBytes >= messageBudget) return "busy";
    const text = `[${JSON.stringify(piece)},${json}]`;
    messages = [...messages, { piece, text }];
    messageBytes += bytes(text);
    return true;
  }

  // Takes one request from a browser. Returns true, or the reason it was refused.
  function write(person, request) {
    if (!allows(person)) return "too fast";
    if (!Array.isArray(request) || typeof request[0] !== "string") return "unknown request";
    if (String(request[2]).startsWith("_")) return "only server code writes keys that start with _";
    return change(...request);
  }

  function change(piece, op, key, text) {
    if (!["set", "add", "push", "send"].includes(op)) return "unknown request";
    if (op !== "send" && (typeof key !== "string" || !key || key.length > LIMITS.key)) return "bad key";
    if (typeof text !== "string") return "bad value";
    let value, json;
    try {
      value = JSON.parse(text);
      json = JSON.stringify(value);
    } catch { return "bad value"; }
    if (saysKey([key, value])) return "looks like an API key"; // Also from server code: everyone can read what is in here.
    if (op === "send") return send(piece, json);
    if (op === "add") return add(piece, key, value);
    if (op === "push") return push(piece, key, json);
    return store(piece, key, value === null ? null : json);
  }

  const read = (piece) => [...rooms.get(piece)?.data ?? []];

  function seal(piece) {
    sealed.add({ id: piece, jobs: [...eras.get(piece)], entries: read(piece) });
    eras.delete(piece);
    if (!rooms.has(piece)) return;
    for (const [key] of read(piece)) entries.delete(entryId(piece, key));
    total -= rooms.get(piece).bytes;
    rooms.delete(piece);
    closed = ++version;
  }

  // A piece keeps its data through new versions. A version from before it last left the page brings the data of that time
  // along, and what is there now is sealed in its turn. That may go over the limit of the site: nothing is lost for it.
  function settle(piece, job) {
    if (eras.get(piece)?.has(job)) return;
    const lot = sealed.take(piece, job, down); // First, or sealing the other one might push it out.
    if (lot) {
      if (eras.has(piece)) seal(piece);
      eras.set(piece, new Set(lot.jobs));
      for (const [key, json] of lot.entries) put(piece, key, json);
    } else eras.set(piece, (eras.get(piece) ?? new Set()).add(job));
  }

  // Follows the page, event by event.
  function apply(event) {
    const { t, page, name, piece, places } = event;
    down = applyDown(down, event);
    if (t === "takedown") {
      places.forEach(seal);
      messages = messages.filter((m) => !places.includes(m.piece));
    }
    if (t === "wipe") [...eras.keys()].filter(on(page)).forEach(seal);
    if (t === "remove") seal(idOf(page, name));
    if (t === "put") settle(idOf(piece.page, piece.name), piece.jobId);
  }

  // What a viewer of `page` who has seen everything up to `from` is missing, oldest change first, about `limit` bytes of it.
  // A key changed many times in between is sent once, with its newest value. Start from -1.
  // The text is empty when all that is new belongs to other pages.
  function since(from, page, limit = Infinity) {
    if (from === version) return null;
    const set = [], here = on(page);
    let size = 0, to = version;
    for (const e of entries.values()) {
      if (e.version <= from || !here(e.piece)) continue;
      if (size >= limit) { to = set.at(-1).version; break; }
      set.push(e);
      size += e.size + e.piece.length;
    }
    const parts = [];
    if (from < 0) parts.push(`"rooms":[]`);
    else {
      if (from < closed) parts.push(`"rooms":${JSON.stringify([...rooms.keys()].filter(here))}`);
      // A key that has to wait for the next helping still has its value from before the room was opened, if any: that goes now.
      const thinned = [...rooms].filter(([piece, room]) => here(piece) && from < room.gone).map(([piece, { opened }]) =>
        [piece, [...entries.values()].filter((e) => e.piece === piece && (e.version <= to || from >= opened)).map((e) => e.key)]);
      if (thinned.length) parts.push(`"keys":${JSON.stringify(Object.fromEntries(thinned))}`);
    }
    size += parts.reduce((sum, part) => sum + bytes(part), 0);
    if (set.length) parts.push(`"set":[${set.map((e) => `[${JSON.stringify(e.piece)},${JSON.stringify(e.key)},${e.json}]`).join()}]`);
    return { v: to, size, text: parts.join() };
  }

  // Hands out the messages of this tick, as text for each page. Going over the budget is paid back in the next ticks.
  function takeMessages(budget = LIMITS.messagesPerTick) {
    const byPage = Object.groupBy(messages, ({ piece }) => pageOfPiece(piece));
    messageBytes = Math.max(0, messageBytes - messageBudget);
    messageBudget = budget;
    messages = [];
    return new Map(Object.entries(byPage).map(([page, list]) => [page, `"say":[${list.map((m) => m.text).join()}]`]));
  }

  for (const [piece, key, json] of saved.entries) put(piece, key, json);

  return {
    write, apply, since, takeMessages,
    // For a piece's own server code: all it has, as [key, JSON text] pairs, and a list of [op, key, JSON text] to do in order.
    read,
    // What a version has, or had when it left the page, for the keeper to look at.
    dataOf: (piece, job) => (eras.get(piece)?.has(job) ? read(piece) : sealed.peek(piece, job)?.entries ?? []),
    serverWrite: (piece, ops) => ops.map((op) => change(piece, ...op)),
    // Everything, for createShared to start from. It fits the page as it was after the last event that was applied.
    save: () => ({
      entries: [...entries.values()].map(({ piece, key, json }) => [piece, key, json]),
      eras: [...eras].map(([piece, jobs]) => [piece, [...jobs]]),
      lots: sealed.save(),
    }),
    get rev() { return version; },
  };
}
