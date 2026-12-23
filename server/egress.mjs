// The only way out for the server's container: a proxy that opens tunnels to the model providers and to nothing else.
// It cannot read what goes through them, because the players' browsers speak TLS with the provider themselves.
import { createServer } from "node:http";
import { connect } from "node:net";
import { fileURLToPath } from "node:url";
import { PROVIDERS } from "./menu.mjs";

const PORT = 3128;
const addressOf = (url) => { const { hostname, port } = new URL(url); return `${hostname}:${port || 443}`; };
const addressesOf = ({ baseUrl, check }) => [baseUrl, check.url].map(addressOf);
export const ALLOWED = new Set(Object.values(PROVIDERS).flatMap(addressesOf));

// Some providers refuse the country this machine is in. EGRESS_WAYS names another way to them: "gemini=tunnel:3129" sends what is for
// Gemini to that address, where something must pass it on to Gemini as it is. Returns the provider's address -> { host, port }.
export function waysFrom(text) {
  const ways = new Map();
  for (const part of text ? text.split(",") : []) {
    const [, id, host, port] = part.match(/^(\w+)=([\w.-]+):(\d+)$/) ?? [];
    if (!Object.hasOwn(PROVIDERS, id ?? "") || port < 1 || port > 65535) throw new Error(`EGRESS_WAYS: "${part}" is not like "gemini=tunnel:3129"`);
    for (const address of new Set(addressesOf(PROVIDERS[id]))) {
      if (ways.has(address)) throw new Error(`EGRESS_WAYS names two ways to ${address}`);
      ways.set(address, { host, port: Number(port) });
    }
  }
  return ways;
}

// A provider with a way of its own is never reached directly, even if that way is down.
export function createEgress({ allowed, ways = new Map(), log = console.log }) {
  const server = createServer((req, res) => res.writeHead(405).end()); // It passes on no plain HTTP.
  server.on("connect", (req, socket, head) => {
    const refuse = (status, why) => { log(why, JSON.stringify(req.url)); socket.end(`HTTP/1.1 ${status}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n`); };
    socket.on("error", () => socket.destroy());
    if (!allowed.has(req.url)) return refuse("403 Forbidden", "refused");
    const at = req.url.lastIndexOf(":"), way = ways.get(req.url);
    const { host, port } = way ?? { host: req.url.slice(0, at), port: Number(req.url.slice(at + 1)) };
    const to = way ? `through ${host}:${port} to` : "to";
    let open = false, left = false;
    const far = connect(port, host, () => {
      open = true;
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) far.write(head);
      far.pipe(socket).pipe(far);
    });
    far.on("error", (err) => { if (open) socket.destroy(); else refuse("502 Bad Gateway", `no connection (${err.code}) ${to}`); });
    // A tunnel takes the connection even when its far end cannot get to the provider, and closes it then.
    far.on("close", () => { if (way && open && !left && !far.bytesRead) log(`closed without a word ${to}`, JSON.stringify(req.url)); });
    socket.on("close", () => { left = true; far.destroy(); });
  });
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const ways = waysFrom(process.env.EGRESS_WAYS);
  const described = [...ALLOWED].map((address) => { const way = ways.get(address); return way ? `${address} through ${way.host}:${way.port}` : address; });
  createEgress({ allowed: ALLOWED, ways }).listen(PORT, () => console.log(`the way out leads to ${described.join(", ")}`));
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(0));
}
