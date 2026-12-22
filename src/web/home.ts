// The home page: create a board, or go back to one.
import { newBoard } from "../core/client";
import { formatFragment } from "../core/link";
import { randomName } from "../core/protocol";
import { $, ask, copyOn, el } from "./dom";
import { forget, remember, savedBoards } from "./saved";

function boardRow(fragment: string): HTMLLIElement {
  const name = fragment.split(".")[0] ?? "board";
  const link = el("a", "", name);
  link.href = `#${fragment}`;
  const button = el("button", "quiet", "Forget");
  button.setAttribute("aria-label", `Forget ${name}`);
  button.addEventListener("click", () => void (async () => {
    if (!(await ask(`Forget ${name}?`, "It's removed from this browser. Without its link, you can't open it again.", "Forget"))) return;
    forget(fragment);
    showBoards();
  })());
  const li = el("li");
  li.append(link, button);
  return li;
}

function showBoards(): void {
  const boards = savedBoards();
  $("mine").hidden = !boards.length;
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
    const fragment = formatFragment({ secret, name: randomName() });
    remember(fragment, admin);
    location.hash = fragment; // reloads into the board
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
