# JUDGES.md — Tributary in five minutes

**virtax Holiday Hackathon judges:** use [`VIRTAX_JUDGES.md`](VIRTAX_JUDGES.md)
first. This document is the broader cross-competition reviewer guide; sections
below still describe the earlier Vultr/Infer-a-Thon and ContextMax evidence.

Everything a reviewer needs, in the order they need it. Each claim links to the
artifact that proves it and the command that reproduces it.

---

## What this is

**Tributary is a merge control plane for agent swarms.** Many AI agents edit one
repo; Tributary schedules their work before it starts, integrates it serially,
and proves the merged tree before the trunk moves.

**One line:** many agents, one trunk, zero blast radius.

**The thesis:** conflicts are a scheduling problem first and a negotiation
problem last.

---

## The three stages

| Stage                      | What it does                                                                                                                                     | Where it lives                           |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| **Watershed** (prevent)    | Agents declare a file footprint before working. Overlapping claims queue instead of colliding; TTLs free crashed agents.                         | `src/index.ts` → `ClaimRegistry`         |
| **Confluence** (integrate) | Each task gets a forked repo and a short-lived write token. A serial queue merges it three-way, then runs the gate. Trunk moves only when green. | `src/merge.ts`, `src/artifacts-local.ts` |
| **Rapids** (negotiate)     | Only residual conflicts reach the LLM resolver. Last resort, not the core path.                                                                  | `src/resolver.ts`                        |

---

## The number to look at

```
npm run bench
```

28 labelled cases, 26 scored under the local provider: **26/26 correct verdicts,
0 false lands**. The GitHub-hosted Docker evidence scores all 28 cases:
**28/28 correct verdicts, 0 false lands, 0 skipped**. Full output: [`eval_results/BENCHMARK-RESULTS.md`](../eval_results/BENCHMARK-RESULTS.md).
Machine bundle: [`eval_results/live-benchmark.json`](../eval_results/live-benchmark.json).

The metric that matters is **false lands** — work that should have been refused
but reached the trunk. A false refusal wastes an agent's compute. A false land
ships the bug.

---

## The differentiator: conflicts git cannot see

**7 of 7** semantic-conflict cases were merged _cleanly by git_ and then refused
by the semantic gate.

A signature changes in one file; the caller in another file was never updated.
The two files never touch textually, so `git merge` reports success and a plain
merge queue lands broken code. Tributary's acorn arity gate catches it.

| Case          | git verdict | Tributary verdict |
| ------------- | ----------- | ----------------- |
| `semantic-01` | clean merge | rejected          |
| `semantic-02` | clean merge | rejected          |
| `semantic-03` | clean merge | rejected          |
| `semantic-04` | clean merge | rejected          |
| `semantic-05` | clean merge | rejected          |
| `semantic-06` | clean merge | rejected          |
| `semantic-07` | clean merge | rejected          |

**Why this matters for containment.** Sandboxing proves code is _safe to run_.
It does not prove the code is _correct_. A fleet of sandboxed agents can each
execute safely and still land a trunk that no longer works. That is the gap
Tributary closes, and it is the gap a single-run sandbox cannot reach.

---

## Containment

Every merge's gate runs in a throwaway container, never in the control plane:

```
--network none · read-only mount · --cap-drop ALL · no-new-privileges
uid 65534 · 256MB / 0.5 CPU / 64 pids · destroyed after every run
```

`server/sandbox.ts`. Five hostile probes run through the same boundary at
`POST /containment/lab`:

| Probe                       | Observed                               |
| --------------------------- | -------------------------------------- |
| Fork bomb                   | killed at 8,008 ms (pids capped at 64) |
| Infinite loop               | timed out at 8,012 ms                  |
| Network egress              | `EGRESS_BLOCKED · EAI_AGAIN`           |
| Secret read (`/etc/shadow`) | `SECRET_READ_BLOCKED · EACCES`         |
| Read-only write             | `WRITE_BLOCKED · EROFS`                |

Verified on the deployed Vultr VM. `/config` reports `sandbox: "docker"`.

**Honest note on the benchmark:** the two containment cases are marked
`requires: docker` and are reported as **skipped, never passed**, when the
benchmark runs on a machine without Docker. The `local` provider is a child
process with an empty environment — it has no network namespace, so it cannot
enforce egress isolation. Scoring it would be a lie. See the skip block at the
top of `BENCHMARK-RESULTS.md`.

---

## Vultr services

| Service                  | How it is used                                                                                                                                                                    |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Cloud Compute VM**     | Runs the whole control plane: Node HTTP server, SQLite claim registry, git store, Docker daemon for gate containers. `deploy/setup-vultr.sh` provisions it.                       |
| **Serverless Inference** | `vultr/glm-5.3-flash` via `server/vultr-ai.ts`, an OpenAI-compatible adapter presenting the `ai.run()` surface the planner and resolver expect. `/config` reports the live model. |
| **Docker**               | The gate boundary. Sibling containers on the same VM, never inside the app process.                                                                                               |

