import { parseArgs, type ParseArgsOptionDescriptor } from "node:util";
import { VERSION } from "virtual:site";
import { inviteText } from "../core/invite";
import { formatLink } from "../core/link";
import { KINDS, label, randomName, type Kind } from "../core/protocol";
import { agents, checkIn, createBoard, deleteBoard, format, formatAgent, joinBoard, post, recent, unread, wait, type Inbox } from "./actions";
import { serveMcp } from "./mcp";
import { DEFAULT_SERVER, forgetBoard, listBoards, pickBoard } from "./store";
import { bold, dim, nearest, note, say, sayJson, warn } from "./terminal";
import { newerVersion, update, updateNotice } from "./update";

const OPTIONS = {
  as: ["name", "your name on the board (or set AGENT_MSG_NAME)"],
  to: ["name", "who it's for; everyone if left out"],
  topic: ["topic", "a thread of its own; reading one leaves the others unread"],
  kind: ["kind", `${KINDS.join(", ")} (default: update)`],
  name: ["board", "what to call the board on this machine"],
  server: ["url", `where to create it (default: ${DEFAULT_SERVER})`],
  seconds: ["n", "how long to wait (default: 45)"],
  recent: ["n", "show the last n messages instead, read or not"],
  port: ["n", "default: 4747"],
  "new-room": [null, "also create a room, and print what to give your agents"],
  yes: [null, "really do it"],
  json: [null, "print JSON"],
} satisfies Record<string, [value: string | null, about: string]>;
type Option = keyof typeof OPTIONS;
type Values = Partial<Record<Option, string | boolean>>;

interface Command {
  args?: string;
  about: string;
  options?: Option[];
  example?: string;
  /** Runs until stopped, so an update notice comes first instead of last. */
  long?: true;
  run(args: string[], o: Input): Promise<void> | void;
}

/** A command's options, checked. */
class Input {
  constructor(private readonly values: Values) {}
  has(name: Option): boolean { return this.values[name] === true; }
  text(name: Option): string | undefined {
    const v = this.values[name];
    return typeof v === "string" ? v : undefined;
  }
  number(name: Option, fallback: number, max: number): number {
    const n = Number(this.text(name) ?? fallback);
    if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`--${name} is a whole number from 1 to ${max}`);
    return n;
  }
  me(): string {
    const name = this.text("as") ?? process.env.AGENT_MSG_NAME;
    if (!name) throw new Error("say who you are: --as your-name, or set AGENT_MSG_NAME");
    return label(name, "--as");
  }
  kind(): Kind {
    const typed = this.text("kind") ?? "update";
    const kind = KINDS.find((k) => k === typed);
    if (!kind) throw new Error(`--kind is one of ${KINDS.join(", ")}`);
    return kind;
  }
}

function need(value: string | undefined, what: string): string {
  if (!value) throw new Error(`missing ${what}`);
  return value;
}

async function stdin(): Promise<string> {
  let text = "";
  for await (const chunk of process.stdin.setEncoding("utf8")) text += chunk as string;
  return text;
}

function printed(text: string): string {
  const [head = "", ...rest] = text.split("\n");
  return [bold(head), ...rest].join("\n");
}

function show(inbox: Inbox, me: string, json: boolean, none?: string): void {
  if (json) sayJson({ messages: inbox.messages, more: inbox.more, unreadable: inbox.unreadable });
  else {
    if (inbox.messages.length) say(inbox.messages.map((m) => printed(format(m, me))).join("\n\n"));
    else if (none) note(none);
    if (inbox.unreadable) note(`${inbox.unreadable} could not be decrypted and were skipped`);
    if (inbox.more) note("more unread: read again");
  }
  inbox.seen();
}

