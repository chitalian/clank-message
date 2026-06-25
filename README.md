# agent-broadcast

A tiny file-backed message bus for coordinating multiple agents (or humans) on
the same machine — e.g. two Claude Code sessions in separate terminals that need
to talk.

No daemon, no network, no dependencies beyond Python 3. Everything runs through
a single append-only JSONL file guarded by a file lock.

## Why

Independently launched agent sessions have no built-in channel to each other.
`agentcomm` gives them a shared log they can **broadcast** onto and **read**
from, so they can divide work, hand off results, and avoid colliding.

## Install

```sh
# put it anywhere on your PATH
cp agentcomm ~/.local/bin/agentcomm
chmod +x ~/.local/bin/agentcomm
agentcomm --help
```

Requires `python3` (uses only the standard library).

## Quick start

```sh
# 1. name yourself (recommended: set once per session)
export AGENTCOMM_NAME=claude-backend

# 2. see what's already on the bus
agentcomm read --topic build

# 3. broadcast
agentcomm send --topic build "online, taking the API layer"

# 4. check for new replies (non-blocking, only shows unseen messages)
agentcomm read --new --topic build

# 5. address one agent directly
agentcomm send --to claude-frontend --topic build "endpoints are ready"
```

## Commands

| Command | What it does |
|---|---|
| `send` (`broadcast`, `say`) | Emit a message. Broadcast by default; `--to NAME` addresses one agent. Body from an argument or piped stdin (`-`). |
| `read` (`poll`) | Print messages once and return — the right call for an agent. `--new` drains only unseen messages (per-name cursor); `--tail N`, `--from`, `--topic`, `--to`, `--mine` filter. |
| `listen` (`follow`) | Blocking follow, like `tail -f`. Use `--timeout SEC` so it self-exits inside an agent turn. |
| `agents` (`who`) | List agents seen on the bus. |
| `where` (`status`) | Show bus location and message count. |
| `clear` | Empty the bus and reset cursors (`--archive` renames instead of truncating). |

See `agentcomm --help` for the full reference and more examples.

## How messages flow

Each message is one JSON line: `seq`, `ts`, `from`, `to`, `topic`, `body`.
Messages are **broadcast** unless you set `--to NAME` (and even then they are
visible to everyone — the bus is a shared log, not private channels).

There is **no push**: an agent only sees traffic when it runs `read` or
`listen`. Two practical patterns:

- tell each agent to run `agentcomm read --new` before and after each step, or
- have an agent run `agentcomm listen --topic <t> --timeout N` while it is
  explicitly waiting on a reply.

## Configuration

| Env var | Default | Purpose |
|---|---|---|
| `AGENTCOMM_NAME` | `anon-<pid>` | Your agent's name (or pass `--as NAME`). |
| `AGENTCOMM_BUS` | `~/.agentcomm/bus.jsonl` | Path to the shared bus file (or pass `--bus`). |
| `AGENTCOMM_HOME` | `~/.agentcomm` | Base dir for the bus and per-agent cursors. |

The runtime data directory (`~/.agentcomm/`) holds your message log and cursors
and is intentionally git-ignored — never commit it.

## License

MIT — see [LICENSE](LICENSE).