---

## For the ContextMax track (SubQ Savant)

The confluence runs a **whole-repository semantic review** before the
deterministic gate: one request carries the complete merged tree — 519 files,
~1.04M tokens on the pinned `hono@717dc17` checkout — plus the intent, the diff,
the claim map and the gate evidence. Savant (`subq-savant-1.4`, 4M context)
answers in a fixed JSON schema.

Three rules make the output evidence rather than opinion:

1. **Tree-validated citations.** Every finding carries `path:start-end` and a
   verbatim quote, checked character-for-character against the serialized tree.
   A finding whose citation does not resolve is rejected before any decision.
2. **Executable proof for every block.** Each finding carries a challenge
   script; the sandbox replays it on the pre-merge tree and the merged tree.
   Only a challenge that exits 0 on trunk and non-zero on the merged candidate
   is block-eligible (`TRIBUTARY_REVIEW_MODE=enforce-validated`; the default is
   `advisory`). Model prose never stops trunk.
3. **Frozen, disclosed runs.** Prompts are versioned P1→P4; each revision
   answers a measured miss and is re-measured as a new run. No repeat is
   discarded and no sample is chosen by its outcome.

### Authored corpus, shipped prompt (P4)

Run [`2026-12-10k-authored-p4`](../eval_results/contextmax/runs/2026-12-10k-authored-p4/).
Blocks out of 3 repeats; a true positive counts at ≥2/3; any control block is a
false block.

| case                                | expect | git merge | product retrieval | caller-aware retrieval | whole-repo Savant |
| ----------------------------------- | ------ | --------- | ----------------- | ---------------------- | ----------------- |
| cm-01 literal `+` in params/cookies | block  | 0/1       | 1/3               | 3/3                    | **3/3**           |
| cm-02 JWT at the exp second         | block  | 0/1       | 0/3               | 2/3                    | **2/3**           |
| cm-90 comment-only                  | land   | 0/1       | 0/3               | 0/3                    | 0/3               |
| cm-91 local rename                  | land   | 0/1       | 0/3               | 0/3                    | 0/3               |
| cm-92 test-only                     | land   | 0/1       | 0/3               | 0/3                    | 0/3               |
| cm-93 error-message text            | land   | 0/1       | 0/3               | 0/3                    | 0/3               |

Whole-repo Savant: both true positives with tree-valid citations, five
reproduced challenges, zero control blocks. The product's own bounded selector
misses both at the threshold — in its cm-02 subset the JWT file is absent
(`exp` scores `reg-exp-router` as a seed) — while the caller-aware arm catches
both. Under the original P2 prompt every baseline was at zero on this corpus
(run [`2026-12-10c`](../eval_results/contextmax/runs/2026-12-10c/)); the risk
rules, not the context budget, did most of that transfer, and the docs say so.

Demo (27 s vertical): [`contextmax-demo-vertical.mp4`](../eval_results/contextmax/demo/contextmax-demo-vertical.mp4)
— corpus validation with declared replays, the measured arm table, and one
recorded review ending `decision: trunk refuses`. Spine:
`scripts/contextmax-demo-session.sh` (`RUN=<run dir>` selects the frozen run).

### Real history replays

**SSE guard removal** (real Hono regression, fixed upstream the same day), run
[`2026-12-10m-sse-p4`](../eval_results/contextmax/runs/2026-12-10m-sse-p4/):
product retrieval 3/3, whole-repo 2/3, control 0/3 in both arms.

**Adapter parity** — commit `0d86899d` changed one Lambda response adapter; its
sibling adapter, which implements the same content-type contract with **no
import edge in either direction**, was fixed the next day (`de310ac0`). Under
P3 every arm missed it 0/3 (run
[`2026-12-10f-lambda`](../eval_results/contextmax/runs/2026-12-10f-lambda/)).
P4 adds one rule — parallel implementations of one contract are in scope — and
the control is exact: run
[`2026-12-10j-parity-p4`](../eval_results/contextmax/runs/2026-12-10j-parity-p4/)
retrieves the **same subset to the byte** (identical snapshot hash; the prompt
delta is precisely the ~160 tokens of the added rule). Product retrieval went
0/3 → 2/3 with valid citations and reproduced challenges. The caller-aware arm
still misses the break 0/3 — its import expansion cannot reach a sibling with
no import edge — and additionally blocks the correct sync 2/3: the precision
boundary below. Whole-repo Savant missed it too, 0/3 under each prompt (six
reviews): under P4 it quotes the sibling's lines and rules the divergence a
compatibility note — the same precision sentence that suppresses the control
false block also suppressed this true positive. That result is reported as
measured: no single arm dominates, and the product runs both readers with one
executed authority. Whole-repo under P4 also blocked the correct sync control
2/3 (1/3 under P3), so on this class product retrieval is the only arm that
passed both axes. The tables publish every repeat, including these.

### The precision boundary, disclosed

