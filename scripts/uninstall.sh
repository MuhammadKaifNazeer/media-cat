#!/usr/bin/env bash
# Remove media cat (downloads are never touched).
set -euo pipefail

SHARE="${MEDIACAT_HOME:-$HOME/.local/share/mediacat}"
BIN="$HOME/.local/bin/mediacat"

if [ -t 1 ]; then
  AMBER=$'\033[38;2;255;178;71m'
  GREEN=$'\033[38;2;122;227;160m'
  DIM=$'\033[2m'
  RESET=$'\033[0m'
else
  AMBER=""; GREEN=""; DIM=""; RESET=""
fi

printf '\n  %smedia cat%s uninstall\n\n' "$AMBER" "$RESET"

if [ -d "$SHARE" ]; then
  rm -rf "$SHARE"
  printf '  %s✔%s removed %s\n' "$GREEN" "$RESET" "${SHARE/#$HOME/~}"
fi

if [ -f "$BIN" ]; then
  rm -f "$BIN"
  printf '  %s✔%s removed %s\n' "$GREEN" "$RESET" "${BIN/#$HOME/~}"
fi

for rc in "$HOME/.bashrc" "$HOME/.zshrc" "$HOME/.profile" "$HOME/.config/fish/config.fish"; do
  [ -f "$rc" ] || continue
  if grep -q ">>> media cat >>>" "$rc" 2>/dev/null; then
    tmp="$(mktemp)"
    sed '/^# >>> media cat >>>$/,/^# <<< media cat <<<$/d' "$rc" > "$tmp"
    cat "$tmp" > "$rc"
    rm -f "$tmp"
    printf '  %s✔%s cleaned PATH entry in %s\n' "$GREEN" "$RESET" "${rc/#$HOME/~}"
  fi
done

printf '\n  %s%sYour downloads were left alone.%s\n\n' "$DIM" "" "$RESET"
