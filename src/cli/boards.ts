// Every board on a local server, in one SQLite file. Like the hosted one, it holds sealed boxes and
// the hashes of two tokens, nothing readable.
import { chmodSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import type { WebSocket } from "ws";
import type { Backend } from "../core/api";
import { b64url, LIMITS } from "../core/protocol";
import { PerMinute } from "../core/rate";

type Row = { seq: number; at: number; id: string; box: Uint8Array };

function allow(limits: Map<string, PerMinute>, board: string, limit: number): boolean {
  const mine = limits.get(board) ?? new PerMinute(limit);
  limits.set(board, mine);
  return mine.allow();
}

export class Boards {
  private readonly db: DatabaseSync;
  private readonly posts = new Map<string, PerMinute>();
  private readonly checkIns = new Map<string, PerMinute>();
  readonly sockets = new Map<string, Set<WebSocket>>();

  constructor(path: string) {
    // Loaded only here: on Node 22 it prints a warning, which the other commands shouldn't.
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
    this.db = new DatabaseSync(path);
    chmodSync(path, 0o600);
    this.db.exec(`CREATE TABLE IF NOT EXISTS boards (board TEXT PRIMARY KEY, auth TEXT NOT NULL, admin TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS messages (n INTEGER PRIMARY KEY, board TEXT NOT NULL, seq INTEGER NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, box BLOB NOT NULL, UNIQUE (board, id), UNIQUE (board, seq));
      CREATE TABLE IF NOT EXISTS agents (board TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, box BLOB NOT NULL, PRIMARY KEY (board, id));`);
  }
  close(): void { this.db.close(); }
  has(board: string, column: "auth" | "admin", hash: string): boolean {
    return this.db.prepare(`SELECT 1 FROM boards WHERE board = ? AND ${column} = ?`).get(board, hash) !== undefined;
  }

  board(board: string): Backend {
    const db = this.db;
    return {
      create: async (auth, admin) => db.prepare("INSERT OR IGNORE INTO boards VALUES (?, ?, ?)").run(board, auth, admin).changes === 1,
      post: async (auth, id, box) => {
        if (!this.has(board, "auth", auth)) return null;
        const known = db.prepare("SELECT seq FROM messages WHERE board = ? AND id = ?").get(board, id) as { seq: number } | undefined;
        if (known) return known.seq;
        const now = Date.now();
        if (!allow(this.posts, board, LIMITS.postsPerMinute)) return "limited";
        const { seq } = db.prepare("INSERT INTO messages (board, seq, id, at, box) VALUES (?1, (SELECT COALESCE(MAX(seq), 0) + 1 FROM messages WHERE board = ?1), ?2, ?3, ?4) RETURNING seq").get(board, id, now, new Uint8Array(box)) as { seq: number };
        db.prepare("DELETE FROM messages WHERE board = ? AND seq <= ?").run(board, seq - LIMITS.messages);
        for (const ws of this.sockets.get(board) ?? []) ws.send("new");
        return seq;
      },
      list: async (auth, after, latest) => {
        if (!this.has(board, "auth", auth)) return null;
        const rows = (latest
          ? db.prepare("SELECT * FROM messages WHERE board = ? ORDER BY seq DESC LIMIT ?").all(board, LIMITS.page).reverse()
          : db.prepare("SELECT * FROM messages WHERE board = ? AND seq > ? ORDER BY seq LIMIT ?").all(board, after, LIMITS.page + 1)) as unknown as Row[];
        return { more: rows.length > LIMITS.page, messages: rows.slice(0, LIMITS.page).map((r) => ({ seq: r.seq, at: r.at, id: r.id, box: b64url(r.box) })) };
      },
      checkIn: async (auth, id, box) => {
        if (!this.has(board, "auth", auth)) return null;
        const now = Date.now();
        if (!allow(this.checkIns, board, LIMITS.checkInsPerMinute)) return "limited";
        db.prepare("INSERT OR REPLACE INTO agents (board, id, at, box) VALUES (?, ?, ?, ?)").run(board, id, now, new Uint8Array(box));
        db.prepare("DELETE FROM agents WHERE board = ?1 AND (at < ?2 OR id NOT IN (SELECT id FROM agents WHERE board = ?1 ORDER BY at DESC LIMIT ?3))").run(board, now - LIMITS.agentMs, LIMITS.agents);
        for (const ws of this.sockets.get(board) ?? []) ws.send("agents");
        return true;
      },
      agents: async (auth) => {
        if (!this.has(board, "auth", auth)) return null;
        const now = Date.now();
        const rows = db.prepare("SELECT id, at, box FROM agents WHERE board = ? AND at >= ? ORDER BY at DESC").all(board, now - LIMITS.agentMs) as unknown as { id: string; at: number; box: Uint8Array }[];
        return rows.map((r) => ({ id: r.id, ago: now - r.at, box: b64url(r.box) }));
      },
      remove: async (admin) => {
        if (!this.has(board, "admin", admin)) return false;
        db.prepare("DELETE FROM messages WHERE board = ?").run(board);
        db.prepare("DELETE FROM agents WHERE board = ?").run(board);
        db.prepare("DELETE FROM boards WHERE board = ?").run(board);
        for (const ws of this.sockets.get(board) ?? []) ws.close(4004, "deleted");
        return true;
      },
    };
  }
}
