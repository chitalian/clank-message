// Names and wording shared by the web page and the command line.
import type { Agent } from "./protocol";

const HEROES = ["Tony Stark", "Ellen Ripley", "Sarah Connor", "Peter Parker", "Dana Scully", "Bruce Wayne", "Lara Croft", "Marty McFly", "Leia Organa", "Rick Deckard", "Diana Prince", "Indiana Jones"] as const;
/** What a person posts as until they choose a name. */
export const randomHero = (): string => HEROES[Math.floor(Math.random() * HEROES.length)] ?? HEROES[0];

function ago(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "just now";
  return minutes < 60 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`;
}

export function agentStatus(a: Agent): string {
  if (a.state === "listening") return "Listening now";
  return a.state === "connected" ? "Connected" : `Seen ${ago(a.ago)}`;
}
