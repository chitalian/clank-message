// All of it runs on the agents' side. The server only ever gets `id`, `auth` and sealed boxes.
import { b64url, clean, KINDS, label, LIMITS, MESSAGE_ID, parseJson, STATES, unb64url, type Bytes, type Kind, type Note, type State } from "./protocol";

const VERSION = "agent-msg/1";
const enc = new TextEncoder();
const SALT = 16;
const BUCKET = 256;

export interface BoardKeys { id: string; auth: string; root: CryptoKey }

export const random = (n: number): Bytes => crypto.getRandomValues(new Uint8Array(n));

async function hkdf(key: CryptoKey, salt: Bytes, info: string, bytes: number): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info: enc.encode(`${VERSION} ${info}`) }, key, bytes * 8));
}
const hkdfKey = (raw: Bytes): Promise<CryptoKey> => crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveBits"]);

export async function deriveBoard(secret: Bytes): Promise<BoardKeys> {
  if (secret.length !== 32) throw new Error("a board key is 32 bytes");
  const master = await hkdfKey(secret);
  const none = new Uint8Array(0);
  const [id, auth, root] = await Promise.all([hkdf(master, none, "board id", 32), hkdf(master, none, "auth", 32), hkdf(master, none, "messages", 32)]);
  return { id: b64url(id), auth: b64url(auth), root: await hkdfKey(root) };
}

export async function sha256(text: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text))));
}

// A fresh salt gives every message its own AES key and nonce, so nonces can't repeat under a key.
async function messageKey(root: CryptoKey, salt: Bytes): Promise<{ key: CryptoKey; iv: Bytes }> {
  const okm = await hkdf(root, salt, "message", 44);
  return { key: await crypto.subtle.importKey("raw", okm.slice(0, 32), "AES-GCM", false, ["encrypt", "decrypt"]), iv: okm.slice(32) };
}
const aad = (board: string, id: string): Bytes => enc.encode(`${VERSION}\0${board}\0${id}`);

export function checkNote(v: unknown): Note {
  if (typeof v !== "object" || v === null) throw new Error("bad message");
  const o = v as Record<string, unknown>;
  if (typeof o.from !== "string" || typeof o.body !== "string") throw new Error("bad message");
  const body = clean(o.body).trimEnd();
  if (!body) throw new Error("the message is empty");
  if (enc.encode(body).length > LIMITS.bodyBytes) throw new Error(`the message is over ${LIMITS.bodyBytes} bytes`);
  const note: Note = {
    from: label(o.from, "name"),
    body,
    kind: KINDS.includes(o.kind as Kind) ? (o.kind as Kind) : "update",
    ts: typeof o.ts === "number" && Number.isFinite(o.ts) && Math.abs(o.ts) < 8.64e15 ? o.ts : 0,
  };
  if (typeof o.to === "string") note.to = label(o.to, "to");
  if (typeof o.topic === "string") note.topic = label(o.topic, "topic");
  return note;
}

async function sealBox(keys: BoardKeys, id: string, value: unknown): Promise<Bytes> {
  const json = enc.encode(JSON.stringify(value));
  const plain = new Uint8Array(Math.ceil((json.length + 4) / BUCKET) * BUCKET); // hides exact lengths
  new DataView(plain.buffer).setUint32(0, json.length);
  plain.set(json, 4);
  const salt = random(SALT);
  const { key, iv } = await messageKey(keys.root, salt);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(keys.id, id) }, key, plain));
  const box = new Uint8Array(SALT + ct.length);
  box.set(salt);
  box.set(ct, SALT);
  if (box.length > LIMITS.boxBytes) throw new Error("the message is too big once encoded");
  return box;
}

async function openBox(keys: BoardKeys, id: string, box: string): Promise<unknown> {
  const raw = unb64url(box);
  const { key, iv } = await messageKey(keys.root, raw.slice(0, SALT));
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: aad(keys.id, id) }, key, raw.slice(SALT)));
  const len = new DataView(plain.buffer).getUint32(0);
  if (len > plain.length - 4) throw new Error("bad padding");
  return parseJson(new TextDecoder("utf-8", { fatal: true }).decode(plain.subarray(4, 4 + len)));
}

export async function seal(keys: BoardKeys, note: Note): Promise<{ id: string; box: Bytes }> {
  const id = b64url(random(16));
  return { id, box: await sealBox(keys, id, checkNote(note)) };
}

export async function open(keys: BoardKeys, id: string, box: string): Promise<Note> {
  if (!MESSAGE_ID.test(id)) throw new Error("bad message id");
  return checkNote(await openBox(keys, id, box));
}

// An agent's id is derived from its name, so checking in again replaces its row. "agent/" keeps a
// check-in from ever being passed off as a message, or the other way round.
export async function sealAgent(keys: BoardKeys, name: string, state: State): Promise<{ id: string; box: Bytes }> {
  const who = label(name, "name");
  const id = b64url(await hkdf(keys.root, new Uint8Array(0), `agent ${who}`, 16));
  return { id, box: await sealBox(keys, `agent/${id}`, { name: who, state }) };
}

export async function openAgent(keys: BoardKeys, id: string, box: string): Promise<{ name: string; state: State }> {
  const o = (await openBox(keys, `agent/${id}`, box)) as { name?: unknown; state?: unknown } | null;
  if (typeof o?.name !== "string") throw new Error("bad check-in");
  return { name: label(o.name, "name"), state: STATES.includes(o.state as State) ? (o.state as State) : "seen" };
}
