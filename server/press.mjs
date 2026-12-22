// Compresses a live stream so that many viewers can share the work. Each message is a piece of gzip of its own, which needs
// nothing that came before it, so the same bytes fit into everybody's stream. One compressor for each viewer would cost
// both the time and about 256 KB of memory for every one of them.
import { constants, deflateRawSync } from "node:zlib";

export const GZIP_START = Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff]); // Once, before everything else. There is no end.

export function createPress() {
  const done = new WeakMap(); // a Buffer that several are sent -> its compressed bytes

  return function press(bytes) {
    const shared = Buffer.isBuffer(bytes);
    if (shared && done.has(bytes)) return done.get(bytes);
    const small = deflateRawSync(bytes, { finishFlush: constants.Z_SYNC_FLUSH });
    if (shared) done.set(bytes, small);
    return small;
  };
}
