// /metrics: site-wide totals. One series per chart, so no legend; the table has every number.
import type { Count, Region, Stats } from "../core/protocol";
import { $, el, svg } from "./dom";

const DAYS = 30;
const DAY_MS = 86_400_000;
const WHAT: [Count, string][] = [["boards", "Boards created"], ["messages", "Messages posted"], ["agents", "Agents joined"], ["downloads", "Downloads"]];
const nice = (day: string): string => new Date(`${day}T00:00:00Z`).toLocaleDateString([], { month: "short", day: "numeric", timeZone: "UTC" });

function chart(title: string, days: { day: string; n: number }[], total: number): HTMLElement {
  const figure = el("figure");
  const readout = el("span", "readout");
  const caption = el("figcaption");
  caption.append(el("span", "", title), el("b", "", total.toLocaleString()));
  const max = Math.max(1, ...days.map((d) => d.n));
  const plot = svg("svg", { viewBox: `0 0 ${days.length} 100`, preserveAspectRatio: "none", tabindex: 0, role: "img", "aria-label": `${title} per day, last ${DAYS} days. Highest: ${max.toLocaleString()}. Arrow keys read each day.` });
  const guide = svg("rect", { y: 0, width: 0.08, height: 100, fill: "currentColor", visibility: "hidden" });
  plot.append(guide, ...days.map((d, i) => svg("rect", { x: i + 0.15, y: 100 - (d.n / max) * 100, width: 0.7, height: (d.n / max) * 100, fill: "currentColor" })));
  let at = days.length - 1;
  const show = (i: number): void => {
    at = Math.max(0, Math.min(days.length - 1, i));
    const d = days[at];
    if (d) readout.textContent = `${nice(d.day)}: ${d.n.toLocaleString()}`;
    guide.setAttribute("x", String(at + 0.46));
    guide.setAttribute("visibility", "visible");
  };
  const rest = (): void => { at = days.length - 1; readout.textContent = `Busiest day: ${Math.max(0, ...days.map((d) => d.n)).toLocaleString()}`; guide.setAttribute("visibility", "hidden"); };
  plot.addEventListener("pointermove", (e) => { const r = plot.getBoundingClientRect(); show(Math.floor(((e.clientX - r.left) / r.width) * days.length)); });
  plot.addEventListener("pointerleave", rest);
  plot.addEventListener("focus", () => show(at));
  plot.addEventListener("blur", rest);
  plot.addEventListener("keydown", (e) => { const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0; if (step) { e.preventDefault(); show(at + step); } });
  const axis = el("div", "axis");
  axis.append(el("span", "", nice(days[0]?.day ?? "")), el("span", "", "Today"));
  rest();
  figure.append(caption, readout, plot, axis);
  return figure;
}

function numbers(name: string, ...values: number[]): HTMLTableRowElement {
  const tr = el("tr");
  tr.append(el("td", "", name), ...values.map((n) => el("td", "", n.toLocaleString())));
  return tr;
}
const countries = new Intl.DisplayNames(undefined, { type: "region" });
function regionRow(r: Region): HTMLTableRowElement {
  const name = r.country === "Other" ? "Everywhere else" : /^[A-Z]{2}$/.test(r.country) && r.country !== "XX" ? (countries.of(r.country) ?? r.country) : "Unknown";
  return numbers(name, r.boards, r.downloads, r.refused);
}
async function run(): Promise<void> {
  const res = await fetch("/v1/stats");
  if (!res.ok) throw new Error(`the server answered ${res.status}`);
  const stats = (await res.json()) as Stats;
  const known = new Map(stats.days.map((d) => [d.day, d]));
  // Days with nothing on them aren't stored, so fill them in.
  const days = Array.from({ length: DAYS }, (_, i) => new Date(Date.now() - (DAYS - 1 - i) * DAY_MS).toISOString().slice(0, 10));
  $("charts").replaceChildren(...WHAT.map(([what, title]) => chart(title, days.map((day) => ({ day, n: known.get(day)?.[what] ?? 0 })), stats.total[what])));
  $("rows").replaceChildren(...stats.days.toReversed().map((d) => numbers(nice(d.day), ...WHAT.map(([what]) => d[what]))));
  $("regions").replaceChildren(...stats.regions.map(regionRow));
  $("made").replaceChildren(numbers("In a browser", stats.boards.browser), numbers("From the command line", stats.boards.cli), numbers("Got at least one message", stats.boards.used));
  $("versions").replaceChildren(...stats.versions.map((v) => numbers(v.version, v.downloads)));
  $("details").hidden = false;
}
run().catch(() => { $("charts").textContent = "Couldn't load the numbers. Reload to try again."; });
