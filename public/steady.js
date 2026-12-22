// What the screen shows of a page that people fight over. Every change is live on the server at once;
// here each piece changes at most once in STEADY_MS, and then to its newest version, so nothing flickers.
import { isSame } from "./place.js";

export const STEADY_MS = 2000;

// `ok(piece)` is false for code that has hung this browser. It goes at once.
export function createSteady({ now = () => performance.now(), ok }) {
  let page = null, places = new Map(); // name -> { piece, since }, where a piece that has left is null

  // Returns the pieces to show, and in how many ms to ask again, or null.
  return function steady(nextPage, pieces) {
    if (nextPage !== page) { page = nextPage; places = new Map(pieces.map((piece) => [piece.name, { piece, since: -Infinity }])); }
    const newest = new Map(pieces.filter(ok).map((piece) => [piece.name, piece]));
    const waits = [], next = [];
    for (const name of new Set([...newest.keys(), ...places.keys()])) {
      const piece = newest.get(name) ?? null, shown = places.get(name);
      const left = shown ? shown.since + STEADY_MS - now() : 0;
      if (shown && isSame(shown.piece, piece)) { if (piece || left > 0) next.push([name, shown]); }
      else if (left > 0 && (!shown.piece || ok(shown.piece))) { next.push([name, shown]); waits.push(left); }
      else next.push([name, { piece, since: now() }]);
    }
    places = new Map(next);
    return { pieces: next.map(([, { piece }]) => piece).filter(Boolean), wait: waits.length ? Math.min(...waits) : null };
  };
}
