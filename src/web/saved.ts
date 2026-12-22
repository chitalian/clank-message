// What this browser remembers: the boards it has opened, keys included, and the name you post under.
// The address bar only ever shows a board's name, so every saved board has a different one.
import { formatFragment, parseFragment } from "../core/link";
import { randomHero } from "../core/names";
import { ALIAS, type Bytes } from "../core/protocol";

/** `admin` is the token that can delete the board, or "" if someone else made it. */
export interface SavedBoard { name: string; secret: Bytes; admin: string }

const BOARDS = "boards"; // { "<name>.<key>": admin token }
const NAME = "name";
const LONGEST_NAME = 32;

const same = (a: Bytes, b: Bytes): boolean => a.length === b.length && a.every((byte, i) => byte === b[i]);

function unusedName(wanted: string, boards: SavedBoard[]): string {
  const taken = new Set(boards.map((b) => b.name));
  let name = wanted;
  for (let n = 2; taken.has(name); n++) name = `${wanted.slice(0, LONGEST_NAME - String(n).length - 1)}-${n}`;
  return name;
}

export function savedBoards(): SavedBoard[] {
  let stored: Record<string, string> = {};
  try { stored = JSON.parse(localStorage.getItem(BOARDS) ?? "{}") as Record<string, string>; } catch { /* start again */ }
  const boards: SavedBoard[] = [];
  for (const [fragment, admin] of Object.entries(stored)) {
    const found = parseFragment(fragment);
    if (!found) continue;
    const twin = boards.find((b) => same(b.secret, found.secret));
    if (twin) twin.admin ||= admin;
    else boards.push({ name: unusedName(found.name ?? "board", boards), secret: found.secret, admin });
  }
  return boards;
}
const store = (boards: SavedBoard[]): void => localStorage.setItem(BOARDS, JSON.stringify(Object.fromEntries(boards.map((b) => [formatFragment(b), b.admin]))));

export const findBoard = (name: string): SavedBoard | undefined => savedBoards().find((b) => b.name === name);

/** Saves a board, unless it's here already: then it keeps the name you gave it. */
export function saveBoard(link: { secret: Bytes; name?: string }, admin = ""): { board: SavedBoard; isNew: boolean } {
  const boards = savedBoards();
  const old = boards.find((b) => same(b.secret, link.secret));
  const board = old ?? { name: unusedName(link.name ?? "board", boards), secret: link.secret, admin };
  store(old ? boards : [...boards, board]);
  return { board, isNew: !old };
}

/** Renames a board in this browser, and in links copied from now on. Returns the name it got. */
export function renameBoard(from: string, wanted: string): string {
  const slug = wanted.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").slice(0, LONGEST_NAME).replace(/^-|-$/g, "");
  if (!ALIAS.test(slug)) return from;
  const boards = savedBoards();
  const name = unusedName(slug, boards.filter((b) => b.name !== from));
  store(boards.map((b) => (b.name === from ? { ...b, name } : b)));
  return name;
}

export const forgetBoard = (name: string): void => store(savedBoards().filter((b) => b.name !== name));

export const myName = (): string => localStorage.getItem(NAME) ?? setMyName("");
/** Saves the name, or picks one if it's blank. Returns what was saved. */
export function setMyName(wanted: string): string {
  const name = wanted.trim() || randomHero();
  localStorage.setItem(NAME, name);
  return name;
}
