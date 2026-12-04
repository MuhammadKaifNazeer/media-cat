#!/usr/bin/env bash
#
# media cat installer
#
#   curl -fsSL https://muhammadkaifnazeer.github.io/media-cat/install.sh | bash
#   ./install.sh                     # from a clone
#
# Installs:
#   ~/.local/share/mediacat/         app + private Python venv + yt-dlp
#   ~/.local/bin/mediacat            the command
#
# Options:
#   --no-ffmpeg    don't try to fetch ffmpeg
#   --version      print the installer version
#   --help         show this help
#
set -Eeuo pipefail

VERSION="1.1.0"
APP="media cat"
SHARE="${MEDIACAT_HOME:-$HOME/.local/share/mediacat}"
BIN_DIR="$HOME/.local/bin"
RAW_BASE="${MEDIACAT_RAW_BASE:-https://raw.githubusercontent.com/MuhammadKaifNazeer/media-cat/main}"
WANT_FFMPEG=1

for arg in "$@"; do
  case "$arg" in
    --no-ffmpeg) WANT_FFMPEG=0 ;;
    --version) echo "media cat installer $VERSION"; exit 0 ;;
    -h|--help)
      cat <<'USAGE'
media cat installer

  curl -fsSL https://muhammadkaifnazeer.github.io/media-cat/install.sh | bash
  ./install.sh

Options:
  --no-ffmpeg   don't try to fetch ffmpeg
  --version     print the installer version
  --help        show this help
USAGE
      exit 0
      ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

# ---------------------------------------------------------------- pretty ----
if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
  AMBER=$'\033[38;2;255;178;71m'
  GREEN=$'\033[38;2;122;227;160m'
  RED=$'\033[38;2;255;110;110m'
  DIM=$'\033[2m'
  BOLD=$'\033[1m'
  RESET=$'\033[0m'
else
  AMBER=""; GREEN=""; RED=""; DIM=""; BOLD=""; RESET=""
fi

say()  { printf '  %s\n' "$*"; }
ok()   { printf '  %s%s%s %s\n' "$GREEN" "✔" "$RESET" "$*"; }
warn() { printf '  %s%s%s %s\n' "$AMBER" "!" "$RESET" "$*"; }
fail() { printf '  %s%s%s %s\n' "$RED" "✖" "$RESET" "$*" >&2; exit 1; }
step() { printf '  %s%s%s %s\n' "$DIM" "·" "$RESET" "$*"; }

printf '\n  %s%s%s %s\n\n' "$AMBER" "$BOLD" "$APP" "$RESET"

# ------------------------------------------------------------- locations ----
SCRIPT_DIR=""
SCRIPT_SOURCE="${BASH_SOURCE[0]:-}"
if [ -n "$SCRIPT_SOURCE" ] && [ -f "$SCRIPT_SOURCE" ]; then
  SCRIPT_DIR="$(cd "$(dirname "$SCRIPT_SOURCE")" >/dev/null 2>&1 && pwd)"
fi

mkdir -p "$SHARE" "$BIN_DIR"

# ---------------------------------------------------------------- python ----
PYTHON="${PYTHON:-python3}"
command -v "$PYTHON" >/dev/null 2>&1 || fail "python3 not found. Install Python 3.9+ and try again."

PY_VERSION="$("$PYTHON" -c 'import sys; print(".".join(map(str, sys.version_info[:3])))')"
"$PYTHON" -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 9) else 1)' \
  || fail "Python 3.9+ is required (found $PY_VERSION)."

ok "python $PY_VERSION"

# ------------------------------------------------------------------ venv ----
if [ ! -x "$SHARE/venv/bin/python" ]; then
  step "creating a private environment…"
  if ! "$PYTHON" -m venv "$SHARE/venv" 2>/dev/null; then
    rm -rf "$SHARE/venv"
    fail "could not create a virtualenv. On Debian/Ubuntu run: sudo apt install python3-venv"
  fi
fi

"$SHARE/venv/bin/python" -m pip install --quiet --disable-pip-version-check --upgrade pip >/dev/null 2>&1 || true

step "installing yt-dlp…"
if ! "$SHARE/venv/bin/python" -m pip install --quiet --disable-pip-version-check --upgrade yt-dlp; then
  fail "could not install yt-dlp. Check your connection and try again."
fi
YTDLP_VERSION="$("$SHARE/venv/bin/yt-dlp" --version 2>/dev/null || echo unknown)"
ok "yt-dlp $YTDLP_VERSION"

# ------------------------------------------------------------------- app ----
LOCAL_SRC=""
if [ -n "${MEDIACAT_SOURCE:-}" ]; then
  LOCAL_SRC="$MEDIACAT_SOURCE"
elif [ -n "$SCRIPT_DIR" ] && [ -f "$SCRIPT_DIR/src/mediacat.py" ]; then
  LOCAL_SRC="$SCRIPT_DIR/src/mediacat.py"
elif [ -n "$SCRIPT_DIR" ] && [ -f "$SCRIPT_DIR/../src/mediacat.py" ]; then
  LOCAL_SRC="$SCRIPT_DIR/../src/mediacat.py"
fi

if [ -n "$LOCAL_SRC" ] && [ "${LOCAL_SRC#http}" = "$LOCAL_SRC" ]; then
  step "installing media cat from $LOCAL_SRC"
  cp "$LOCAL_SRC" "$SHARE/mediacat.py"
