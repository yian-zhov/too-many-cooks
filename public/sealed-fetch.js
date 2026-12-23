// fetch() over our own TLS. `Tls` is the class of the library in lib/sealed-tls-*, and the server passes on what it seals without being able
// to read it: a WebSocket at /wire/<provider> for each TCP connection. One connection for each request, HTTP/1.1.
import { LineError } from "./provider-ask.js";
import { ModelError } from "./provider-stream.js";

const HANDSHAKE_MS = 20_000, MAX_HEAD = 64 * 1024, CR = 13, LF = 10;
// Why the server ends a tunnel on purpose, see server/wire.mjs. Asking again would end the same way. All other ends are accidents, also its
// ordinary one, "done": it cannot tell a provider that has finished from one that was cut off.
const REFUSED = { up: "too much was sent", down: "too much came back", hello: "the greeting was not accepted", text: "it was not sealed" };
const TOO_BIG = 1009; // One message over the limit for all that is sent. The WebSocket closes by itself then, without a reason.
const latin = new TextDecoder("latin1"), bytesOf = new TextEncoder();

function join(a, b) {
  if (!a.length) return b;
  const all = new Uint8Array(a.length + b.length);
  all.set(a);
  all.set(b, a.length);
  return all;
}

// Opens the tunnel and resolves once the server has proved who it is. Nothing of ours is sent before that.
function openLine({ Tls, wire, provider, ticket, signal }) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const tls = new Tls(provider), { host } = tls;
    const ws = new WebSocket(`${wire}${provider}?ticket=${encodeURIComponent(ticket)}`);
    ws.binaryType = "arraybuffer";
    let waiting = [], wake = () => {}, failed = null, over = false, opened = false;
    const flush = () => { const sealed = tls.take(); if (sealed.length && ws.readyState === 1) ws.send(sealed); };

    function stop(err) {
      if (over) return;
      over = true;
      failed = err;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      ws.close();
      tls.free();
      reject(err ?? new Error("the server hung up"));
      wake();
    }
    const onAbort = () => stop(signal.reason);
    const timer = setTimeout(() => stop(new LineError("no handshake in time", { opened })), HANDSHAKE_MS);
    signal?.addEventListener("abort", onAbort);

    ws.onopen = () => { opened = true; if (!over) flush(); };
    ws.onclose = ({ code, reason }) => {
      const why = code === TOO_BIG ? "up" : reason;
      if (why === "unreachable") return stop(new ModelError(why)); // Our server tried, and the player can choose another provider.
      stop(Object.hasOwn(REFUSED, why) ? new Error(`the tunnel was closed: ${REFUSED[why]}`) : new LineError("the tunnel broke", { opened }));
    };
    ws.onmessage = ({ data }) => {
      if (over) return;
      const wasReady = tls.ready;
      let plain, ended;
      try {
        plain = tls.feed(new Uint8Array(data));
        ({ ended } = tls);
        flush();
      } catch (err) {
        flush(); // It may hold an alert for the other side.
        stop(err);
        return;
      }
      if (plain.length) waiting.push(plain);
      if (!wasReady && tls.ready) {
        clearTimeout(timer);
        resolve({ host, send, read, close });
      }
      if (ended) stop(null);
      wake();
    };

    function send(plain) {
      if (over) throw failed ?? new Error("the server hung up");
      tls.send(plain);
      flush();
    }
    // The next plain bytes, or null after the server's goodbye. Without a goodbye it throws: the answer may have been cut off.
    async function read() {
      while (!waiting.length) {
        if (failed) throw failed;
        if (over) return null;
        await new Promise((r) => { wake = r; });
      }
      return waiting.shift();
    }
    function close() {
      if (over) return;
      tls.close();
      flush();
      stop(null);
    }
  });
}

