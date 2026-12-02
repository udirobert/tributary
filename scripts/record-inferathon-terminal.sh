#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

OUT="${INFERATHON_TERMINAL_CAST:-eval_results/inferathon-terminal.cast}"
TXT="${INFERATHON_TERMINAL_TXT:-eval_results/inferathon-terminal.txt}"

asciinema rec \
  --overwrite \
  --headless \
  --return \
  --idle-time-limit 1.5 \
  --window-size 110x32 \
  --title "Tributary Infer-a-Thon live terminal demo" \
  --command "$ROOT/scripts/inferathon-terminal-demo.sh" \
  "$OUT"
asciinema convert --overwrite "$OUT" "$TXT"
echo "terminal recording: $OUT"
echo "plain transcript: $TXT"
