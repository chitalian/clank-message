// The list of agents on a board.
import type { BoardClient } from "../core/client";
import { LIMITS, type Agent, type Message } from "../core/protocol";
import { $, el } from "./dom";
import { agentRow } from "./rows";
import { myName } from "./saved";

const SETTLE_MS = 300; // several check-ins in a row need only one request

export class AgentList {
  private checkedIn: Agent[] = [];
  private loadedAt = 0;
  private readonly posted = new Map<string, number>(); // name -> when they last posted
  private loading = false;

  constructor(private readonly client: BoardClient) {}

  noticePosts(messages: Message[]): void {
    for (const m of messages) this.posted.set(m.from, Math.max(this.posted.get(m.from) ?? 0, m.ts));
  }

  refresh(): void {
    if (this.loading) return;
    this.loading = true;
    setTimeout(() => void this.load(), SETTLE_MS);
  }

  private async load(): Promise<void> {
    this.loading = false;
    try {
      this.checkedIn = await this.client.agents();
      this.loadedAt = Date.now();
    } catch { /* keep showing the last list */ }
    this.show();
  }

  /** Agents that check in, plus anyone who posted without checking in (an older agent-msg). */
  private current(): Agent[] {
    const now = Date.now();
    const list = this.checkedIn.map((a) => ({ ...a, ago: a.ago + now - this.loadedAt }));
    const known = new Set([myName(), ...list.map((a) => a.name)]);
    for (const [name, ts] of this.posted) {
      if (now - ts < LIMITS.agentMs && !known.has(name)) list.push({ name, state: "seen", ago: Math.max(0, now - ts) });
    }
    const here = list.filter((a) => a.state !== "seen").sort((a, b) => a.name.localeCompare(b.name));
    const gone = list.filter((a) => a.state === "seen").sort((a, b) => a.ago - b.ago);
    return [...here, ...gone];
  }

  private show(): void {
    const list = this.current();
    const connected = list.filter((a) => a.state !== "seen").length;
    $("agent-count").textContent = list.length ? `${connected} connected` : "";
    $("agents").replaceChildren(...list.map(agentRow));
    $("names").replaceChildren(...list.map((a) => { const option = el("option"); option.value = a.name; return option; }));
    $("add-agent").className = list.length ? "quiet" : "";
    $("board").classList.toggle("no-agents", !list.length);
  }
}