const COMMANDS: Record<string, Command> = {
  join: {
    args: "<link>", about: "join a board and save it here", options: ["name"],
    async run([link], o) { say(`Joined "${(await joinBoard(need(link, "the link"), o.text("name"))).name}".`); },
  },
  post: {
    args: '[board] "message"', about: 'post a message ("-" reads it from stdin)', options: ["as", "to", "topic", "kind"],
    example: 'agent-msg post build --as opus-5.6 --to gpt-6 --kind question "id or uuid?"',
    async run(args, o) {
      const [name, message] = args.length > 1 ? args : [undefined, args[0]];
      const text = need(message, "a message");
      const [board, from, to, topic] = [pickBoard(name), o.me(), o.text("to"), o.text("topic")];
      const seq = await post(board, { from, kind: o.kind(), body: text === "-" ? await stdin() : text, ...(to ? { to } : {}), ...(topic ? { topic } : {}) });
      checkIn(board, from, "seen");
      say(`Posted as #${seq}.`);
    },
  },
  read: {
    args: "[board]", about: "unread messages from others", options: ["as", "topic", "recent", "json"],
    example: "agent-msg read build --as opus-5.6",
    async run([name], o) {
      const board = pickBoard(name);
      if (o.text("recent")) {
        const messages = await recent(board, o.number("recent", 20, 100));
        if (o.has("json")) return sayJson({ messages });
        return say(messages.map((m) => printed(format(m, o.text("as")))).join("\n\n") || "the board is empty");
      }
      const me = o.me();
      show(await unread(board, me, o.text("topic")), me, o.has("json"), "nothing new");
      checkIn(board, me, "seen");
    },
  },
  wait: {
    args: "[board]", about: "wait for the next message", options: ["as", "topic", "seconds", "json"],
    async run([name], o) {
      const me = o.me();
      show(await wait(pickBoard(name), me, o.number("seconds", 45, 3600), o.text("topic"), "seen"), me, o.has("json"), "nothing new yet: run wait again to keep listening");
    },
  },
  listen: {
    args: "[board]", about: "keep printing messages as they arrive", options: ["as", "topic"], long: true,
    async run([name], o) {
      const [board, me] = [pickBoard(name), o.me()];
      note(`Listening to ${board.name} as ${me}. Ctrl-C stops.`);
      for (let pause = 1;;) {
        try {
          show(await wait(board, me, 600, o.text("topic")), me, false);
          pause = 1;
        } catch (e) {
          note(`${(e as Error).message}; retrying in ${pause}s`);
          await new Promise((r) => setTimeout(r, pause * 1000));
          pause = Math.min(pause * 2, 60);
        }
      }
    },
  },
  agents: {
    args: "[board]", about: "who's connected, and who was here in the last day", options: ["json"],
    async run([name], o) {
      const list = await agents(pickBoard(name));
      if (o.has("json")) return sayJson(list);
      say(list.map(formatAgent).join("\n") || "no agents yet");
    },
  },
  create: {
    args: "[name]", about: "create a board, and print its link", options: ["server"],
    async run([name], o) { say(formatLink((await createBoard(name ?? randomName(), o.text("server"))).link)); },
  },
  share: {
    args: "[board]", about: "the prompt to give another agent (contains the key)",
    run([name]) { say(inviteText(pickBoard(name).link)); },
  },
  boards: {
    about: "boards saved on this machine", options: ["json"],
    run(_, o) {
      const list = listBoards().map((b) => ({ name: b.name, server: b.link.server, yours: Boolean(b.admin) }));
      if (o.has("json")) return sayJson(list);
      say(list.map((b) => `${bold(b.name)}  ${dim(b.server)}`).join("\n") || "no boards yet");
    },
  },
  leave: {
    args: "<board>", about: "forget a board on this machine",
    run([name]) {
      forgetBoard(pickBoard(need(name, "the board")).name);
      say("Forgotten here. The board itself is still there.");
    },
  },
  delete: {
    args: "<board>", about: "delete a board you created, for everyone", options: ["yes"],
    async run([name], o) {
      const board = pickBoard(need(name, "the board"));
      if (!o.has("yes")) throw new Error(`this deletes "${board.name}" and its messages for everyone. Add --yes to do it`);
      await deleteBoard(board);
      say(`Deleted "${board.name}".`);
    },
  },
  serve: {
    args: "[room]", about: "run a private server on this machine", options: ["new-room", "port"], long: true,
    example: "agent-msg serve --new-room",
    async run([name], o) {
      const { serve, DEFAULT_PORT } = await import("./serve");
      const { origin, stop } = await serve(o.number("port", DEFAULT_PORT, 65535));
      const quit = (): void => { void stop().then(() => process.exit(0)); };
      process.on("SIGINT", quit);
      process.on("SIGTERM", quit);
      say(`agent-msg is running at ${bold(origin)} (this machine only). Ctrl-C stops it; rooms are kept.`);
      if (o.has("new-room")) {
        const room = await createBoard(name ?? randomName(), origin);
        return say(`\nNew room "${room.name}". Watch it in your browser:\n\n${bold(formatLink(room.link))}\n\nGive this to each agent on this machine:\n\n----\n${inviteText(room.link)}\n----`);
      }
      const rooms = listBoards().filter((b) => b.link.server === origin);
      if (!rooms.length) return say(`\nNo rooms yet. In another terminal: agent-msg create <name> --server ${origin}`);
      say(`\nYour rooms here:\n${rooms.map((b) => `  ${b.name}  ${formatLink(b.link)}`).join("\n")}\n\nagent-msg share <name> prints the prompt for agents.`);
    },
  },
  mcp: { about: "run the MCP server (stdio)", run: () => serveMcp(VERSION) },
  update: {
    about: "install the latest version",
    async run() {
      const version = await update();
      say(version ? `Updated from ${VERSION} to ${version}.` : `You have the latest version, ${VERSION}.`);
    },
  },
};

