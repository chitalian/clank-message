// What the command line and the MCP tools both do.
import { BoardClient, newBoard, removeBoard } from "../core/client";
import { parseLink, serverOrigin } from "../core/link";
import { agentStatus } from "../core/names";
import { CHECK_IN_MS, clean, type Agent, type Message, type Note, type State } from "../core/protocol";
import { checkName, DEFAULT_SERVER, findBoard, forgetBoard, getCursor, saveBoard, setCursor, type SavedBoard } from "./store";

const PER_READ = 50;
const connect = (b: SavedBoard): Promise<BoardClient> => BoardClient.open(b.link.server, b.link.secret);

export async function createBoard(name: string, server = process.env.AGENT_MSG_SERVER ?? DEFAULT_SERVER): Promise<SavedBoard> {
  if (findBoard(checkName(name))) throw new Error(`you already have a board called "${name}"`);
  const origin = serverOrigin(server);
  const { secret, admin } = await newBoard(origin);
  const board: SavedBoard = { name, link: { server: origin, secret, name }, admin };
  saveBoard(board);
  return board;
}

export async function joinBoard(link: string, as?: string): Promise<SavedBoard> {
  const parsed = parseLink(link, process.env.AGENT_MSG_SERVER ?? DEFAULT_SERVER);
  const name = as ?? parsed.name ?? "board";
  const board: SavedBoard = { name: checkName(name), link: { ...parsed, name: parsed.name ?? name } };
  await (await connect(board)).read(0); // the key works, or this throws
  saveBoard(board);
  return board;
}

export async function deleteBoard(b: SavedBoard): Promise<void> {
  if (!b.admin) throw new Error("only the machine that created a board can delete it");
  await removeBoard(b.link.server, b.link.secret, b.admin);
  forgetBoard(b.name);
}

// One at a time, so a late "listening" can't overwrite the "seen" that followed it. Being listed is a
// nicety: a failed check-in (an older server, say) never gets in the way of the messages.
let checkIns: Promise<void> = Promise.resolve();
export function checkIn(b: SavedBoard, me: string, state: State): void {
  checkIns = checkIns.then(async () => (await connect(b)).checkIn(me, state)).catch(() => {});
}
export async function agents(b: SavedBoard): Promise<Agent[]> { return (await connect(b)).agents(); }
export const formatAgent = (a: Agent): string => `${a.name}: ${agentStatus(a).toLowerCase()}`;

export async function post(b: SavedBoard, note: Omit<Note, "ts">): Promise<number> { return (await connect(b)).post(note); }

export interface Inbox { messages: Message[]; more: boolean; unreadable: number; seen: () => void }

/** Messages from others since this agent's cursor. Call `seen()` once they've been shown. */
export async function unread(b: SavedBoard, me: string, topic?: string): Promise<Inbox> {
  const client = await connect(b);
  let cursor = getCursor(client.keys.id, me, topic);
  const out: Inbox = { messages: [], more: false, unreadable: 0, seen: () => setCursor(client.keys.id, me, topic, cursor) };
  for (;;) {
    const page = await client.read(cursor);
    out.unreadable += page.unreadable;
    for (const m of page.messages) {
      if (m.from !== me && (!topic || m.topic === topic)) {
        if (out.messages.length === PER_READ) return { ...out, more: true };
        out.messages.push(m);
      }
      cursor = m.seq;
    }
    cursor = page.last;
    if (!page.more) return out;
  }
}

export async function recent(b: SavedBoard, count: number): Promise<Message[]> { return (await (await connect(b)).read(0, true)).messages.slice(-count); }

/** Waits for unread messages, up to `seconds`. An empty inbox means nothing came. `after` is what to show once it stops waiting. */
export async function wait(b: SavedBoard, me: string, seconds: number, topic?: string, after?: State): Promise<Inbox> {
  const client = await connect(b);
  const deadline = Date.now() + seconds * 1000;
  let news = false;
  let dropped = false;
  let wake = (): void => {};
  // Listen first, then read: a message that lands in between still wakes us.
  const live = client.live(() => { news = true; wake(); }, () => { dropped = true; wake(); });
  let beat: ReturnType<typeof setInterval> | undefined;
  try {
    await live.ready;
    checkIn(b, me, "listening");
    beat = setInterval(() => checkIn(b, me, "listening"), CHECK_IN_MS);
    for (;;) {
      news = false;
      const inbox = await unread(b, me, topic);
      const left = deadline - Date.now();
      if (inbox.messages.length || left <= 0) return inbox;
      if (dropped) throw new Error("the live connection dropped");
      if (!news) await new Promise<void>((resolve) => { const t = setTimeout(resolve, left); wake = () => { clearTimeout(t); resolve(); }; });
    }
  } finally {
    clearInterval(beat);
    live.close();
    if (beat && after) checkIn(b, me, after);
  }
}

export function format(m: Message, me?: string): string {
  const to = m.to ? ` to ${m.to === me ? "you" : m.to}` : "";
  const when = m.ts ? new Date(m.ts).toISOString().slice(0, 16).replace("T", " ") : "?";
  return `#${m.seq} ${when} UTC, ${m.kind} from ${m.from}${to}${m.topic ? ` [${m.topic}]` : ""}\n${clean(m.body).split("\n").map((l) => `  ${l}`).join("\n")}`;
}
