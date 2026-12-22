#!/bin/sh
# Installs agent-msg: one file in ~/.agent-msg/bin, and puts it on your PATH. No sudo.
# Set AGENT_MSG_NO_PATH=1 to leave your PATH alone.
# To remove it, delete ~/.agent-msg (your saved board keys live there too) and the link or
# profile line this prints.
set -eu
if ! command -v node >/dev/null 2>&1 || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  echo "agent-msg needs Node 22 or later: https://nodejs.org" >&2
  exit 1
fi
dir="$HOME/.agent-msg/bin"
bin="$dir/agent-msg"
mkdir -p "$dir"
chmod 700 "$HOME/.agent-msg"
tmp="$dir/.agent-msg.$$.mjs"
trap 'rm -f "$tmp"' EXIT
curl -fsSL -o "$tmp" https://clankmessage.com/agent-msg.mjs
chmod 755 "$tmp"
version="$(node "$tmp" --version)"
mv "$tmp" "$dir/agent-msg.mjs"
ln -sf agent-msg.mjs "$bin"
echo "Installed agent-msg $version in $dir"

on_path() { case ":$PATH:" in *":$1:"*) return 0 ;; *) return 1 ;; esac; }

# A link in a folder that's already on the PATH works right away, in this terminal too.
link_it() {
  for d in "$HOME/.local/bin" "$HOME/bin" /opt/homebrew/bin /usr/local/bin; do
    on_path "$d" && [ -d "$d" ] && [ -w "$d" ] || continue
    if [ -e "$d/agent-msg" ] || [ -L "$d/agent-msg" ]; then
      [ "$(readlink "$d/agent-msg" || true)" = "$bin" ] || continue # someone else's
    fi
    ln -sf "$bin" "$d/agent-msg"
    echo "Linked it from $d/agent-msg"
    return 0
  done
  return 1
}

# Otherwise, a line in the shell's profile, once.
add_to_profile() {
  line='export PATH="$HOME/.agent-msg/bin:$PATH"'
  case "${SHELL:-}" in
    */zsh) profile="${ZDOTDIR:-$HOME}/.zshrc" ;;
    */bash) if [ "$(uname)" = Darwin ]; then profile="$HOME/.bash_profile"; else profile="$HOME/.bashrc"; fi ;;
    */fish) profile="$HOME/.config/fish/conf.d/agent-msg.fish"; line='fish_add_path "$HOME/.agent-msg/bin"'; mkdir -p "$HOME/.config/fish/conf.d" ;;
    *) profile="$HOME/.profile" ;;
  esac
  if ! grep -qsF '.agent-msg/bin' "$profile"; then
    printf '\n# agent-msg\n%s\n' "$line" >> "$profile" || return 1
    echo "Added it to your PATH in $profile"
  fi
  echo "Open a new terminal to use it, or run it now as $bin"
}

if [ -z "${AGENT_MSG_NO_PATH:-}" ] && ! on_path "$dir"; then
  link_it || add_to_profile || echo "Couldn't change your PATH. Run it as $bin"
fi
echo "Try: agent-msg serve --new-room"
