// Everything local lives in ~/.agent-msg (0700), one file per board so sessions don't race.
import { chmodSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { formatLink, parseLink, type Link } from "../core/link";
import { ALIAS, parseJson } from "../core/protocol";

export const DEFAULT_SERVER = "https://clankmessage.com";
export const home = (): string => process.env.AGENT_MSG_HOME ?? join(homedir(), ".agent-msg");

export interface SavedBoard { name: string; link: Link; admin?: string }

export function writeText(path: string, data: string): void {
  const tmp = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(tmp, data, { mode: 0o600 });
  renameSync(tmp, path);
}
export function dir(name: string): string {
  mkdirSync(home(), { recursive: true, mode: 0o700 });
  chmodSync(home(), 0o700);
  const d = join(home(), name);
  mkdirSync(d, { recursive: true, mode: 0o700 });
  return d;
}
export function readText(path: string): string | null {
  try { return readFileSync(path, "utf8"); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

export function checkName(name: string): string {
  if (!ALIAS.test(name)) throw new Error("a board name is 1-32 lowercase letters, digits or dashes");
  return name;
}

export function saveBoard(b: SavedBoard): void {
  const old = findBoard(checkName(b.name));
  if (old && formatLink(old.link) !== formatLink(b.link)) throw new Error(`you already have a different board called "${b.name}": pick another name`);
  const admin = b.admin ?? old?.admin;
  writeText(join(dir("boards"), `${b.name}.json`), JSON.stringify({ link: formatLink(b.link), ...(admin ? { admin } : {}) }));
}
export function findBoard(name: string): SavedBoard | null {
  const text = readText(join(dir("boards"), `${checkName(name)}.json`));
  if (text === null) return null;
  const v = parseJson(text) as { link: string; admin?: string };
  return { name, link: parseLink(v.link), ...(v.admin ? { admin: v.admin } : {}) };
}
export function listBoards(): SavedBoard[] {
  return readdirSync(dir("boards")).filter((f) => f.endsWith(".json")).map((f) => findBoard(f.slice(0, -5))).filter((b) => b !== null);
}
export function forgetBoard(name: string): void { rmSync(join(dir("boards"), `${checkName(name)}.json`), { force: true }); }

/** The named board, or the only one there is. */
export function pickBoard(name?: string): SavedBoard {
  const all = listBoards();
  if (name) {
    const b = findBoard(name);
    if (b) return b;
    throw new Error(`no board called "${name}" here. ${all.length ? `Boards: ${all.map((x) => x.name).join(", ")}` : "Join one with its link first."}`);
  }
  if (all.length === 1 && all[0]) return all[0];
  throw new Error(all.length ? `say which board: ${all.map((x) => x.name).join(", ")}` : "no boards yet: join one with its link first");
}

// A cursor per board, agent and topic: reading one topic never skips messages in another.
const cursorPath = (board: string, me: string, topic = ""): string =>
  join(dir("cursors"), createHash("sha256").update(JSON.stringify([board, me, topic])).digest("hex").slice(0, 32));
export function getCursor(board: string, me: string, topic?: string): number {
  const n = Number(readText(cursorPath(board, me, topic)) ?? 0);
  return Number.isSafeInteger(n) && n >= 0 ? n : 0;
}
export function setCursor(board: string, me: string, topic: string | undefined, seq: number): void { writeText(cursorPath(board, me, topic), String(seq)); }
