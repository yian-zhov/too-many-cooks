// The only way out for the server's container: a proxy that opens tunnels to the model providers and to nothing else.
// It cannot read what goes through them, because the server speaks TLS with the provider itself.
import { createServer } from "node:http";
import { connect } from "node:net";
import { fileURLToPath } from "node:url";
import { PROVIDERS } from "./cook-model.mjs";

const PORT = 3128;
const addressOf = (url) => { const { hostname, port } = new URL(url); return `${hostname}:${port || 443}`; };
export const ALLOWED = new Set(Object.values(PROVIDERS).flatMap(({ baseUrl, check }) => [baseUrl, check.url]).map(addressOf));

export function createEgress({ allowed, log = console.log }) {
  const server = createServer((req, res) => res.writeHead(405).end()); // It passes on no plain HTTP.
  server.on("connect", (req, socket, head) => {
    const refuse = (status, why) => { log(why, JSON.stringify(req.url)); socket.end(`HTTP/1.1 ${status}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n`); };
    socket.on("error", () => socket.destroy());
    if (!allowed.has(req.url)) return refuse("403 Forbidden", "refused");
    const at = req.url.lastIndexOf(":");
    let open = false;
    const far = connect(Number(req.url.slice(at + 1)), req.url.slice(0, at), () => {
      open = true;
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) far.write(head);
      far.pipe(socket).pipe(far);
    });
    far.on("error", (err) => { if (open) socket.destroy(); else refuse("502 Bad Gateway", `no connection (${err.code}) to`); });
    socket.on("close", () => far.destroy());
  });
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  createEgress({ allowed: ALLOWED }).listen(PORT, () => console.log(`the way out leads to ${[...ALLOWED].join(", ")}`));
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(0));
}
