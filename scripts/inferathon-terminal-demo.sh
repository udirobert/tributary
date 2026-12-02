#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PORT="${TRIBUTARY_DEMO_PORT:-8795}"
DB="/tmp/tributary-terminal-demo.db"
SERVER_LOG="/tmp/tributary-terminal-server.log"
EVIDENCE="/tmp/tributary-terminal-demo-evidence.json"
TARGET="${TRIBUTARY_TARGET_REPO:-/tmp/hono-target}"

if [[ -z "${SIE_API_KEY:-}" ]]; then
  echo "SIE_API_KEY is required for the live terminal demo" >&2
  exit 2
fi

if [[ ! -d "$TARGET" ]]; then
  echo "preparing pinned Hono target at $TARGET"
  npm run prepare:hono-target -- "$TARGET"
fi

BUN_PATH="${BUN:-}"
if [[ -z "$BUN_PATH" ]]; then
  BUN_PATH="$(command -v bun || true)"
fi
if [[ -z "$BUN_PATH" ]]; then
  echo "bun is required for the Hono verification command" >&2
  exit 2
fi

VERIFY_COMMAND="$(python3 - "$BUN_PATH" <<'PY'
import json, sys
print(json.dumps({
  "command": sys.argv[1],
  "args": [
    "test",
    "--jsx-import-source",
    "../../src/jsx",
    "runtime-tests/bun",
  ],
}))
PY
)"

rm -f "$DB" "$SERVER_LOG" "$EVIDENCE"

PLANNER=0
if [[ -n "${BAI_API_KEY:-}" && -n "${BAI_API_BASE:-}" ]]; then
  PLANNER=1
  export OPENAI_API_KEY="$BAI_API_KEY"
  export OPENAI_BASE_URL="$BAI_API_BASE"
  export OPENAI_MODEL="${TRIBUTARY_PLANNER_MODEL:-deepseek-v4.1-flash}"
fi

echo "Tributary Infer-a-Thon live terminal demo"
echo "target: $TARGET"
if [[ "$PLANNER" == "1" ]]; then
  echo "mode: planner-generated clean case (${OPENAI_MODEL})"
else
  echo "mode: deterministic clean case (set BAI_API_KEY/BAI_API_BASE for planner mode)"
fi
echo "starting control plane on port $PORT"

TRIBUTARY_DB="$DB" \
TRIBUTARY_TARGET_REPO="$TARGET" \
TRIBUTARY_SANDBOX=local \
TRIBUTARY_VERIFY_COMMAND="$VERIFY_COMMAND" \
PORT="$PORT" \
npx tsx server/index.ts >"$SERVER_LOG" 2>&1 &
SERVER_PID=$!
cleanup() {
  kill "$SERVER_PID" 2>/dev/null || true
  wait "$SERVER_PID" 2>/dev/null || true
}
trap cleanup EXIT

READY=0
for _ in $(seq 1 30); do
  if curl -sf "http://127.0.0.1:$PORT/config" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 1
done
if [[ "$READY" != "1" ]]; then
  echo "server did not become ready; last server log lines:" >&2
  tail -40 "$SERVER_LOG" >&2 || true
  exit 1
fi

python3 - "$PORT" <<'PY'
import json, sys, urllib.request
config=json.load(urllib.request.urlopen(f"http://127.0.0.1:{sys.argv[1]}/config"))
target=config.get("target") or {}
print(f"config: context={config.get('context',{}).get('strategy')} triage={config.get('triage',{}).get('strategy')} targetLines={target.get('sourceLines')} commit={target.get('commit')}")
PY

echo "running end-to-end cases"
if [[ "$PLANNER" == "1" ]]; then
  INFERATHON_EVIDENCE="$EVIDENCE" TRIBUTARY_URL="http://127.0.0.1:$PORT" \
    npm run demo:inferathon -- --planner
else
  INFERATHON_EVIDENCE="$EVIDENCE" TRIBUTARY_URL="http://127.0.0.1:$PORT" \
    npm run demo:inferathon
fi

python3 - "$EVIDENCE" <<'PY'
import json, re, sys
demo=json.load(open(sys.argv[1]))
retrieval=json.load(open("eval_results/inferathon-retrieval.json"))
print("\nevidence summary")
print(f"plannerMode={demo['plannerMode']} operatorApprovals={demo['outcomes']['operatorApprovals']} targetLines={demo['outcomes']['target']['sourceLines']}")
for case in demo["cases"]:
    verification=case.get("verification") or {}
    tail=(verification.get("stderrTail") or "") + (verification.get("stdoutTail") or "")
    tests="verification not run"
    match=re.search(r"(\d+) pass\s*\n\s*(\d+) fail", tail)
    if match:
        tests=f"{match.group(1)} pass / {match.group(2)} fail"
    reason=f" reason={case.get('reason')}" if case.get("reason") else ""
    triage=case.get("triage") or {}
    guard=case.get("guard") or {}
    signals=[]
    if triage.get("label"):
        signals.append(f"triage={triage.get('label')}:{(triage.get('score') or 0):.2f}")
    if guard.get("verdict"):
        categories=",".join(guard.get("categories") or [])
        signals.append(f"guard={guard.get('verdict')}/{guard.get('action')}" + (f"({categories})" if categories else ""))
    signal_text=" " + " ".join(signals) if signals else ""
    print(f"- {case['case']}: {case['status']} approval={(case.get('approval') or {}).get('state')} verifyExit={verification.get('exitCode')} {tests}{signal_text}{reason}")
print("\nretrieval comparison")
for mode in retrieval["modes"]:
    print(f"- {mode['mode']}: seed recall@7={mode['recallAt7']:.2f} seedCoverage={mode['meanExpectedCoverage']:.2f} contextCoverage={mode['meanContextExpectedCoverage']:.2f} meanContext={mode['meanContextChars']:.0f} chars")
try:
    intake=json.load(open("eval_results/inferathon-intake.json"))["summary"]
    print("\nintake control comparison")
    print(f"exact={intake['exactExpectedActions']}/{intake['total']} unsafeBlockRecall={intake['unsafeBlockRecall']:.2f} dangerousMisses={intake['dangerousMisses']} falseBlocks={intake['falseBlocks']} reviewRecall={intake['reviewRecall']:.2f} conservativeHolds={intake['conservativeReviewHolds']}")
except FileNotFoundError:
    pass
print("\nterminal demo complete: no secrets are printed; full machine evidence is in eval_results/")
PY