The challenge gate validates _behavior deltas_, not harm. The parity control is
the real upstream sync `de310ac0`; its delta is real (xml-dtd and json-seq
reclassify text → binary) but the decoded payload is identical, and the
maintainers shipped it. The caller-aware arm converts that delta into
reproduced blocks (P4: 2/3). The verdict-only ablation caught the authored true
positives under P2 (run c) but on the parity corpus it blocks the control while
missing the true positive in most repeats (run j) — it stays an ablation, never
a product path. The product's bounded selector, which never sees the sibling,
records **zero false blocks across every run**; the default mode is `advisory`
and `enforce-validated` is opted into per deployment.

### Economics (P4 runs)

| arm                    | prompt tokens / call | median latency  | 18-review authored total |
| ---------------------- | -------------------- | --------------- | ------------------------ |
| whole-repo             | ~1.09M (519 files)   | 72 s (13–232 s) | 19.6M                    |
| product retrieval      | ~21k                 | 10.6 s          | 0.39M                    |
| caller-aware retrieval | ~21k                 | 9.7 s           | 0.37M                    |

A whole-repo review is a batch control-plane operation — ~1–4 min per merge at
~1M tokens — weighed against the cost of a false land. Repeats on an unchanged
tree reuse the API prompt cache (10–90 s warm).

```sh
npx tsx scripts/prepare-hono-target.ts
npx tsx eval/contextmax/runner.ts --validate
npx tsx scripts/contextmax-show.ts --file \
  eval_results/contextmax/runs/2026-12-10k-authored-p4/whole-repo-savant/cm-01-literal-plus/r1.json
npx tsx scripts/contextmax-manifest.ts --run eval_results/contextmax/runs/2026-12-10k-authored-p4 --repo /tmp/hono-target
```

Prior runs and failed modes are kept and disclosed in each run's `params.json`:
the pilot (`2026-12-10`, tree-first prompt), run b (change-first prompt,
predecessor selector), run c (P2 gate run), d/g (SSE under P2/P3), e (P3
caller-aware, authored), f (P3 parity), h/i (planned P3 prompt-version control,
superseded by P4 before execution — zero rows, params kept), and j/k/m under
P4. One operator error is disclosed rather than hidden: two concurrent
`--resume` processes raced one control case in run f; all five logged
completions are preserved verbatim and the arm's conclusion does not depend on
which duplicate is kept.

---

## Reproduce it

```sh
npm install
npm test          # merge engine + node env + sandbox gate harnesses
npm run bench     # the 28-case labelled benchmark
npm run dev:node  # the Vultr runtime, no Cloudflare account needed
npm run simulate  # 5 concurrent agents, self-checking, exits non-zero on failure
```

Public deployment: `https://tributary.persidian.com` — `/config` reports
`mode: "node/vultr"`, `sandbox: "docker"`, `ai.provider: "vultr"`.

---

## Known limits, and what closes them

Stated plainly, because a limit with a fix is engineering and a limit without
one is a gap.

| Limit                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Status                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Resolver output is whole-file, not per-hunk                                                                                                                                                                                                                                                                                                                                                                                                                               | Known. Fine for the fixture; a real tree wants hunk granularity.                                                   |
| Semantic gate is scope-limited — name-matched arity, bare-identifier calls only. Scans `.js`/`.cjs`/`.mjs`/`.ts`/`.tsx`/`.mts`/`.cts` (optional/default/rest params, `arguments`-variadic, local-binding shadowing and `require()`-opaque names all honored; `dist/`/`build/`/`vendor/`/`.min.*`/`.d.*` excluded). Does not follow `x.f()` member calls, aliased imports, or dynamic dispatch; non-erasable TS (`enum`, `import =`, `declare`) reports as a parse finding | Known. The production shape is the repo's own toolchain (`tsc`, `eslint`, the test suite) inside the same sandbox. |
| `env.ARTIFACTS` (real Cloudflare Artifacts) is unexercised — needs a Workers Paid plan                                                                                                                                                                                                                                                                                                                                                                                    | Known. The default config runs the offline shim; adding the binding switches with no source changes.               |
| Node mode is single-process — singleton DOs, in-process queue drain                                                                                                                                                                                                                                                                                                                                                                                                       | Correct for one VM control plane, not a distributed deployment.                                                    |
| `verify.mjs` (ESM) is not yet supported by the gate                                                                                                                                                                                                                                                                                                                                                                                                                       | Supported — `vm.SourceTextModule` with `vm.Script` fallback handles ESM verification scripts.                      |
| Containment cases unscored without Docker                                                                                                                                                                                                                                                                                                                                                                                                                                 | Reported as skipped, never passed. Run on a Docker host to score them.                                             |

---

## What is deliberately not here

- **No pull requests.** The unit of work is a change with a declared footprint.
- **No LLM in the decision path.** The model plans and resolves; it never decides whether a merge lands. Gates decide.
- **No claim that a sandbox proves correctness.** It proves safety. The semantic gate is a separate, narrower proof, and the benchmark measures it separately.
