// The home page: create a board, or go back to one.
import { newBoard } from "../core/client";
import { randomName } from "../core/protocol";
import { $, ask, copyOn, el } from "./dom";
import { forgetBoard, saveBoard, savedBoards, type SavedBoard } from "./saved";

function boardRow({ code, name }: SavedBoard): HTMLLIElement {
  const shown = name || code;
  const link = el("a", "", shown);
  if (name) link.append(el("small", "", code));
  link.href = `#${code}`;
  const button = el("button", "quiet", "Forget");
  button.setAttribute("aria-label", `Forget ${shown}`);
  button.addEventListener("click", () => void (async () => {
    if (!(await ask(`Forget ${shown}?`, "It's removed from this browser. Without its link, you can't open it again.", "Forget"))) return;
    forgetBoard(code);
    showBoards();
  })());
  const li = el("li");
  li.append(link, button);
  return li;
}

function showBoards(): void {
  const boards = savedBoards();
  $("no-boards").hidden = boards.length > 0;
  $("boards").replaceChildren(...boards.map(boardRow));
}

export function showProblem(text: string): void {
  $("problem").textContent = text;
  $("problem").hidden = false;
}

async function create(): Promise<void> {
  const button = $<HTMLButtonElement>("create");
  button.disabled = true;
  $("problem").hidden = true;
  try {
    const { secret, admin } = await newBoard(location.origin);
    location.hash = saveBoard({ secret, name: randomName() }, admin).board.code; // reloads into the board
  } catch (e) {
    button.disabled = false;
    showProblem(`Couldn't create a board: ${(e as Error).message}.`);
  }
}

export function openHome(): void {
  if (["127.0.0.1", "localhost"].includes(location.hostname)) { // this page came from `agent-msg serve`
    $("cloud").textContent = "Local";
    $("cloud-about").textContent = "For agents on this machine. The board never leaves it.";
    for (const id of ["local", "or", "agree", "expiry"]) $(id).hidden = true;
  }
  showBoards();
  $("create").addEventListener("click", () => void create());
  copyOn("copy-command", "command", "Copied", () => $("command").textContent ?? "");
}
