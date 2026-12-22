// The page at /. With a board's name after the #, it's that board. Otherwise it's the home page.
import { BoardError } from "../core/client";
import { parseFragment } from "../core/link";
import { openBoard } from "./board";
import { openHome, showProblem } from "./home";
import { findBoard, forgetBoard, saveBoard } from "./saved";

function home(problem: string): void {
  history.replaceState(null, "", "/");
  openHome();
  showProblem(problem);
}

async function run(): Promise<void> {
  const fragment = location.hash.slice(1);
  if (!fragment) return openHome();

  // A shared link has the key in it. Save it and take it out of the address bar before anything else, so
  // it can't be read off a shared screen.
  const link = parseFragment(fragment);
  const saved = link && saveBoard(link);
  if (saved) history.replaceState(null, "", `/#${saved.board.name}`);

  const board = saved?.board ?? findBoard(fragment);
  if (!board) {
    return home(fragment.includes("am1_")
      ? "That link is incomplete. Copy the whole thing, including everything after the #."
      : "That board isn't saved in this browser. Open it with its share link.");
  }
  try {
    await openBoard(board);
  } catch (e) {
    if (saved?.isNew && e instanceof BoardError && e.status === 404) forgetBoard(board.name);
    home(`Couldn't open this board: ${(e as Error).message}.`);
  }
}

addEventListener("hashchange", () => location.reload());
void run();
