// Passes sealed bytes between a player's browser and a model provider: one WebSocket for each TCP connection. TLS is between those two, so
// what goes through here cannot be read here, the player's key included. The address is the provider's alone, whatever the browser says.
import { request } from "node:http";
import { connect } from "node:net";
import { WebSocketServer } from "ws";
import { createHelloReader } from "./client-hello.mjs";
import { PROVIDERS } from "./menu.mjs";

const PATH = "/wire/";
export const HOSTS = Object.fromEntries(Object.entries(PROVIDERS).map(([id, { baseUrl }]) => [id, new URL(baseUrl).hostname]));

// How many bytes may go through one tunnel. What comes down depends on the `size` of its ticket: an answer with thinking is long, because
// the provider sends each word in an envelope of its own.
const MB = 1024 * 1024;
export const MAX_UP = MB;
export const MAX_DOWN = { plan: 2 * MB, write: 8 * MB, think: 24 * MB, key: MB / 4 };
// How many tunnels may be open at once.
export const MOST_OPEN = { author: 5, address: 16, site: 64 };
const FRAME_BYTES = 6; // What a browser's shortest message costs. It counts, or empty ones would be free.
const HELLO_MS = 10_000, DIAL_MS = 10_000, CLOSE_MS = 5_000;
const PING_MS = 25_000, MOST_UNANSWERED = 2; // So that nothing on the way takes a long thought for a dead line, and a browser that is gone is noticed.
const MOST_UNSENT = 256 * 1024; // For a browser that reads slowly. Beyond it the provider has to wait.

const CLOSED = 1000, BROKEN_OFF = 4000; // The codes a browser gets: the provider closed the connection, or we did, and the reason says why.

// Opens a TCP connection to a host's HTTPS port: through server/egress.mjs if `egress` ("egress:3128") names one, otherwise directly.
export function createDial(egress) {
  if (!egress) return (host, signal) => new Promise((resolve, reject) => {
    const far = connect({ host, port: 443, signal }).on("error", reject).once("connect", () => resolve(far));
  });
  const { hostname, port } = new URL(`http://${egress}`);
  return (host, signal) => new Promise((resolve, reject) => {
    request({ host: hostname, port, method: "CONNECT", path: `${host}:443`, agent: false, signal }).on("error", reject).on("connect", (res, far, head) => {
      far.on("error", reject);
      if (res.statusCode !== 200) {
        far.destroy();
        return reject(new Error(`egress said ${res.statusCode}`));
      }
      if (head.length) far.unshift(head);
      return resolve(far);
    }).end();
  });
}

// `addressOf(req)` is the mark of the visitor's address. `origin()` is the page's, which is not known before the server listens.
export function createWire({ tickets, origin, addressOf, dial, hosts = HOSTS, maxUp = MAX_UP, maxDown = MAX_DOWN, most = MOST_OPEN, helloMs = HELLO_MS, dialMs = DIAL_MS, pingMs = PING_MS, log = console.log }) {
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: maxUp, closeTimeout: CLOSE_MS });
  const open = new Set(); // { author, address } of each tunnel

  // Why this request gets no tunnel, as an HTTP status, or the tunnel's { line, host, provider, person }.
  function admit(req) {
    const [path, query] = req.url.split("?"), provider = path.slice(PATH.length);
    if (!path.startsWith(PATH) || !Object.hasOwn(hosts, provider)) return "404 Not Found";
    if (req.headers.origin !== origin()) return "403 Forbidden"; // Or any page on the web could use us.
    const ticket = new URLSearchParams(query).get("ticket"), author = tickets.authorOf(ticket);
    if (author === null) return "410 Gone";
    const person = { author, address: addressOf(req) }, all = [...open];
    const isFull = all.length >= most.site || ["author", "address"].some((who) => all.filter((one) => one[who] === person[who]).length >= most[who]);
    if (isFull) return "429 Too Many Requests"; // The ticket is still good.
    const line = tickets.open(ticket, provider);
    if (!line) return "410 Gone";
    if (!Object.hasOwn(maxDown, line.size)) throw new Error(`a ticket for "${line.step}" does not say how much may come through its tunnel`);
    return { line, host: hosts[provider], provider, person };
  }

  function upgrade(req, socket, head) {
    socket.on("error", () => socket.destroy());
    const refuse = (status) => socket.end(`HTTP/1.1 ${status}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n`);
    let one;
    try {
      one = admit(req);
    } catch (err) {
      console.error(err);
      return refuse("500 Internal Server Error");
    }
    if (typeof one === "string") return refuse(one);
    open.add(one.person);
    socket.on("close", () => { open.delete(one.person); one.line.close(); });
    return wss.handleUpgrade(req, socket, head, (ws) => carry(ws, one));
  }

  function carry(ws, { line, host, provider }) {
    const startedAt = Date.now(), stop = new AbortController(), readHello = createHelloReader(), early = [];
    let up = 0, down = 0, unsent = 0, unanswered = 0;
    let far = null, isGreeted = false, hasEnded = false, why = null;

    function finish(reason) {
      if (why) return;
      why = reason;
      stop.abort();
      far?.destroy();
      ws.resume(); // It has to hear that the browser closes too.
      ws.close(why === "done" ? CLOSED : BROKEN_OFF, why);
    }
    const timers = [setTimeout(finish, line.leftMs, "late"), setTimeout(() => { if (!isGreeted) finish("hello"); }, helloMs), setInterval(() => {
      if (!ws.isPaused && unanswered >= MOST_UNANSWERED) { finish("silent"); return ws.terminate(); }
      unanswered += 1;
      return ws.ping();
    }, pingMs)];
    line.signal.addEventListener("abort", () => finish("over"), { once: true });

    async function reach() {
      const timer = setTimeout(finish, dialMs, "unreachable");
      try {
        far = await dial(host, stop.signal);
      } catch {
        return finish("unreachable");
      } finally {
        clearTimeout(timer);
      }
      if (why) return far.destroy();
      far.on("error", () => finish("broken"));
      far.on("drain", () => ws.resume());
      far.on("data", (bytes) => {
        down += bytes.length;
        if (down > maxDown[line.size]) return finish("down");
        unsent += bytes.length;
        ws.send(bytes, () => {
          unsent -= bytes.length;
          if (hasEnded && !unsent) finish("done");
          else if (unsent < MOST_UNSENT) far.resume();
        });
        if (unsent >= MOST_UNSENT) far.pause();
      });
      far.on("end", () => { hasEnded = true; if (!unsent) finish("done"); });
      for (const bytes of early.splice(0)) far.write(bytes);
      return ws.resume();
    }

    const counts = (bytes) => { unanswered = 0; up += bytes.length + FRAME_BYTES; if (up > maxUp) finish("up"); return !why; };
    ws.on("message", (bytes, isBinary) => {
      if (why || !counts(bytes)) return;
      if (!isBinary) return finish("text");
      if (far) { if (!far.write(bytes)) ws.pause(); return; }
      early.push(bytes);
      if (isGreeted) return;
      const name = readHello(bytes);
      if (name === undefined) return;
      if (name !== host) return finish("hello"); // Other services answer at the provider's address too, and only its own name leads to it alone.
      isGreeted = true;
      ws.pause();
      reach();
    });
    ws.on("ping", counts);
    ws.on("pong", counts);
    ws.on("error", () => finish("broken"));
    ws.on("close", () => {
      finish("left");
      timers.forEach(clearTimeout);
      log(new Date().toISOString(), "tunnel", provider, line.step, `${Date.now() - startedAt} ms, up ${up}, down ${down}, ${why}`);
    });
  }

  return { upgrade, get open() { return open.size; } };
}
