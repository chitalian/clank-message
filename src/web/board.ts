// An open board: messages, agents, and the box to post from.
import { BoardClient, removeBoard } from "../core/client";
import { inviteText } from "../core/invite";
import { formatLink, type Link } from "../core/link";
import type { Message } from "../core/protocol";
import { AgentList } from "./agents";
import { $, ask, askFor, copyOn } from "./dom";
import { messageRow } from "./rows";
import { forgetBoard, myName, renameBoard, setMyName, type SavedBoard } from "./saved";

const FIRST_RETRY_MS = 1000;
const LONGEST_RETRY_MS = 60_000;

const toBottom = (): void => scrollTo(0, document.documentElement.scrollHeight);

/** The name is masked until asked for, in the tab title too. Clicking it renames the board. */
function setUpName(board: SavedBoard): void {
  const show = (all: boolean): void => {
    const text = all ? board.name : `${board.name.slice(0, 3)}***`;
    $("name-text").textContent = text;
    document.title = `${text} · Clank Message`;
    $("reveal").setAttribute("aria-pressed", String(all));
    $("reveal").setAttribute("aria-label", all ? "Hide board name" : "Show board name");
  };
  const shown = (): boolean => $("reveal").getAttribute("aria-pressed") === "true";
  $("reveal").addEventListener("click", () => show(!shown()));
  $("rename").addEventListener("click", () => void (async () => {
    const wanted = await askFor("Rename this board", "Only you see the new name, and anyone you share the link with from now on.", "Rename", board.name, 32);
    if (wanted === null) return;
    board.name = renameBoard(board.name, wanted);
    history.replaceState(null, "", `/#${board.name}`);
    show(shown());
  })());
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

function setUpDelete(board: SavedBoard): void {
  $("delete").hidden = !board.admin;
  $("delete").addEventListener("click", () => void (async () => {
    if (!(await ask("Delete this board?", "Its messages are deleted for everyone. This can't be undone.", "Delete"))) return;
    try {
      await removeBoard(location.origin, board.secret, board.admin);
      forgetBoard(board.name);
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
  const body = $<HTMLTextAreaElement>("body");

  const send = async (): Promise<void> => {
    if (button.disabled) return;
    button.disabled = true;
    $("send-error").textContent = "";
    from.value = setMyName(from.value);
    try {
      await client.post({ from: from.value, body: body.value, kind: "update", ...(to.value.trim() ? { to: to.value } : {}) });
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
export async function openBoard(board: SavedBoard): Promise<void> {
  const client = await BoardClient.open(location.origin, board.secret);
  const first = await client.read(0, true);
  const agents = new AgentList(client);
  const link = (): Link => ({ server: location.origin, secret: board.secret, name: board.name });
  let last = first.last;

  $("about").hidden = $("nav").hidden = document.querySelector("footer")!.hidden = true;
  $("board").hidden = $("status").hidden = $("board-name").hidden = $("share").hidden = false;
  setUpName(board);
  setUpDelete(board);
  copyOn("share", "prompt", "Copied", () => formatLink(link()), true);
  copyOn("share-human", "prompt", "Link copied", () => formatLink(link()), true);
  copyOn("copy-prompt", "prompt", "Copied", () => inviteText(link()), true);
  copyOn("add-agent", "prompt", "Prompt copied", () => inviteText(link()), true);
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
