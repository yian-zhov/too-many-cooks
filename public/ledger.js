// What a page writes down before a script runs, for the page that comes after it. Where the stage and the main page share a process, a
// script that never comes back takes both along, so nothing can be told any more: what is to be known has to be written before.
// A turn (stage-turns.js) is in localStorage from just before its go until it is over. What is still there later was never over.
// A page that is left, hidden or closed says so itself and leaves nothing behind. Firefox ends the endless script of a page that is left, so
// such a page can say so, too, and its timers may run just before that. But then it stood still until that moment, and what it wrote is kept.
export const STUCK_MS = 5000; // So long without a word is a hang. Longer than LIMIT_MS of stage-pulse.js, which ends most of them by itself.
const TURN = "turn.", LIFE = "life", LIVES = "life."; // The last one is for each tab, with the time it was alive last.
const STILL_MS = 3000; // The page gives a sign every half a second, so it stood still if there was none for so long.
const SOON_MS = 500; // A page that is left so soon after that did not go on by itself.
const LATELY_MS = 600_000; // What stood still longer ago than this, such as a browser that was ended, says nothing about the page of today.

function parsed(text) {
  try { return JSON.parse(text); } catch { return null; }
}

// `storage` is shared by all tabs, `session` belongs to this one. `id` is new with every load.
export function createLedger({ storage, session, now = Date.now, id = crypto.randomUUID(), hidden = document.hidden }) {
  let turn = null, stage = null, seen = !hidden, gone = false; // `turn`: [run, when it began] of the one that is on. `stage`: what is known of it.
  let last = now(), woke = null; // When there was a sign of life, and the end of the last long silence: { at, since, turn }.

  // The tabs that went without a word: this one before it was loaded again, and any that has not been alive for a while.
  function readLives(before) {
    const gone = before?.id ? [before] : [];
    for (const key of Object.keys(storage).filter((name) => name.startsWith(LIVES))) {
      const tab = key.slice(LIVES.length), { at, ...said } = parsed(storage.getItem(key)) ?? {}, ms = now() - at;
      if (ms < STUCK_MS && before?.id !== tab) continue;
      storage.removeItem(key);
      if (ms < LATELY_MS && before?.id !== tab) gone.push({ ...said, id: tab });
    }
    return gone;
  }

  // `stuck`: [{ run, tab, ms }], the scripts that were running when a page stood still, and how long ago that was. `silent`: a page went
  // without a word outside of any turn, so nobody knows why; it has what stage() was told last.
  function read() {
    const before = parsed(session.getItem(LIFE)), stuck = [];
    for (const key of Object.keys(storage).filter((name) => name.startsWith(TURN))) {
      const tab = key.slice(TURN.length), said = parsed(storage.getItem(key)), [which, at] = Array.isArray(said) ? said : [];
      const sound = typeof which === "string" && Number.isFinite(at), ms = now() - at;
      if (sound && ms < STUCK_MS && before?.id !== tab) continue; // It may well be alive, in the middle of a turn.
      storage.removeItem(key);
      if (sound) stuck.push({ run: which, tab, ms });
    }
    session.removeItem(LIFE);
    const silent = readLives(before).filter(({ id: tab }) => !stuck.some((one) => one.tab === tab)), one = silent.find((it) => it.careful) ?? silent[0];
    return { stuck, silent: one ? { careful: Boolean(one.careful), newest: one.newest } : null };
  }
  const left = read();

  // Every sign of life goes through here. The first one after a long silence may already be one of the last: see leave().
  function sign() {
    const at = now();
    if (at - last >= STILL_MS) woke = { at, since: last, turn };
    last = at;
  }
  const put = (box, key, value) => (value === null ? box.removeItem(key) : box.setItem(key, JSON.stringify(value)));
  const putTurn = () => put(storage, TURN + id, seen ? turn : null);
  const putLife = () => put(storage, LIVES + id, seen && stage ? { at: now(), ...stage } : null);
  function putAll() {
    putLife(); putTurn();
    put(session, LIFE, seen ? { id, ...stage } : null);
  }
  putAll();

  return {
    id, left,
    // To be called more often than every STILL_MS.
    alive() { if (!gone) { sign(); putLife(); } },
    begin(run) { if (!gone) sign(); turn = [run, now()]; if (!gone) putTurn(); },
    end() { if (!gone) sign(); turn = null; if (!gone) putTurn(); },
    // `careful`: every script runs by turns on it. `newest`: the script that started last.
    stage(next) { stage = next; if (!gone) putAll(); },
    // Whether the page can be seen. A phone may end one that cannot at any time.
    show(is) {
      if (is) { gone = false; woke = null; last = now(); if (turn) turn = [turn[0], last]; } // Out of sight it was not to give any sign.
      if (gone) return;
      seen = is;
      putAll();
    },
    leave() {
      if (gone) return;
      sign();
      gone = true;
      const cut = seen && woke && now() - woke.at < SOON_MS;
      if (!cut) seen = false;
      ({ turn } = cut ? woke : { turn });
      putAll();
      if (cut && stage) put(storage, LIVES + id, { at: woke.since, ...stage });
    },
  };
}
