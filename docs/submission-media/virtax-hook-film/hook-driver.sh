#!/bin/bash
# Hook footage driver: the counterfactual merge, verified live on the pinned tree.
# Paced for legibility — every beat announced, then executed for real.
cd /home/boxd/hook
say() { echo; echo "== $1 =="; echo; sleep 2; }
run() { echo "\$ $1"; sleep 1; eval "$1"; sleep 1; }

clear
echo "== TRIBUTARY x VIRTAX — two green branches, one red merge, verified live =="
echo
echo "host: virtax-lab (boxd hackathon machine, Frankfurt) — $(date -u +%Y-%m-%dT%H:%M:%SZ) UTC"
echo "tree: pinned Hono 717dc17c — the fixture application is constructed for the"
echo "demonstration; the verification command and results are real."
sleep 6

say "1/4 two agents, disjoint files — the invariant"
echo 'base:    pageSize 20, cap 50  (defaults.ts, limits.ts)'
echo 'agent A: pageSize 40         — edits defaults.ts alone'
echo 'agent B: cap 30              — edits limits.ts alone'
echo
echo 'invariant: the default request must be accepted — DEFAULT_PAGE_ACCEPTED'
sleep 6

say "2/4 git merges the two branches — cleanly, no conflict"
run 'cd /home/boxd/hook/merge-demo && git log --oneline --all --graph | head -8'
run 'git merge --no-edit agent-b 2>&1 | head -4'
echo
echo 'git sees no textual conflict. the merged tree has never run.'
sleep 4
cd /home/boxd/hook

say "3/4 every tree meets the same verification command — live, unedited"
for role in base agent-a agent-b merged repair; do
  echo "--- $role ---"
  cd "/home/boxd/hook/trees/$role"
  timeout 90 bun test --jsx-import-source ../../src/jsx --timeout 10000 runtime-tests/bun/tributary-pagination.test.ts 2>/dev/null | grep -E "TRIBUTARY_PAGINATION|pass|fail" | grep -v "%" | head -4
  echo "exit: ${PIPESTATUS[0]}"
  cd /home/boxd/hook
  sleep 3
done
echo
echo 'base 200 · agent A 200 · agent B 200 · merged 400 · repair 200'
echo 'two green branches. one red merge. git never saw it.'
sleep 5

say "4/4 the independent checker — the committed artifact validates itself"
cd /home/boxd/tributary-public
run 'npm run check:virtax-replay -- eval_results/virtax-merge-replay.json 2>&1 | tail -18'
sleep 3
echo
echo "== hook evidence complete — $(date -u +%H:%M:%SZ) =="
sleep 2
