// Talks to a board from Node or a browser. Encrypts before sending and decrypts after receiving.
import { deriveBoard, open, openAgent, random, seal, sealAgent, sha256, type BoardKeys } from "./crypto";
import { b64url, MESSAGE_ID, parseJson, STALE_MS, WS_PROTOCOL, type Agent, type Bytes, type Message, type Note, type Sealed, type SealedAgent, type State } from "./protocol";

export class BoardError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const REASONS: Record<number, string> = {
  404: "no such board: the key is wrong, or the board was deleted or expired",
  409: "that board already exists",
  413: "the message is too big",
  429: "too many requests: wait a minute and try again",
  503: "this server isn't taking new boards right now",
};

function isSealed(v: unknown): v is Sealed {
  const o = v as Partial<Sealed> | null;
  return typeof o === "object" && o !== null && Number.isSafeInteger(o.seq) && typeof o.id === "string" && MESSAGE_ID.test(o.id) && typeof o.box === "string";
}

export async function request(server: string, path: string, auth: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(server + path, {
    ...init, redirect: "error", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(20_000),
    headers: { ...(init.headers as Record<string, string> | undefined), authorization: `Bearer ${auth}` },
  });
  if (!res.ok) throw new BoardError(res.status, REASONS[res.status] ?? `the server answered ${res.status}`);
  return res;
}

/** Makes a board. The key is made here and never sent; the server gets hashes of two tokens. */
export async function newBoard(server: string): Promise<{ secret: Bytes; admin: string }> {
  const secret = random(32);
  const admin = b64url(random(32));
  const keys = await deriveBoard(secret);
  await request(server, `/v1/boards/${keys.id}`, keys.auth, { method: "PUT", headers: { "x-admin-hash": await sha256(admin) } });
  return { secret, admin };
}
export async function removeBoard(server: string, secret: Bytes, admin: string): Promise<void> {
  await request(server, `/v1/boards/${(await deriveBoard(secret)).id}`, admin, { method: "DELETE" });
}

export interface Batch { messages: Message[]; last: number; more: boolean; unreadable: number }

export class BoardClient {
  private constructor(readonly server: string, readonly keys: BoardKeys) {}
  static async open(server: string, secret: Bytes): Promise<BoardClient> {
    return new BoardClient(server, await deriveBoard(secret));
  }
  private get path(): string { return `/v1/boards/${this.keys.id}`; }

  async post(note: Omit<Note, "ts">): Promise<number> {
    const { id, box } = await seal(this.keys, { ...note, ts: Date.now() });
    const res = await request(this.server, `${this.path}/messages/${id}`, this.keys.auth, { method: "PUT", body: box, headers: { "content-type": "application/octet-stream" } });
    return Number(await res.text());
  }

  async read(after: number, latest = false): Promise<Batch> {
    const res = await request(this.server, `${this.path}/messages?${latest ? "latest=1" : `after=${after}`}`, this.keys.auth);
    const page = parseJson(await res.text()) as { messages?: unknown; more?: unknown } | null;
    if (!page || !Array.isArray(page.messages)) throw new Error("the server sent something unexpected");
    const batch: Batch = { messages: [], last: after, more: page.more === true, unreadable: 0 };
    for (const s of page.messages) {
      if (!isSealed(s) || s.seq <= batch.last) continue;
      batch.last = s.seq;
      const m = await this.unseal(s);
      if (m) batch.messages.push(m);
      else batch.unreadable++;
    }
    return batch;
  }

  private async unseal(s: Sealed): Promise<Message | null> {
    try { return { ...(await open(this.keys, s.id, s.box)), seq: s.seq, id: s.id }; } catch { return null; }
  }

  /** Tells the board's other key holders that this agent is here. The server can't read the name. */
  async checkIn(name: string, state: State): Promise<void> {
    const { id, box } = await sealAgent(this.keys, name, state);
    await request(this.server, `${this.path}/agents/${id}`, this.keys.auth, { method: "PUT", body: box, headers: { "content-type": "application/octet-stream" } });
  }

  /** Who has checked in over the last day, most recent first. */
  async agents(): Promise<Agent[]> {
    const page = parseJson(await (await request(this.server, `${this.path}/agents`, this.keys.auth)).text()) as { agents?: unknown } | null;
    if (!page || !Array.isArray(page.agents)) throw new Error("the server sent something unexpected");
    const out: Agent[] = [];
    for (const a of page.agents as (Partial<SealedAgent> | null)[]) {
      if (typeof a?.id !== "string" || typeof a.box !== "string" || typeof a.ago !== "number") continue;
      try {
        const { name, state } = await openAgent(this.keys, a.id, a.box);
        out.push({ name, ago: Math.max(0, a.ago), state: a.ago > STALE_MS ? "seen" : state });
      } catch { /* not made with this board's key */ }
    }
    return out;
  }

  /** Calls `poke` whenever something new is on the board. The caller then reads from its own cursor. */
  live(poke: () => void, closed: () => void, agents: () => void = () => {}): { ready: Promise<void>; close: () => void } {
    const ws = new WebSocket(`${this.server.replace(/^http/, "ws")}${this.path}/live`, [WS_PROTOCOL, this.keys.auth]);
    const ping = setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send("ping"); }, 30_000);
    const ready = new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", () => reject(new Error("couldn't open the live connection")));
    });
    ready.catch(() => {});
    ws.addEventListener("message", (e) => { if (e.data === "new") poke(); else if (e.data === "agents") agents(); });
    ws.addEventListener("close", () => { clearInterval(ping); closed(); });
    return { ready, close: () => ws.close() };
  }
}
