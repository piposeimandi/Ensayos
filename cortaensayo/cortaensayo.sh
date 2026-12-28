#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
URL="http://127.0.0.1:8765"

# If the app is already running, just open it in the browser.
if [ "$#" -eq 0 ] && curl -s -o /dev/null --max-time 1 "$URL/" 2>/dev/null; then
  if command -v xdg-open >/dev/null; then
    nohup xdg-open "$URL" >/dev/null 2>&1 &
  fi
  exit 0
fi

exec python3 app.py "$@"
