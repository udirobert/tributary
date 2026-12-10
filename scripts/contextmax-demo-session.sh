#!/usr/bin/env bash
# Recorded terminal spine for the ContextMax track demo (asciinema + agg).
# Every command below is real: validation replays the planted bugs against
# trunk and merged trees locally; steps 2-3 read the frozen measured run.
set -u
cd "$(dirname "$0")/.."

BOLD=$'\e[1m'; CYAN=$'\e[36m'; DIM=$'\e[2m'; GRAY=$'\e[90m'; RESET=$'\e[0m'
RUN=${RUN:-eval_results/contextmax/runs/2026-12-10k-authored-p4}

banner() { printf '\n%s%s%s\n\n' "$BOLD$CYAN" "$1" "$RESET"; }
say() { printf '%s%s%s\n' "$GRAY" "$1" "$RESET"; }
run() {
	printf '%s$ %s%s\n' "$DIM" "$1" "$RESET"
	sleep 0.3
	eval "$1"
	sleep "${2:-3.2}"
	printf '\n'
}

clear
printf '%s%s%s\n' "$BOLD" "ContextMax — whole-repo code review on SubQ Savant" "$RESET"
say "Pinned Hono (519 files, ~1.04M tokens), reviewed as one tree."
say "Rule: a finding only lands if its challenge fails on the merged"
say "tree — model prose never holds the merge. Trunk stays authority."
sleep 3.5

banner "1/3  the corpus proves itself"
say "Each planted bug must break its own challenge; controls must pass."
run "npx tsx eval/contextmax/runner.ts --validate --out /tmp/cm-demo"

banner "2/3  the arms, measured (shipped prompt)"
say "Frozen run $(basename "$RUN"), 3 repeats per case, 4 control PRs."
say "A true positive counts only when 2 of 3 repeats block."
run 'npx tsx scripts/contextmax-summary.ts $RUN' 4.5

banner "3/3  one review, cited end to end"
say "A real recorded repeat: the finding, the caller evidence, the replay."
run 'ROW=$RUN/whole-repo-savant/cm-01-literal-plus/r1.json' 0.4
run 'npx tsx scripts/contextmax-show.ts --file $ROW' 8

say "Landing authority stays with the deterministic gate;"
say "the model only supplies cited, executable evidence."
sleep 3
