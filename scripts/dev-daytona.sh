#!/bin/bash
# dev-daytona.sh — iterate on the dashboard inside a Daytona sandbox instead
# of the local machine (use when the Mac is CPU-constrained; chromium +
# tsx watch all run remotely). One cycle: wake sandbox, sync sources,
# restart the server, wait until the SERVED html carries a marker string
# (survives tsx-restart races), screenshot at three widths, pull back.
#
# usage: scripts/dev-daytona.sh <sandbox-id> [marker] [base-url]
#   marker   must appear in the served HTML before shots are taken;
#            pick a string from the change you just made (default: Tributary)
#   base-url override the shot target, e.g. https://tributary.persidian.com/
#            to verify production (no sync/restart needed, but harmless)
#
# setup once per sandbox:
#   daytona sandbox create --name tributary-dev   (Debian image)
#   install node 24 at /opt/node (22 lacks registerHooks, which
#     server/index.ts needs) and `npm i -D playwright` + chromium in the
#     project; copy scripts/dev-mobile-{shot,drawer}.mjs into the project root
#
# gotchas this script exists because of — read before modifying:
#   - background servers die with the exec channel unless started with
#     setsid + stdin/stdout fully detached
#   - chromium in the sandbox must use 127.0.0.1, not localhost (::1 vs
#     the server's IPv4-only bind)
#   - the readiness gate must grep served content, not just connect —
#     otherwise you screenshot the pre-restart process and verify nothing
#   - sandboxes auto-pause when idle; the script wakes them, but a paused
#     sandbox keeps its filesystem so setup survives
set -u
SBX="${1:?usage: dev-daytona.sh <sandbox-id> [marker] [base-url]}"
MARKER="${2:-Tributary}"
BASE="${3:-http://127.0.0.1:8787/}"
cd "$(dirname "$0")/.."

STATE=$(daytona sandbox get "$SBX" 2>/dev/null | grep -io running | head -1)
if [ -z "$STATE" ]; then
  echo "sandbox not running — starting"
  daytona sandbox start "$SBX" >/dev/null 2>&1
  sleep 8
fi

if [ "$BASE" = "http://127.0.0.1:8787/" ]; then
  for f in src/dashboard.ts src/agent.ts server/index.ts server/inference-chain.ts server/env-node.ts server/sandbox.ts; do
    [ -f "$f" ] && daytona sandbox cp "$f" "$SBX:/opt/tributary/$f" >/dev/null 2>&1
  done
  echo "synced"

  if ! daytona sandbox exec "$SBX" -- sh -c 'curl -s -o /dev/null --max-time 2 localhost:8787/' >/dev/null 2>&1; then
    echo "server down — restarting (setsid)"
    daytona sandbox exec "$SBX" -- sh -c 'setsid /opt/serve.sh >/dev/null 2>&1 < /dev/null &' >/dev/null 2>&1
    sleep 3
  fi
fi

LIVE=0
for i in $(seq 1 30); do
  if daytona sandbox exec "$SBX" -- sh -c "curl -s --max-time 3 \"$BASE\" 2>/dev/null | grep -q \"$MARKER\"" >/dev/null 2>&1; then
    LIVE=1; echo "marker live after ${i}s"; break
  fi
  sleep 1
done
[ "$LIVE" = 0 ] && echo "WARNING: marker never appeared" && exit 1

daytona sandbox exec "$SBX" -- sh -c "cd /opt/tributary &&
  /opt/node/bin/node dev-mobile-shot.mjs '$BASE' /tmp/m1.png 375 812 2>/dev/null | tail -1
  /opt/node/bin/node dev-mobile-drawer.mjs '$BASE' /tmp/m2.png 375 812 2>/dev/null | tail -1
  /opt/node/bin/node dev-mobile-shot.mjs '$BASE' /tmp/m3.png 768 1024 2>/dev/null | tail -1
  /opt/node/bin/node dev-mobile-shot.mjs '$BASE' /tmp/m4.png 1440 900 2>/dev/null | tail -1" 2>&1 | grep -v "^$"

for n in 1 2 3 4; do
  daytona sandbox cp "$SBX:/tmp/m$n.png" "/tmp/trib-m$n.png" >/dev/null 2>&1
done
echo "pulled 4 shots to /tmp/trib-m{1..4}.png — review them, numbers are not enough"
