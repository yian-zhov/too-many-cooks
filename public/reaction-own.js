// The server sends everyone on a page the same bytes, so my own reactions come back to me. They are drawn already:
// this finds them again by their kind and place.
const KEPT_MS = 5000; // One that has not come back by then was refused or lost.

export function createOwn(now) {
  let mine = []; // { kind, x, y, at }

  // Rows of [kind, how many, x, y, x, y...] become { kind, count, spots, unplaced }: how many in all, the places of the
  // others, and how many of the others came without a place.
  function read(rows) {
    mine = mine.filter((m) => now() - m.at < KEPT_MS);
    return rows.map(([kind, count, ...places]) => {
      const spots = [];
      for (let i = 0; i < places.length; i += 2) {
        const [x, y] = [places[i], places[i + 1]], found = mine.find((m) => m.kind === kind && m.x === x && m.y === y);
        if (found) mine = mine.filter((m) => m !== found);
        else spots.push([x, y]);
      }
      const without = count - places.length / 2;
      return { kind, count, spots, unplaced: Math.max(0, without - mine.filter((m) => m.kind === kind).length) };
    });
  }

  return { add([kind, x, y]) { mine = [...mine, { kind, x, y, at: now() }]; }, read };
}
