#!/usr/bin/env bash
# Preview the media cat landing page locally.
set -euo pipefail

cd "$(dirname "$0")/.."
PORT="${1:-8080}"

printf '\n  media cat site\n'
printf '  http://127.0.0.1:%s\n\n' "$PORT"
printf '  test the installer:\n'
printf '  curl -fsSL http://127.0.0.1:%s/install.sh | bash\n\n' "$PORT"

exec python3 -m http.server "$PORT" --bind 127.0.0.1
