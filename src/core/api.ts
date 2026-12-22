// The HTTP API, shared by the Cloudflare Worker and `agent-msg serve`. It checks the shape of a
// request and hashes tokens. It never sees a key or a readable message, and it parses no JSON.
import { sha256 } from "./crypto";
import { ID, LIMITS, MESSAGE_ID, WS_PROTOCOL, type Page, type SealedAgent } from "./protocol";

/** One board. Every method takes the hash of the caller's token and refuses if it doesn't match. */
export interface Backend {
  create(authHash: string, adminHash: string): Promise<boolean>;
  post(authHash: string, messageId: string, box: ArrayBuffer): Promise<number | "limited" | null>;
  list(authHash: string, after: number, latest: boolean): Promise<Page | null>;
  checkIn(authHash: string, agentId: string, box: ArrayBuffer): Promise<true | "limited" | null>;
  agents(authHash: string): Promise<SealedAgent[] | null>;
  remove(adminHash: string): Promise<boolean>;
}
export interface Host { board(id: string): Backend; mayCreate(): Promise<200 | 429 | 503> }

export const reply = (status: number, body = ""): Response =>
  new Response(body || null, { status, headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff" } });

/** The board id and token hash of a live-connection request, or null if it isn't a good one. */
export async function liveRequest(path: string, protocols: string | null): Promise<{ id: string; authHash: string } | null> {
  const id = /^\/v1\/boards\/([^/]+)\/live$/.exec(path)?.[1];
  const [protocol, auth = ""] = (protocols ?? "").split(",").map((s) => s.trim());
  return id && ID.test(id) && protocol === WS_PROTOCOL && ID.test(auth) ? { id, authHash: await sha256(auth) } : null;
}

export async function handle(req: Request, host: Host): Promise<Response> {
  const url = new URL(req.url);
  const m = /^\/v1\/boards\/([^/]+)(?:\/(messages|agents)(?:\/([^/]+))?)?$/.exec(url.pathname);
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.get("authorization") ?? "")?.[1];
  // A wrong key and a missing board look the same from outside.
  if (!m?.[1] || !ID.test(m[1]) || !token) return reply(404);
  const [, id, section, itemId] = m;
  const board = host.board(id);
  const hash = await sha256(token);

  if (!section && req.method === "PUT") {
    const admin = req.headers.get("x-admin-hash") ?? "";
    if (!ID.test(admin)) return reply(400);
    const allowed = await host.mayCreate();
    if (allowed !== 200) return reply(allowed);
    return reply((await board.create(hash, admin)) ? 201 : 409);
  }
  if (!section && req.method === "DELETE") return reply((await board.remove(hash)) ? 204 : 404);

  if (itemId && req.method === "PUT") {
    if (!MESSAGE_ID.test(itemId)) return reply(400);
    const length = Number(req.headers.get("content-length") ?? NaN);
    if (!Number.isInteger(length) || length < 32) return reply(400);
    if (length > LIMITS.boxBytes) return reply(413);
    const box = await req.arrayBuffer();
    if (box.byteLength > LIMITS.boxBytes) return reply(413);
    if (section === "agents") {
      const done = await board.checkIn(hash, itemId, box);
      return reply(done === true ? 204 : done === "limited" ? 429 : 404);
    }
    const out = await board.post(hash, itemId, box);
    return typeof out === "number" ? reply(200, String(out)) : reply(out === "limited" ? 429 : 404);
  }
  const json = (v: unknown): Response => Response.json(v, { headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  if (section === "agents" && !itemId && req.method === "GET") {
    const agents = await board.agents(hash);
    return agents ? json({ agents }) : reply(404);
  }
  if (section === "messages" && !itemId && req.method === "GET") {
    const after = Number(url.searchParams.get("after") ?? 0);
    if (!Number.isSafeInteger(after) || after < 0) return reply(400);
    const page = await board.list(hash, after, url.searchParams.get("latest") === "1");
    return page ? json(page) : reply(404);
  }
  return reply(405);
}
