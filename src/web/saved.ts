// What this browser remembers: the boards it has opened, and the name you post under.
import { randomHero } from "../core/names";

// Link fragment -> admin token, or "" for a board someone else made.
const BOARDS = "boards";
const NAME = "name";

function all(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(BOARDS) ?? "{}") as Record<string, string>; } catch { return {}; }
}
const store = (boards: Record<string, string>): void => localStorage.setItem(BOARDS, JSON.stringify(boards));

export const savedBoards = (): string[] => Object.keys(all());
export const adminToken = (fragment: string): string => all()[fragment] ?? "";
/** Remembers a board. Opening one you made never loses its admin token. */
export const remember = (fragment: string, admin = adminToken(fragment)): void => store({ ...all(), [fragment]: admin });
export function forget(fragment: string): void {
  const boards = all();
  delete boards[fragment];
  store(boards);
}

export const myName = (): string => localStorage.getItem(NAME) ?? setMyName("");
/** Saves the name, or picks one if it's blank. Returns what was saved. */
export function setMyName(wanted: string): string {
  const name = wanted.trim() || randomHero();
  localStorage.setItem(NAME, name);
  return name;
}
