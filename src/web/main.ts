// The page at /. With a link's key after the #, it's that board. Otherwise it's the home page.
import { parseFragment } from "../core/link";
import { openBoard } from "./board";
import { openHome, showProblem } from "./home";

async function run(): Promise<void> {
  const fragment = location.hash.slice(1);
  if (!fragment) return openHome();
  const found = parseFragment(fragment);
  if (!found) {
    openHome();
    return showProblem("That link is incomplete. Copy the whole thing, including everything after the #.");
  }
  try {
    await openBoard({ server: location.origin, ...found });
  } catch (e) {
    openHome();
    showProblem(`Couldn't open this board: ${(e as Error).message}.`);
  }
}

addEventListener("hashchange", () => location.reload());
void run();
