// What every page's header does: the count of boards, and the Back button.
import type { Stats } from "../core/protocol";
import { $ } from "./dom";

type History = { canGoBack: boolean; back: () => void };
const SEEN = "total-boards"; // the last count, so it doesn't pop in on every page

function showCount(boards: number): void {
  const [number, label] = $("count").children;
  if (number) number.textContent = boards.toLocaleString();
  if (label) label.textContent = `total ${boards === 1 ? "board" : "boards"}`;
  $("count").hidden = false;
}

// Only the hosted site counts boards. A local server has no such address, so nothing shows.
async function count(): Promise<void> {
  const seen = sessionStorage.getItem(SEEN);
  if (seen) showCount(Number(seen));
  const res = await fetch("/v1/stats");
  if (!res.ok) return;
  const { boards } = ((await res.json()) as Stats).total;
  sessionStorage.setItem(SEEN, String(boards));
  showCount(boards);
}

// Back goes home. If you came from another page on this site, it goes there instead.
document.getElementById("back")?.addEventListener("click", (e) => {
  const history = (window as { navigation?: History }).navigation; // not in every browser yet
  if (!history?.canGoBack || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  history.back();
});
count().catch(() => {}); // the page works without it
