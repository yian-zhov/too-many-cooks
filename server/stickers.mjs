// The stickers of the whole site: what is in the pack, who made each and how often it was thrown. No I/O: `write` keeps a line, see sticker-disk.mjs.
import { randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";

export const MOST = 200, EACH = 10; // in the pack, and by one person
export const NEWS_MS = 5000; // Throws are counted together for this long before anyone is told.
export const NAME_CHARS = 120, TAG_CHARS = 6;

// A mark that no built-in reaction has, then what fits into an address and into a frame of reactions.
export const newId = () => `~${randomBytes(6).toString("base64url")}`;

// Everyone is told only a short piece of the author's public id.
const shown = ({ id, by, name, uses }) => ({ id, by: by.slice(0, TAG_CHARS), name, uses });

export function createPack({ saved = { made: [], uses: {} }, write = () => {}, now = Date.now, start = Math.floor(Math.random() * 1e6), most = MOST, each = EACH } = {}) {
  let rev = start; // Another one after each change of what is in the pack, and after a restart.
  const pack = new Map(), down = new Map(); // `down`: taken down by the keeper. Nobody gets those, and they take nobody's place.
  let dirty = false;
  let changed = new Set(), due = [], toldAt = -Infinity, toldRev = start;

  function put({ id, by, name, at, art }, [uses, last] = [0, at]) {
    const text = JSON.stringify(art);
    pack.set(id, { id, by, name, at, uses, last, text, gz: gzipSync(text) });
  }
  for (const one of saved.made) put(one, saved.uses[one.id]);
  for (const id of saved.down ?? []) move(id, pack, down);

  function move(id, from, to) {
    to.set(id, from.get(id));
    from.delete(id);
  }

  const hottest = () => [...pack.values()].toReversed().toSorted((a, b) => b.last - a.last); // Of two in the same moment, the newer one first.

  function drop(one) {
    pack.delete(one.id);
    write({ t: "drop", id: one.id });
  }

  // Whoever has the most allowed gives up their own, and a full pack what nobody has thrown for longest.
  function add({ id, by, name, art }) {
    // Undone takedowns may have brought them over the limit, so more than one may have to go.
    for (const old of hottest().filter((one) => one.by === by).slice(each - 1)) drop(old);
    for (const old of hottest().slice(most - 1)) drop(old);
    const one = { id, by, name: name.slice(0, NAME_CHARS), at: now(), art };
    write({ t: "add", ...one });
    put(one);
    rev++;
    dirty = true;
  }

  // The keeper takes one down, or undoes it. Returns false if there is nothing to do.
  function shift(t, id, from, to) {
    if (!from.has(id)) return false;
    move(id, from, to);
    write({ t, id, at: now() });
    rev++;
    return true;
  }

  function used(id) {
    const one = pack.get(id);
    if (!one) return;
    pack.set(id, { ...one, uses: one.uses + 1, last: now() });
    changed.add(id);
    dirty = true;
  }

  // What everyone is told, in at most `room` bytes, all of them plain ASCII: the pack's number, and the new count of some stickers.
  function news(room) {
    if (!due.length && toldRev === rev) {
      if (!changed.size || now() - toldAt < NEWS_MS) return "";
      due = [...changed];
      changed = new Set();
      toldAt = now();
    }
    const head = `event: stickers\ndata: {"rev":${rev},"uses":[`, tail = "]}\n\n";
    let left = room - head.length - tail.length + 1;
    if (left < 1) return "";
    const rows = [];
    while (due.length) {
      const one = pack.get(due[0]), row = one && `["${one.id}",${one.uses}]`;
      if (row && row.length + 1 > left) break;
      due = due.slice(1);
      if (row) { rows.push(row); left -= row.length + 1; }
    }
    if (!rows.length && toldRev === rev) return "";
    toldRev = rev;
    return `${head}${rows.join()}${tail}`;
  }

  return {
    add, used, news, has: (id) => pack.has(id),
    takedown: (id) => shift("takedown", id, pack, down),
    allow: (id) => shift("allow", id, down, pack),
    get down() { return [...down.keys()]; },
    // For the keeper alone: also one that is down.
    kept: (id) => pack.get(id) ?? down.get(id),
    // The drawing as JSON text and its gzip, or undefined.
    art: (id) => pack.get(id),
    list: () => ({ rev, stickers: hottest().map(shown) }),
    // The counts, if there are new ones since the last time.
    takeUses() {
      if (!dirty) return null;
      dirty = false;
      return Object.fromEntries([...pack.values(), ...down.values()].map(({ id, uses, last }) => [id, [uses, last]]));
    },
  };
}
