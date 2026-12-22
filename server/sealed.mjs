// The shared data of pieces that have left their page, kept for when one comes back: pure state, no I/O.
// A lot is { id, jobs, entries }: the piece, the job ids of the versions it had while the data was its own, and the data
// as [key, JSON text]. A lot without data counts too: that version comes back to nothing, and not to the data of another.
import { HOME } from "../public/place.js";

export const MOST_SEALED = 2 * 1024 * 1024; // bytes, for the whole site
const HOME_SHARE = MOST_SEALED / 2; // what home has for certain, however much the other pages seal

const sizeOf = ({ id, jobs, entries }) => [id, ...jobs, ...entries.flat()].reduce((sum, text) => sum + Buffer.byteLength(text), 0);

export function createSealed(saved) {
  let lots = [], total = 0; // the one sealed longest ago first

  function add(lot) {
    const size = sizeOf(lot);
    lots = [...lots, { lot, size }];
    total += size;
    while (total > MOST_SEALED) drop(lots.find((one) => pageOf(one) === fullest()));
  }

  const pageOf = ({ lot }) => lot.id.slice(0, lot.id.indexOf("/"));
  function drop(one) {
    lots = lots.filter((other) => other !== one);
    total -= one.size;
  }
  // The page that has to give up its oldest lot: the one with the most, so nobody pushes out what belongs to others.
  function fullest() {
    const sizes = new Map();
    for (const one of lots) sizes.set(pageOf(one), (sizes.get(pageOf(one)) ?? 0) + one.size);
    if (sizes.get(HOME) > HOME_SHARE) return HOME;
    return [...sizes].filter(([page]) => page !== HOME).toSorted(([, a], [, b]) => b - a)[0][0];
  }

  // The newest lot of the piece from the time it had this version, or undefined.
  const find = (id, job, fits = () => true) => lots.findLast(({ lot }) => lot.id === id && lot.jobs.includes(job) && fits(lot));

  // Hands it out. One that a version which is `down` had a part in stays here, whoever comes back.
  function take(id, job, down) {
    const found = find(id, job, (lot) => !lot.jobs.some((one) => down.has(one)));
    if (!found) return;
    drop(found);
    return found.lot;
  }

  saved.forEach(add);
  return { add, take, peek: (id, job) => find(id, job)?.lot, save: () => lots.map(({ lot }) => lot) };
}
