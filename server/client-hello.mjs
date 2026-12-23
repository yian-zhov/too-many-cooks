// The first thing a TLS client says, and the only one that names the server it wants. Strangers write these bytes, so whatever is not
// exactly a ClientHello is refused. https://www.rfc-editor.org/rfc/rfc8446#section-4.1.2
export const MAX_HELLO = 16_384; // Ours has less than 2,000 bytes, with the larger keys of today.
const HANDSHAKE = 22, CLIENT_HELLO = 1, MAX_RECORD = 16_384, RECORD_HEAD = 5, HELLO_HEAD = 4;
const SERVER_NAME = 0, HOST_NAME = 0;
const HIDDEN_NAME = 0xfe0d; // Encrypted ClientHello: the name outside would not be the one that counts.

class Malformed extends Error {}

// Reads fields one after another and never beyond the end.
function readerOf(bytes) {
  let at = 0;
  const take = (n) => {
    if (n > bytes.length - at) throw new Malformed();
    at += n;
    return bytes.subarray(at - n, at);
  };
  const number = (size) => take(size).readUIntBE(0, size);
  return { take, number, list: (size) => take(number(size)), get isDone() { return at === bytes.length; } };
}

function hostIn(extension) {
  const names = readerOf(readerOf(extension).list(2));
  if (names.number(1) !== HOST_NAME) throw new Malformed();
  const host = names.list(2);
  if (!names.isDone || extension.length !== host.length + 5) throw new Malformed();
  return host.toString("latin1");
}

function nameIn(body) {
  const hello = readerOf(body);
  hello.take(2 + 32); // version, random
  hello.list(1); // session
  hello.list(2); // ciphers
  hello.list(1); // compression
  const extensions = readerOf(hello.list(2)), seen = new Map();
  if (!hello.isDone) throw new Malformed();
  while (!extensions.isDone) {
    const type = extensions.number(2);
    if (seen.has(type) || type === HIDDEN_NAME) throw new Malformed();
    seen.set(type, extensions.list(2));
  }
  if (!seen.has(SERVER_NAME)) throw new Malformed();
  return hostIn(seen.get(SERVER_NAME));
}

// Returns a function that takes the bytes as they come, cut anywhere. It returns undefined while the hello is not complete, then the name in
// it, or null if this is no hello that names a server. After that it must not be called again.
export function createHelloReader() {
  const hello = Buffer.alloc(MAX_HELLO), head = Buffer.alloc(RECORD_HEAD);
  let size = 0, headSize = 0, left = 0; // `left` is what the current record still holds.

  return function read(bytes) {
    for (let at = 0; at < bytes.length;) {
      if (!left) {
        const n = bytes.copy(head, headSize, at, at + RECORD_HEAD - headSize);
        at += n;
        headSize += n;
        if (headSize < RECORD_HEAD) return undefined;
        headSize = 0;
        left = head.readUInt16BE(3);
        if (head[0] !== HANDSHAKE || head[1] !== 3 || !left || left > MAX_RECORD) return null;
        continue;
      }
      const n = Math.min(left, bytes.length - at);
      if (size + n > MAX_HELLO) return null;
      bytes.copy(hello, size, at, at + n);
      at += n;
      size += n;
      left -= n;
      if (hello[0] !== CLIENT_HELLO) return null;
      if (size < HELLO_HEAD) continue;
      const whole = HELLO_HEAD + hello.readUIntBE(1, 3);
      if (whole > MAX_HELLO || size > whole) return null;
      if (size < whole) continue;
      if (left) return null; // Something else in the same record.
      try {
        return nameIn(hello.subarray(HELLO_HEAD, whole));
      } catch (err) {
        if (err instanceof Malformed) return null;
        throw err;
      }
    }
    return undefined;
  };
}