elif [ -n "$LOCAL_SRC" ]; then
  step "downloading media cat…"
  curl -fsSL --retry 3 "$LOCAL_SRC" -o "$SHARE/mediacat.py" \
    || fail "could not download mediacat.py from $LOCAL_SRC"
else
  step "downloading media cat…"
  curl -fsSL --retry 3 "$RAW_BASE/src/mediacat.py" -o "$SHARE/mediacat.py" \
    || fail "could not download mediacat.py. Set MEDIACAT_RAW_BASE to your repo and retry."
fi

[ -s "$SHARE/mediacat.py" ] || fail "the downloaded app is empty."
grep -q "media cat" "$SHARE/mediacat.py" || fail "the downloaded app doesn't look right."
chmod 0644 "$SHARE/mediacat.py"

cat > "$BIN_DIR/mediacat" <<WRAPPER
#!/bin/sh
exec "$SHARE/venv/bin/python" "$SHARE/mediacat.py" "\$@"
WRAPPER
chmod 0755 "$BIN_DIR/mediacat"
ok "installed $BIN_DIR/mediacat"

# ------------------------------------------------------------------ PATH ----
add_path() {
  local rc="$1" line="$2"
  [ -f "$rc" ] || touch "$rc"
  if ! grep -q ">>> media cat >>>" "$rc" 2>/dev/null; then
    {
      printf '\n# >>> media cat >>>\n'
      printf '%s\n' "$line"
      printf '# <<< media cat <<<\n'
    } >> "$rc"
    step "added ~/.local/bin to PATH in ${rc/#$HOME/~}"
  fi
}

case ":$PATH:" in
  *":$BIN_DIR:"*) PATH_READY=1 ;;
  *) PATH_READY=0 ;;
esac

if [ "$PATH_READY" -eq 0 ]; then
  case "${SHELL:-}" in
    */fish)
      add_path "$HOME/.config/fish/config.fish" "fish_add_path \"$BIN_DIR\""
      ;;
    */zsh)
      add_path "$HOME/.zshrc" "export PATH=\"$BIN_DIR:\$PATH\""
      ;;
    *)
      if [ -f "$HOME/.bashrc" ] || [ "${SHELL:-}" = "/bin/bash" ]; then
        add_path "$HOME/.bashrc" "export PATH=\"$BIN_DIR:\$PATH\""
      else
        add_path "$HOME/.profile" "export PATH=\"$BIN_DIR:\$PATH\""
      fi
      ;;
  esac
fi

# ---------------------------------------------------------------- ffmpeg ----
have_ffmpeg() {
  command -v ffmpeg >/dev/null 2>&1 || [ -x "$SHARE/bin/ffmpeg" ]
}

if have_ffmpeg; then
  FFMPEG_BIN=""
  if [ -x "$SHARE/bin/ffmpeg" ]; then
    FFMPEG_BIN="$SHARE/bin/ffmpeg"
  else
    FFMPEG_BIN="$(command -v ffmpeg)"
  fi
  ok "ffmpeg $("$FFMPEG_BIN" -version 2>/dev/null | head -1 | sed 's/.* version //;s/ .*//' || echo present)"
elif [ "$WANT_FFMPEG" -eq 0 ]; then
  warn "ffmpeg is missing — install it before downloading"
elif [ "$(uname -s)" = "Linux" ] && [ "$(uname -m)" = "x86_64" ]; then
  step "downloading a static ffmpeg build…"
  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "$TMP_DIR"' EXIT
  mkdir -p "$SHARE/bin"
  if curl -fsSL --retry 3 "https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz" \
       -o "$TMP_DIR/ffmpeg.tar.xz" \
     && tar -xJf "$TMP_DIR/ffmpeg.tar.xz" -C "$TMP_DIR" 2>/dev/null; then
    for tool in ffmpeg ffprobe; do
      found="$(find "$TMP_DIR" -type f -name "$tool" | head -1)"
      if [ -n "$found" ]; then
        cp "$found" "$SHARE/bin/$tool"
        chmod 0755 "$SHARE/bin/$tool"
      fi
    done
    if have_ffmpeg; then
      ok "ffmpeg installed (static build)"
    else
      warn "could not install the static build — install ffmpeg with your package manager"
    fi
  else
    warn "could not download ffmpeg"
    say "${DIM}Linux: sudo apt install ffmpeg${RESET}"
  fi
elif [ "$(uname -s)" = "Darwin" ]; then
  warn "ffmpeg is missing — install it with: ${BOLD}brew install ffmpeg${RESET}"
else
  warn "ffmpeg is missing — install it with your package manager"
fi

# --------------------------------------------------------------- verify ----
INSTALLED_VERSION="$("$BIN_DIR/mediacat" --version 2>/dev/null || true)"
if [ -z "$INSTALLED_VERSION" ]; then
  fail "installation finished but 'mediacat --version' failed. Try running it directly: $BIN_DIR/mediacat"
fi

printf '\n'
ok "${BOLD}$INSTALLED_VERSION${RESET} is ready"
printf '\n'
say "${DIM}try it${RESET}"
say "  ${AMBER}mediacat https://youtu.be/dQw4w9WgXcQ${RESET}"
printf '\n'
say "${DIM}or skip every question${RESET}"
say "  ${AMBER}mediacat video mp4 1080p <url>${RESET}"
printf '\n'

if [ "$PATH_READY" -eq 0 ]; then
  warn "open a new terminal (or run: ${BOLD}source ~/.bashrc${RESET}) before using ${BOLD}mediacat${RESET}"
  printf '\n'
fi
