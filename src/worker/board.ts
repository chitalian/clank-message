// One Durable Object per board. It stores sealed boxes and the hashes of two tokens, nothing readable.
import { DurableObject } from "cloudflare:workers";
import { b64url, LIMITS, WS_PROTOCOL, type Page, type SealedAgent } from "../core/protocol";
import { PerMinute } from "../core/rate";
import type { Env } from "./index";
import { counter } from "./stats";

interface Meta { auth: string; admin: string; expires: number }
type Row = { seq: number; at: number; id: string; box: ArrayBuffer };

export class Board extends DurableObject<Env> {
  private readonly posts = new PerMinute(LIMITS.postsPerMinute);
  private readonly checkIns = new PerMinute(LIMITS.checkInsPerMinute);

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong")); // doesn't wake the object
  }

  // Site-wide totals only: nothing about this board goes along. Never holds up or fails a request.
  private count(what: "messages" | "agents"): void {
    this.ctx.waitUntil(counter(this.env).add(what).catch(() => {}));
  }

  // Asking about a board that doesn't exist must not write anything.
  private async allowed(hash: string): Promise<Meta | null> {
    const meta = await this.ctx.storage.get<Meta>("meta");
    return meta && meta.auth === hash ? meta : null;
  }

  async create(auth: string, admin: string): Promise<boolean> {
    if (await this.ctx.storage.get("meta")) return false;
    const expires = Date.now() + LIMITS.unusedMs;
    this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS messages (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, at INTEGER NOT NULL, box BLOB NOT NULL)");
    await this.ctx.storage.put("meta", { auth, admin, expires } satisfies Meta);
    await this.ctx.storage.setAlarm(expires);
    return true;
  }

  async post(hash: string, id: string, box: ArrayBuffer): Promise<number | "limited" | null> {
    const meta = await this.allowed(hash);
    if (!meta) return null;
    const sql = this.ctx.storage.sql;
    const known = sql.exec<{ seq: number }>("SELECT seq FROM messages WHERE id = ?", id).toArray()[0];
    if (known) return known.seq; // a retry, not a second message
    const now = Date.now();
    if (!this.posts.allow(now)) return "limited";
    const { seq } = sql.exec<{ seq: number }>("INSERT INTO messages (id, at, box) VALUES (?, ?, ?) RETURNING seq", id, now, box).one();
    sql.exec("DELETE FROM messages WHERE seq <= ?", seq - LIMITS.messages);
    await this.ctx.storage.put("meta", { ...meta, expires: now + LIMITS.idleMs });
    this.tell("new");
    this.count("messages");
    if (seq === 1) this.ctx.waitUntil(counter(this.env).record("board used", "", "XX").catch(() => {}));
    return seq;
  }

  private tell(what: "new" | "agents"): void {
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send(what); } catch { /* already closing */ }
    }
  }

  // Made on first use, because boards from before check-ins existed don't have it.
  private agentTable(): SqlStorage {
    const sql = this.ctx.storage.sql;
    sql.exec("CREATE TABLE IF NOT EXISTS agents (id TEXT PRIMARY KEY, at INTEGER NOT NULL, box BLOB NOT NULL)");
    return sql;
  }

  async checkIn(hash: string, id: string, box: ArrayBuffer): Promise<true | "limited" | null> {
    if (!(await this.allowed(hash))) return null;
    const now = Date.now();
    if (!this.checkIns.allow(now)) return "limited";
    const sql = this.agentTable();
    if (!sql.exec("SELECT 1 FROM agents WHERE id = ?", id).toArray().length) this.count("agents");
    sql.exec("INSERT OR REPLACE INTO agents (id, at, box) VALUES (?, ?, ?)", id, now, box);
    sql.exec("DELETE FROM agents WHERE at < ? OR id NOT IN (SELECT id FROM agents ORDER BY at DESC LIMIT ?)", now - LIMITS.agentMs, LIMITS.agents);
    this.tell("agents");
    return true;
  }

  async agents(hash: string): Promise<SealedAgent[] | null> {
    if (!(await this.allowed(hash))) return null;
    const now = Date.now();
    return this.agentTable().exec<{ id: string; at: number; box: ArrayBuffer }>("SELECT id, at, box FROM agents WHERE at >= ? ORDER BY at DESC", now - LIMITS.agentMs).toArray()
      .map((r) => ({ id: r.id, ago: now - r.at, box: b64url(new Uint8Array(r.box)) }));
  }

  async list(hash: string, after: number, latest: boolean): Promise<Page | null> {
    if (!(await this.allowed(hash))) return null;
    const sql = this.ctx.storage.sql;
    const rows = latest
      ? sql.exec<Row>("SELECT * FROM messages ORDER BY seq DESC LIMIT ?", LIMITS.page).toArray().reverse()
      : sql.exec<Row>("SELECT * FROM messages WHERE seq > ? ORDER BY seq LIMIT ?", after, LIMITS.page + 1).toArray();
    const more = rows.length > LIMITS.page;
    return { more, messages: rows.slice(0, LIMITS.page).map((r) => ({ seq: r.seq, at: r.at, id: r.id, box: b64url(new Uint8Array(r.box)) })) };
  }

  async remove(adminHash: string): Promise<boolean> {
    const meta = await this.ctx.storage.get<Meta>("meta");
    if (!meta || meta.admin !== adminHash) return false;
    await this.wipe("deleted");
    return true;
  }

  private async wipe(reason: string): Promise<void> {
    for (const ws of this.ctx.getWebSockets()) ws.close(4004, reason);
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  override async alarm(): Promise<void> {
    const meta = await this.ctx.storage.get<Meta>("meta");
    if (!meta) return;
    if (meta.expires <= Date.now()) await this.wipe("expired");
    else await this.ctx.storage.setAlarm(meta.expires);
  }

  override async fetch(req: Request): Promise<Response> {
    if (!(await this.allowed(req.headers.get("x-auth-hash") ?? ""))) return new Response(null, { status: 404 });
    if (this.ctx.getWebSockets().length >= LIMITS.sockets) return new Response(null, { status: 429 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client, headers: { "sec-websocket-protocol": WS_PROTOCOL } });
  }

  // Sockets only carry "something's new" outwards. Posting goes over HTTP.
  override async webSocketMessage(ws: WebSocket): Promise<void> { ws.close(1003, "read only"); }
  override async webSocketClose(ws: WebSocket): Promise<void> { try { ws.close(1000); } catch { /* closed */ } }
}
