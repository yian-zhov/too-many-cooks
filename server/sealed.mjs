// The shared data of pieces that have left their page, kept for when one comes back: pure state, no I/O.
// A lot is { id, jobs, entries }: the piece, the job ids of the versions it had while the data was its own, and the data
// as [key, JSON text]. A lot without data counts too: that version comes back to nothing, and not to the data of another.
export const MOST_SEALED = 2 * 1024 * 1024; // bytes, for the whole site

const sizeOf = ({ id, jobs, entries }) => [id, ...jobs, ...entries.flat()].reduce((sum, text) => sum + Buffer.byteLength(text), 0);

export function createSealed(saved) {
  let lots = [], total = 0; // the one sealed longest ago first

  function add(lot) {
    const size = sizeOf(lot);
    lots = [...lots, { lot, size }];
    total += size;
    const over = total - MOST_SEALED;
    let first = 0;
    for (let freed = 0; freed < over; first++) freed += lots[first].size;
    total -= lots.slice(0, first).reduce((sum, { size }) => sum + size, 0);
    lots = lots.slice(first);
  }

  // The newest lot of the piece from the time it had this version, or undefined.
  const find = (id, job, fits = () => true) => lots.findLast(({ lot }) => lot.id === id && lot.jobs.includes(job) && fits(lot));

  // Hands it out. One that a version which is `down` had a part in stays here, whoever comes back.
  function take(id, job, down) {
    const found = find(id, job, (lot) => !lot.jobs.some((one) => down.has(one)));
    if (!found) return;
    lots = lots.filter((one) => one !== found);
    total -= found.size;
    return found.lot;
  }

  saved.forEach(add);
  return { add, take, peek: (id, job) => find(id, job)?.lot, save: () => lots.map(({ lot }) => lot) };
}
