// `agent-msg serve`: the same board, API and web page as clankmessage.com, on this machine only.
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { join } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { handle, liveRequest } from "../core/api";
import { LIMITS, WS_PROTOCOL } from "../core/protocol";
import { Boards } from "./boards";
import { DEFAULT_SERVER, dir } from "./store";
import { SITE } from "virtual:site";

export const DEFAULT_PORT = 4747;
async function body(req: IncomingMessage): Promise<Buffer | null> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const c of req as AsyncIterable<Buffer>) {
    if ((size += c.length) > LIMITS.boxBytes) return null;
    parts.push(c);
  }
  return Buffer.concat(parts);
}

/** Listens on 127.0.0.1. Resolves once it's up, with a way to stop it. */
export async function serve(port: number): Promise<{ origin: string; stop: () => Promise<void> }> {
  const boards = new Boards(join(dir("serve"), "boards.sqlite"));
  const local = (req: IncomingMessage): boolean => /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? ""); // no DNS rebinding
  const file = (path: string): { type: string; text: string } | undefined =>
    path === "/agent-msg.mjs" ? { type: "text/javascript; charset=utf-8", text: readFileSync(process.argv[1] ?? "", "utf8") } : SITE[path];
  const http = createServer((req, res) => {
    void (async () => {
      if (!local(req)) return res.writeHead(403).end();
      const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
      const found = req.method === "GET" ? file(url.pathname) : undefined;
      if (found) {
        // The install commands should point at this server, not the hosted one.
        const text = ["/", "/install.sh"].includes(url.pathname) ? found.text.replaceAll(DEFAULT_SERVER, url.origin) : found.text;
        return res.writeHead(200, {
          "content-type": found.type, "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
          "content-security-policy": `default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self' ws://${req.headers.host}; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
        }).end(text);
      }
      const data = await body(req);
      if (!data) return res.writeHead(413).end();
      const out = await handle(new Request(url, {
        method: req.method ?? "GET",
        headers: { authorization: req.headers.authorization ?? "", "x-admin-hash": String(req.headers["x-admin-hash"] ?? ""), "content-length": String(data.length) },
        ...(data.length ? { body: new Uint8Array(data) } : {}),
      }), { board: (id) => boards.board(id), mayCreate: async () => 200 });
      return res.writeHead(out.status, Object.fromEntries(out.headers)).end(Buffer.from(await out.arrayBuffer()));
    })().catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); });
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024, handleProtocols: () => WS_PROTOCOL });
  http.on("upgrade", (req, socket, head) => {
    void (async () => {
      const path = new URL(req.url ?? "/", "http://localhost").pathname;
      const live = local(req) ? await liveRequest(path, req.headers["sec-websocket-protocol"] ?? null) : null;
      if (!live || !boards.has(live.id, "auth", live.authHash)) return socket.end("HTTP/1.1 404 Not Found\r\nconnection: close\r\n\r\n");
      const set = boards.sockets.get(live.id) ?? new Set<WebSocket>();
      if (set.size >= LIMITS.sockets) return socket.end("HTTP/1.1 429 Too Many Requests\r\nconnection: close\r\n\r\n");
      boards.sockets.set(live.id, set);
      return wss.handleUpgrade(req, socket, head, (ws) => {
        set.add(ws);
        ws.on("message", (d) => { if (String(d) === "ping") ws.send("pong"); else ws.close(1003, "read only"); });
        ws.on("close", () => set.delete(ws));
        ws.on("error", () => ws.terminate());
      });
    })().catch(() => socket.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    http.once("error", (e: NodeJS.ErrnoException) => reject(e.code === "EADDRINUSE" ? new Error(`port ${port} is in use. If that's already agent-msg, use: agent-msg create <name> --server http://127.0.0.1:${port}. Or pick another --port`) : e));
    http.listen(port, "127.0.0.1", resolve);
  });
  const at = http.address();
  return {
    origin: `http://127.0.0.1:${typeof at === "object" && at ? at.port : port}`,
    stop: async () => { for (const c of wss.clients) c.terminate(); http.closeAllConnections(); await new Promise((r) => http.close(r)); boards.close(); },
  };
}
