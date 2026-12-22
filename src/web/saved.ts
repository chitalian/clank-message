// What this browser remembers: the boards it has opened, keys included, and the name you post under.
// The address bar only ever shows a board's code, so every saved board has a different one.
import { formatFragment, parseFragment } from "../core/link";
import { randomHero } from "../core/names";
import type { Bytes } from "../core/protocol";

export interface SavedBoard {
  /** What the address and links call it, like "gentle-anvil-41". It never changes. */
  code: string;
  /** What you call it, or "". Only this browser knows it. */
  name: string;
  secret: Bytes;
  /** The token that can delete the board, or "" if someone else made it. */
  admin: string;
}

const BOARDS = "boards"; // { "<code>.<key>": admin token }
const BOARD_NAMES = "board-names"; // { "<code>": your name for it }
const NAME = "name";
const LONGEST_CODE = 32;
export const LONGEST_NAME = 60;

const load = (key: string): Record<string, string> => {
  try { return JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, string>; } catch { return {}; }
};
const same = (a: Bytes, b: Bytes): boolean => a.length === b.length && a.every((byte, i) => byte === b[i]);

function unusedCode(wanted: string, boards: SavedBoard[]): string {
  const taken = new Set(boards.map((b) => b.code));
  let code = wanted;
  for (let n = 2; taken.has(code); n++) code = `${wanted.slice(0, LONGEST_CODE - String(n).length - 1)}-${n}`;
  return code;
}

export function savedBoards(): SavedBoard[] {
  const names = new Map(Object.entries(load(BOARD_NAMES)));
  const boards: SavedBoard[] = [];
  for (const [fragment, admin] of Object.entries(load(BOARDS))) {
    const found = parseFragment(fragment);
    if (!found) continue;
    const twin = boards.find((b) => same(b.secret, found.secret));
    if (twin) {
      twin.admin ||= admin;
      continue;
    }
    const code = unusedCode(found.name ?? "board", boards);
    boards.push({ code, name: names.get(code) ?? "", secret: found.secret, admin });
  }
  return boards;
}
function store(boards: SavedBoard[]): void {
  localStorage.setItem(BOARDS, JSON.stringify(Object.fromEntries(boards.map((b) => [formatFragment({ secret: b.secret, name: b.code }), b.admin]))));
  localStorage.setItem(BOARD_NAMES, JSON.stringify(Object.fromEntries(boards.filter((b) => b.name).map((b) => [b.code, b.name]))));
}

export const findBoard = (code: string): SavedBoard | undefined => savedBoards().find((b) => b.code === code);

/** Saves a board, unless it's here already: then it keeps its code and your name for it. */
export function saveBoard(link: { secret: Bytes; name?: string }, admin = ""): { board: SavedBoard; isNew: boolean } {
  const boards = savedBoards();
  const old = boards.find((b) => same(b.secret, link.secret));
  const board = old ?? { code: unusedCode(link.name ?? "board", boards), name: "", secret: link.secret, admin };
  store(old ? boards : [...boards, board]);
  return { board, isNew: !old };
}

/** Names a board in this browser. A blank name takes it off. Returns what was saved. */
export function nameBoard(code: string, wanted: string): string {
  const name = wanted.replace(/\s+/g, " ").trim().slice(0, LONGEST_NAME);
  store(savedBoards().map((b) => (b.code === code ? { ...b, name } : b)));
  return name;
}

export const forgetBoard = (code: string): void => store(savedBoards().filter((b) => b.code !== code));

export const myName = (): string => localStorage.getItem(NAME) ?? setMyName("");
/** Saves the name, or picks one if it's blank. Returns what was saved. */
export function setMyName(wanted: string): string {
  const name = wanted.trim() || randomHero();
  localStorage.setItem(NAME, name);
  return name;
}
