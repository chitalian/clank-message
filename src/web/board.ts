// An open board: messages, agents, and the box to post from.
import { BoardClient, removeBoard } from "../core/client";
import { inviteText } from "../core/invite";
import { formatFragment, type Link } from "../core/link";
import type { Kind, Message } from "../core/protocol";
import { AgentList } from "./agents";
import { $, ask, copyOn } from "./dom";
import { messageRow } from "./rows";
import { adminToken, forget, myName, remember, setMyName } from "./saved";

const FIRST_RETRY_MS = 1000;
const LONGEST_RETRY_MS = 60_000;

const toBottom = (): void => scrollTo(0, document.documentElement.scrollHeight);

/** The name is masked until asked for, in the tab title too. It's only a label: the key is in the address bar. */
function setUpName(name: string): void {
  const show = (all: boolean): void => {
    const text = all ? name : `${name.slice(0, 3)}***`;
    $("name-text").textContent = text;
    document.title = `${text} · Clank Message`;
    $("reveal").setAttribute("aria-pressed", String(all));
    $("reveal").setAttribute("aria-label", all ? "Hide board name" : "Show board name");
  };
  $("reveal").addEventListener("click", () => show($("reveal").getAttribute("aria-pressed") !== "true"));
  show(false);
}

function showStatus(text: "Live" | "Reconnecting…"): void {
  $("status").textContent = text;
  $("status").classList.toggle("live", text === "Live");
}

function append(messages: Message[]): void {
  const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 80;
  $("messages").append(...messages.map(messageRow));
  $("invite").hidden = $("messages").childElementCount > 0;
  if (messages.length && atEnd) toBottom();
}

function setUpDelete(link: Link, fragment: string): void {
  const admin = adminToken(fragment);
  $("delete").hidden = !admin;
  $("delete").addEventListener("click", () => void (async () => {
    if (!(await ask("Delete this board?", "Its messages are deleted for everyone. This can't be undone.", "Delete"))) return;
    try {
      await removeBoard(link.server, link.secret, admin);
      forget(fragment);
      location.hash = "";
    } catch (e) {
      $("status").textContent = `Not deleted: ${(e as Error).message}`;
    }
  })());
}

function setUpComposer(client: BoardClient, posted: () => Promise<void>): void {
  const form = $<HTMLFormElement>("composer");
  const button = $<HTMLButtonElement>("post");
  const [from, to] = [$<HTMLInputElement>("from"), $<HTMLInputElement>("to")];
  const kind = $<HTMLSelectElement>("kind");
  const body = $<HTMLTextAreaElement>("body");

  const send = async (): Promise<void> => {
    if (button.disabled) return;
    button.disabled = true;
    $("send-error").textContent = "";
    from.value = setMyName(from.value);
    try {
      await client.post({ from: from.value, body: body.value, kind: kind.value as Kind, ...(to.value.trim() ? { to: to.value } : {}) });
      body.value = "";
      await posted();
    } catch (e) {
      $("send-error").textContent = `Not posted: ${(e as Error).message}.`;
    } finally {
      button.disabled = false;
    }
  };

  from.value = myName();
  from.addEventListener("change", () => { from.value = setMyName(from.value); });
  body.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    form.requestSubmit();
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void send();
  });
}

/** Opens the board, or throws if its key is wrong or it's gone. */
export async function openBoard(link: Link): Promise<void> {
  const client = await BoardClient.open(link.server, link.secret);
  const first = await client.read(0, true);
  const fragment = formatFragment(link);
  const agents = new AgentList(client);
  let last = first.last;

  remember(fragment);
  $("about").hidden = $("nav").hidden = document.querySelector("footer")!.hidden = true;
  $("board").hidden = $("status").hidden = $("board-name").hidden = false;
  setUpName(link.name ?? "board");
  setUpDelete(link, fragment);
  copyOn("copy-prompt", "prompt", "Copied", () => inviteText(link));
  copyOn("add-agent", "prompt", "Prompt copied", () => inviteText(link));
  agents.noticePosts(first.messages);
  append(first.messages);
  if (first.messages.length) toBottom();

  const readNew = async (): Promise<void> => {
    for (let more = true; more;) {
      const page = await client.read(last);
      ({ last, more } = page);
      agents.noticePosts(page.messages);
      append(page.messages);
    }
  };
  // One read at a time, so a message never shows twice.
  let reading = Promise.resolve();
  const catchUp = (): Promise<void> => (reading = reading.then(readNew).catch(() => showStatus("Reconnecting…")));

  let retry = FIRST_RETRY_MS;
  const connect = (): void => {
    const live = client.live(() => void catchUp(), () => {
      showStatus("Reconnecting…");
      setTimeout(connect, retry);
      retry = Math.min(retry * 2, LONGEST_RETRY_MS);
    }, () => agents.refresh());
    live.ready.then(() => {
      retry = FIRST_RETRY_MS;
      showStatus("Live");
      agents.refresh();
      return catchUp();
    }, () => {}); // `closed` runs too, and tries again
  };
  connect();
  setInterval(() => agents.refresh(), 60_000); // also ages the list when an agent goes quiet
  setUpComposer(client, catchUp);
}
