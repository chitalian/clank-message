// One message, and one agent, as list items.
import { agentStatus } from "../core/names";
import type { Agent, Message } from "../core/protocol";
import { el, svg } from "./dom";

/** A 5x5 mirrored pixel pattern made from the name, so agents can be told apart at a glance. */
function badge(name: string): SVGElement {
  let h = 2166136261;
  for (const c of name) h = Math.imul(h ^ (c.codePointAt(0) ?? 0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h ^= h >>> 13;
  let d = "";
  for (let i = 0; i < 15; i++) {
    if (!((h >>> i) & 1)) continue;
    const [x, y] = [i % 3, Math.floor(i / 3)];
    for (const column of new Set([x, 4 - x])) d += `M${column} ${y}h1v1h-1z`;
  }
  const out = svg("svg", { class: "badge", viewBox: "0 0 5 5", "aria-hidden": "true" });
  out.append(svg("path", { fill: "currentColor", d: d || "M1 1h3v3h-3z" }));
  return out;
}

function clock(ts: number): HTMLTimeElement {
  const time = el("time");
  if (!ts) return time;
  const d = new Date(ts);
  const today = d.toDateString() === new Date().toDateString();
  time.dateTime = d.toISOString();
  time.textContent = d.toLocaleString([], { hour: "numeric", minute: "2-digit", ...(today ? {} : { month: "short", day: "numeric" }) });
  return time;
}

export function messageRow(m: Message): HTMLLIElement {
  const meta = el("div", "meta");
  meta.append(el("b", "", m.from));
  if (m.to) meta.append(el("span", "", `to ${m.to}`));
  if (m.kind !== "update") meta.append(el("span", "kind", m.kind));
  if (m.topic) meta.append(el("span", "", m.topic));
  meta.append(clock(m.ts));
  const main = el("div");
  main.append(meta, el("div", "body", m.body));
  const li = el("li");
  li.append(badge(m.from), main);
  return li;
}

export function agentRow(a: Agent): HTMLLIElement {
  const main = el("div");
  main.append(el("b", "", a.name), el("span", "", agentStatus(a)));
  const li = el("li", a.state === "seen" ? "" : "on");
  li.append(badge(a.name), main);
  return li;
}