function readHead(raw) {
  const [first, ...lines] = raw.split("\r\n"), status = /^HTTP\/1\.[01] ([1-5]\d\d)(?: |$)/.exec(first)?.[1];
  if (!status) throw new Error("not an HTTP answer");
  const headers = new Headers();
  for (const line of lines) {
    const at = line.indexOf(":");
    if (at < 1) throw new Error("a broken header");
    headers.append(line.slice(0, at), line.slice(at + 1).trim());
  }
  return { status: Number(status), headers };
}

// What a line brings, cut the way HTTP says.
function createReader(line) {
  let buffer = new Uint8Array(0);
  const more = async () => { const plain = await line.read(); if (plain) buffer = join(buffer, plain); return plain !== null; };
  const need = async () => { if (!await more()) throw new Error("the answer was cut off"); };

  // The text up to a line end, which is taken away too.
  async function text() {
    for (let from = 0; ;) {
      const at = buffer.indexOf(CR, from);
      if (at >= 0 && buffer[at + 1] === LF) {
        const found = latin.decode(buffer.subarray(0, at));
        buffer = buffer.subarray(at + 2);
        return found;
      }
      if (at >= 0 && at + 1 < buffer.length) { from = at + 1; continue; }
      from = at < 0 ? buffer.length : at;
      if (buffer.length > MAX_HEAD) throw new Error("a line without an end");
      await need();
    }
  }
  async function head() {
    const lines = [];
    for (let size = 0, one; (one = await text()) !== ""; lines.push(one)) if ((size += one.length) > MAX_HEAD) throw new Error("a head without an end");
    return readHead(lines.join("\r\n"));
  }
  async function* sized(length) {
    for (let left = length; left > 0;) {
      if (!buffer.length) await need();
      const part = buffer.subarray(0, left);
      buffer = buffer.subarray(part.length);
      left -= part.length;
      yield part;
    }
  }
  async function* chunked() {
    for (;;) {
      const size = (await text()).split(";")[0].trim();
      if (!/^[0-9a-f]{1,8}$/i.test(size)) throw new Error("a broken chunk");
      const length = parseInt(size, 16);
      if (!length) { while (await text() !== ""); return; }
      yield* sized(length);
      if (await text() !== "") throw new Error("a broken chunk");
    }
  }
  async function* untilGoodbye() {
    do { if (buffer.length) { yield buffer; buffer = new Uint8Array(0); } } while (await more());
  }
  return {
    head,
    body({ headers }) {
      if (/chunked/i.test(headers.get("transfer-encoding") ?? "")) return chunked();
      const length = headers.get("content-length");
      if (length === null) return untilGoodbye();
      if (!/^\d{1,15}$/.test(length)) throw new Error("a broken length");
      return sized(Number(length));
    },
  };
}

// `wire` is where the tunnels begin, "wss://.../wire/". Resolves to a Response. A tunnel that breaks throws a LineError, also from its body.
export async function sealedFetch({ Tls, wire, provider, ticket, path, method, headers, body = "", signal }) {
  const line = await openLine({ Tls, wire, provider, ticket, signal });
  try {
    const payload = bytesOf.encode(body);
    const all = { host: line.host, "accept-encoding": "identity", connection: "close", ...headers, ...(method === "POST" && { "content-length": payload.length }) };
    line.send(join(bytesOf.encode(`${method} ${path} HTTP/1.1\r\n${Object.entries(all).map(([name, value]) => `${name}: ${value}\r\n`).join("")}\r\n`), payload));
    const reader = createReader(line);
    let answer;
    do answer = await reader.head(); while (answer.status < 200);
    const parts = reader.body(answer);
    const stream = new ReadableStream({
      async pull(controller) {
        try {
          const { value, done } = await parts.next();
          if (!done) return controller.enqueue(value);
          controller.close();
        } catch (err) {
          controller.error(err);
        }
        return line.close();
      },
      cancel: () => line.close(),
    });
    return new Response([204, 304].includes(answer.status) ? null : stream, answer);
  } catch (err) {
    line.close();
    throw err;
  }
}
