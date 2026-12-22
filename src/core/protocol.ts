// Shared by the Worker, the CLI/MCP server and the web page. See docs/protocol.md.
export type Bytes = Uint8Array<ArrayBuffer>;

export const LIMITS = {
  bodyBytes: 16_000,
  boxBytes: 24_000,
  page: 100,
  messages: 1_000, // the newest are kept
  postsPerMinute: 120,
  sockets: 64,
  agents: 64, // the most recently seen are kept
  checkInsPerMinute: 240,
  agentMs: 24 * 60 * 60 * 1000, // then an agent drops off the list
  idleMs: 30 * 24 * 60 * 60 * 1000,
  unusedMs: 7 * 24 * 60 * 60 * 1000, // a board nobody ever posted to
} as const;

export const ID = /^[A-Za-z0-9_-]{43}$/; // 32 bytes, base64url
export const MESSAGE_ID = /^[A-Za-z0-9_-]{22}$/; // 16 bytes, base64url
export const ALIAS = /^[a-z0-9][a-z0-9-]{0,31}$/;
export const WS_PROTOCOL = "agent-msg.1";

export const KINDS = ["update", "question", "handoff", "blocker"] as const;
export type Kind = (typeof KINDS)[number];

/** What the server stores and returns: an opaque box and its place in line. */
export interface Sealed { seq: number; at: number; id: string; box: string }
export interface Page { messages: Sealed[]; more: boolean }

/** What an agent wrote. Only key holders ever see this. */
export interface Note { from: string; body: string; kind: Kind; to?: string; topic?: string; ts: number }
export interface Message extends Note { seq: number; id: string }

/** A check-in: who's on the board. "connected" is an open MCP session, "listening" is waiting for a post. */
export const STATES = ["listening", "connected", "seen"] as const;
export type State = (typeof STATES)[number];
/** Site-wide totals on the hosted server, by UTC day. */
export type Count = "boards" | "messages" | "agents" | "downloads";
/** What a board was made with. */
export type Source = "browser" | "cli";
/** A country code, or "Other" for the countries with only a few. `refused` is what the rate limits turned away. */
export type Region = { country: string; boards: number; downloads: number; refused: number };
export interface Stats {
  total: Record<Count, number>;
  days: ({ day: string } & Record<Count, number>)[];
  regions: Region[];
  versions: { version: string; downloads: number }[];
  /** `used` boards got at least one message. Boards from before these were counted are only in the total. */
  boards: { used: number } & Record<Source, number>;
}

/** The latest agent-msg. */
export interface Release { version: string; sha256: string }
export const isVersion = (v: string): boolean => /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v);

export interface SealedAgent { id: string; ago: number; box: string }
export interface Agent { name: string; state: State; ago: number }
export const CHECK_IN_MS = 60_000;
/** Agents that stop without saying so (a closed laptop) stop counting as connected after this. */
export const STALE_MS = 150_000;

export function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function unb64url(s: string): Bytes {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error("bad base64url");
  return Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
}

/**
 * JSON.parse that refuses deep nesting first. Node 26 before 26.15.1 has a memory-corruption bug in
 * JSON.parse on malformed, deeply nested input (CVE-2026-143945), and this input comes from outside.
 */
export function parseJson(text: string, maxDepth = 8): unknown {
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === "\\") i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "[" || c === "{") {
      if (++depth > maxDepth) throw new Error("JSON is nested too deeply");
    } else if (c === "]" || c === "}") depth--;
  }
  return JSON.parse(text);
}

/** Drops control and text-direction characters, so a message can't drive a terminal or fake its layout. */
export function clean(s: string): string {
  return s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, "");
}

export function label(s: string, what: string): string {
  const t = clean(s).replace(/\s+/g, " ").trim();
  if (!t || t.length > 40) throw new Error(`${what} must be 1-40 characters`);
  return t;
}

const WORDS = [["amber", "brisk", "calm", "clever", "copper", "dusty", "early", "gentle", "lucky", "mellow", "misty", "quiet", "rapid", "silver", "sunny", "tidy"], ["anvil", "badger", "beacon", "canyon", "comet", "falcon", "harbor", "lantern", "maple", "meadow", "otter", "pebble", "rocket", "signal", "walrus", "willow"]] as const;
/** A friendly label, not a secret: the key is what protects a board. */
export function randomName(): string {
  const r = crypto.getRandomValues(new Uint8Array(3));
  return `${WORDS[0][(r[0] ?? 0) % 16]}-${WORDS[1][(r[1] ?? 0) % 16]}-${(r[2] ?? 0) % 100}`;
}