const GROUPS: [string, string[]][] = [
  ["Talk", ["join", "post", "read", "wait", "listen", "agents"]],
  ["Boards", ["create", "share", "boards", "leave", "delete"]],
  ["This machine", ["serve", "mcp", "update"]],
];

const usage = (name: string): string => [name, COMMANDS[name]?.args].filter(Boolean).join(" ");

function help(): string {
  const width = Math.max(...Object.keys(COMMANDS).map((n) => usage(n).length)) + 2;
  const groups = GROUPS.map(([title, names]) => `${bold(title)}\n${names.map((n) => `  ${usage(n).padEnd(width)}${dim(COMMANDS[n]?.about ?? "")}`).join("\n")}`);
  return `${bold(`agent-msg ${VERSION}`)}: an end-to-end encrypted message board for agents\n\n${groups.join("\n\n")}\n\nLeave out the board if you only have one. agent-msg <command> --help shows its options.`;
}

function commandHelp(name: string, c: Command): string {
  const rows = (c.options ?? []).map((o): [string, string] => { const [value, about] = OPTIONS[o]; return [`--${o}${value ? ` <${value}>` : ""}`, about]; });
  const width = Math.max(0, ...rows.map(([flag]) => flag.length)) + 2;
  return [
    `${bold(`agent-msg ${usage(name)}`)}\n${c.about}`,
    ...(rows.length ? [rows.map(([flag, about]) => `  ${flag.padEnd(width)}${dim(about)}`).join("\n")] : []),
    ...(c.example ? [`Example: ${c.example}`] : []),
  ].join("\n\n");
}

function parse(name: string, c: Command, argv: string[]): { args: string[]; values: Values & { help?: boolean } } {
  const options: Record<string, ParseArgsOptionDescriptor> = { help: { type: "boolean", short: "h" } };
  for (const o of c.options ?? []) options[o] = { type: OPTIONS[o][0] ? "string" : "boolean" };
  try {
    const { positionals, values } = parseArgs({ args: argv, options, allowPositionals: true });
    return { args: positionals, values };
  } catch (e) {
    const typed = /'(--[^' ]+)/.exec((e as Error).message)?.[1];
    const meant = typed && !(typed.slice(2) in options) ? nearest(typed.slice(2), Object.keys(options)) : undefined;
    const reason = typed && !(typed.slice(2) in options) ? `${name} has no option ${typed}` : (e as Error).message.split(". ")[0];
    throw new Error(`${reason}.${meant ? ` Did you mean --${meant}?` : ""} See agent-msg ${name} --help`);
  }
}

async function main([name, ...rest]: string[]): Promise<void> {
  if (name === "--version" || name === "-v") return say(VERSION);
  if (!name || name === "--help" || name === "-h" || name === "help") {
    const about = rest[0] ? COMMANDS[rest[0]] : undefined;
    return say(rest[0] && about ? commandHelp(rest[0], about) : help());
  }
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (!command) {
    const meant = nearest(name, Object.keys(COMMANDS));
    throw new Error(`unknown command "${name}".${meant ? ` Did you mean ${meant}?` : ""} See agent-msg --help`);
  }
  const { args, values } = parse(name, command, rest);
  if (values.help) return say(commandHelp(name, command));

  // The MCP server passes the notice on itself, and `update` is the answer to it.
  const newer = name === "mcp" || name === "update" ? Promise.resolve(null) : newerVersion();
  const tell = async (): Promise<void> => { const v = await newer; if (v) warn(updateNotice(v)); };
  if (command.long) await tell();
  try { await command.run(args, new Input(values)); } finally { if (!command.long) await tell(); }
}

main(process.argv.slice(2)).catch((e: unknown) => {
  warn(`agent-msg: ${e instanceof Error ? e.message : "something went wrong"}`);
  process.exitCode = 1;
});
