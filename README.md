# Tributary

![Tributary — many tributaries converging into one verified trunk](docs/hero.svg)

A coordination layer for many AI agents working on one codebase.

> **Airlock reviews one PR. Errand runs one errand. Follow the Money investigates
> one incident. Tributary lands a thousand of them without breaking the trunk.**

**virtax Holiday Hackathon judges:** the fastest evidence path is the
[ledger film](https://youtu.be/-DEdV29jJv0) — 2:57, opening with verified
figures on the agent-fleet shift, then six claims discharged on camera by
unedited terminal evidence; its unedited asciinema recordings in
[docs/submission-media/virtax-live-film/](docs/submission-media/virtax-live-film/) and
[docs/submission-media/virtax-hook-film/](docs/submission-media/virtax-hook-film/) —
then the [judge guide](docs/VIRTAX_JUDGES.md), then the concise
[evidence digest](eval_results/VIRTAX_EVIDENCE_DIGEST.md). The earlier
[live-run rendering](https://youtu.be/F6Fn0PHyfKg) and
[explainer film](https://youtu.be/qKKAYyKzJ1w) remain available.

- **Workflow:** Engineering agents make concurrent changes to one real repository; today those changes are serialized through pull requests, manual review queues, and CI failures discovered only after merge.
- **Input:** A natural-language engineering goal or explicit patch, a real 50k+ line target repository snapshot, plus optional operator approval and verification configuration.
- **Action:** Tributary retrieves relevant context with SIE, triages risk, screens harmful intent, plans or accepts the change, screens the concrete proposed patch before execution, partitions file/directory claims, merges serially, runs semantic and executed verification, blocks unsafe instructions, and lands only verified work on trunk.
- **Proof:** Machine-readable task evidence shows target scale, retrieval/model calls, triage probabilities, intake and proposed-action guard verdicts, approval state, verification command/source/exit code/output, semantic rejection reasons, unsafe-action blocks, and whether trunk moved. See [`docs/INFERATHON.md`](docs/INFERATHON.md).

**Many tributaries, one trunk — zero blast radius.** Every agent's change is a
**tributary**: it is declared at the **watershed**, joins the trunk at the
**confluence**, and only the residual reaches the **rapids**. The product
pitch is fleet-level containment: not just "one run is sandboxed," but "many
agents can edit one repo without overlapping work, broken merges, or unverified
trunk landings." The metaphor is the architecture — the three stages below are
named for it.

**Thesis: conflicts are a scheduling problem first and a negotiation problem
last.** Tributary inverts the PR model: there are no pull requests. The unit of
work is a _change with a declared footprint_, continuously integrated through
three stages:

1. **Watershed (prevent).** Before starting, an agent declares the files it
   intends to touch. A Durable Object claim registry partitions that flow:
   non-overlapping claims are granted, overlapping ones are queued, and claims
   expire via TTL so crashed agents never hold locks.
2. **Confluence (integrate).** Each task works in its own forked Cloudflare
   Artifacts repo with a short-lived write token. Finished changes enter a
   sequential speculative merge queue — the confluence where tributaries join
   the trunk (rebase onto trunk, run tests, advance a verified trunk only when
   green).
3. **Rapids (negotiate).** Only changes that clear stages 1–2 and still
   conflict reach an LLM resolver agent — a last resort, not the core path.

## Measured, not asserted

```sh
npm run bench
```

28 labelled cases, 26 scored under the local provider: **26/26 correct verdicts,
0 false lands**. The GitHub-hosted Docker evidence scores all 28 cases:
**28/28 correct verdicts, 0 false lands, 0 skipped**, including both hostile
containment probes. The metric that matters is **false lands** — work that should
have been refused but reached the trunk. A false refusal wastes compute; a false
land ships the bug.

```sh
npm run audit -- /path/to/repo          # replay real history through the gates
npm run bench -- --cases my-cases.yaml  # replay an exported corpus
```

The audit walks a repo's first-parent history — replaying merges through
`git merge-tree` and scanning commits for findings they introduce — then
reports what the gate would have refused, what it would have routed to the
resolver, and where its own coverage limits sit (`gate-limit`: files it
cannot parse, never counted as catches). `--export` turns caught items into
`cases.yaml` entries, so a repo's own history becomes its regression corpus.

Results: [`eval_results/BENCHMARK-RESULTS.md`](eval_results/BENCHMARK-RESULTS.md) ·
machine bundle: [`eval_results/live-benchmark.json`](eval_results/live-benchmark.json) ·
Docker CI evidence: [`eval_results/inferathon-containment-ci.md`](eval_results/inferathon-containment-ci.md)
and [`eval_results/inferathon-containment-ci.json`](eval_results/inferathon-containment-ci.json) ·
corpus: [`eval/cases.yaml`](eval/cases.yaml).

## virtax Holiday Hackathon integration

**Judge path:** live-run film → stateful proof → raw artifacts → independent checkers.

- **Live-run film:** [Tributary on virtax — the stateful repair replay, live in one take](https://youtu.be/F6Fn0PHyfKg) — 65 seconds of unedited terminal footage: the replay executing on the hackathon machine with live cluster events, then the evidence readback and independent checkers. The unedited asciinema recording is committed in [docs/submission-media/virtax-live-film/](docs/submission-media/virtax-live-film/). The narrated [138-second explainer film](https://youtu.be/qKKAYyKzJ1w) covers the architecture, the counterfactual foundation, the copy-up zap-batching host-module patch and the capture-time memory-layer flattening prototype.
- **Product centerpiece evidence:** [stateful repair replay — capture the failing machine, not just its files](docs/VIRTAX_STATEFUL_REPAIR.md). A real historical Hono adapter regression fails in a zero-NIC machine; Tributary captures that exact machine, resumes a fork with memory continuity and controlled egress, reproduces the failure, extracts the repair, and trusts only a pristine zero-NIC re-verification.
- **Counterfactual foundation:** [two green branches, one red merge](docs/VIRTAX_MERGE_REPLAY.md). Two agents edit disjoint files and pass independently; their clean Git merge fails verification; Tributary rejects it without moving trunk, reproduces the interaction in forward and reverse isolated replays, and lands a repaired candidate.
- **virtax-core contribution:** [batching copy-up unmaps for dense writes](docs/VIRTAX_COPY_UP_ZAP_BATCH.md). An upstream-issue host-module patch batches post-capture write zaps for dense runs without speculative copy-up: about 2.0x faster in the native 128 MiB write-after-read harness, about 87% fewer remote TLB flushes, sparse-memory control preserved, and a zap-hook regression test passing. Upstream maintainer laurci says the batch-only-unmap shape avoids the memory cost of upstream’s speculative-copy-up experiment and is being weighed for nested-KVM hosts, with no release promise.
- **Second virtax-core prototype:** [capture-time memory-layer flattening](docs/VIRTAX_CAPTURE_FLATTEN.md). An opt-in worker prototype for upstream issue #2929 makes a captured point name one newest-version memory layer per region instead of the whole frozen chain. On virtax 0.1.26, large-shape cold first-copy memory fell from 1928.1 to 1149.5 MiB mean — 778.7 MiB / 40.4% less — while flattened copies brought one memory layer instead of three and verified every newest byte. The lifecycle fix, guest-pause measurements, `put_away` interaction and storage-deduplication tradeoff are explicit.
- **Judge guide:** [`docs/VIRTAX_JUDGES.md`](docs/VIRTAX_JUDGES.md).
- **Evidence digest:** [`eval_results/VIRTAX_EVIDENCE_DIGEST.md`](eval_results/VIRTAX_EVIDENCE_DIGEST.md).
- **Initial integration film:** [Tributary on virtax — verified agent merges in no-network KVM machines](https://youtu.be/90XDNwfaKiM) — optional broader sandbox context.

![Capture the failing machine, fork it, trust the pristine repair](docs/assets/virtax-stateful-repair.svg)

The original counterfactual interaction diagram is
[`docs/assets/virtax-merge-replay.svg`](docs/assets/virtax-merge-replay.svg).

Tributary is participating in the virtax hackathon as an existing project under
the explicit rule that the README distinguish prior work from work built during
the hackathon.

**Built before the hackathon:** the Tributary control plane, watershed claims,
serial confluence, semantic gate, task/evidence model, dashboard, pinned Hono
target, Infer-a-Thon workload, Archil provider, and all Archil/Vultr evidence
below. Those are the base system and comparison prior art; they are not virtax
hackathon work.

**Built during the hackathon:** the `TRIBUTARY_SANDBOX=virtax` provider, its
compressed workspace bundle and offline control-plane regression harness, the
live boxd/virtax host bring-up, the runtime-disk plus captured-point
provisioning workflow, the live smoke/end-to-end/containment/stability evidence linked
here, dashboard evidence rendering for machine/disk/point identifiers,
control-plane-owned verification hardening, split control/worker deployment,
the counterfactual merge replay plus its independent checker and visual evidence
renderer, stateful failing-machine capture/fork/repair evidence, controlled-egress
fork evidence, real Hono historical regression replay and machine-bound corpus
validation, the copy-up zap-batching host-module patch, the capture-time
memory-layer flattening prototype and their upstream-issue evidence, and the
documentation/disclosure in
[`docs/VIRTAX_HACKATHON.md`](docs/VIRTAX_HACKATHON.md).

With `TRIBUTARY_SANDBOX=virtax`, every confluence candidate is packed into a
compressed SHA-256-manifested tree, materialized through the virtax filesystem
API, and executed in a fresh KVM microVM. The preferred lifecycle resumes from
a captured runtime point while still giving each candidate its own
copy-on-write boot disk; the fallback lifecycle copies a reusable runtime disk
for each candidate. Either way, the machine is created **without a network
device**; control-plane `exec` and filesystem access still work through virtax.
After verification the machine and its copy-on-write disk are stopped and
removed. The evidence record carries the machine id, point id when used,
base/copy disk ids, bundle hash/file count, exact verification command,
stdout/stderr/exit code, and cleanup statement.

Verification configuration is control-plane-owned rather than
candidate-controlled. `.tributary-verify.json` is a reserved control-plane
artifact: candidate copies are stripped before materialization, the operator's
`TRIBUTARY_VERIFY_COMMAND` is injected out-of-band, trusted challenge replay
passes its own command separately, and malformed verification configuration
fails closed. New gate evidence records `verificationCommandSource` and
`candidateVerificationConfig`; deterministic policy blocks patches that target
control-plane verification configuration and marks verification-harness/CI
edits as high blast-radius review surface. This does not claim that a repo's
tests are sufficient — it prevents the candidate from choosing the command
that judges it.

Live evidence was captured in three generations: first inside a stock boxd
machine running a single-node virtax 0.1.21 cluster, then on a private split
control/worker deployment, and finally on a fresh virtax 0.1.25 lab using the
project-pinned 0.1.21 TypeScript client. The newest center of gravity is the
stateful repair replay:

- [`eval_results/virtax-stateful-history-repair.json`](eval_results/virtax-stateful-history-repair.json)
  and [`eval_results/virtax-stateful-history-repair-r2.json`](eval_results/virtax-stateful-history-repair-r2.json)
  — two independent live runs against Hono parent commit
  `52febbcc30bc509d5e4987577e63906fe08fc471`. The real `0d86899d`-style
  regression fails with exactly the Apple-installer/XUL adapter mismatches; the
  failing machine is captured before teardown; memory/process continuity
  survives clone resume and hibernate/wake; the repair fork boots with zero
  NICs before controlled egress is hotplugged; the same failure reproduces;
  the extracted repair is committed on the rejected branch line; and only a
  pristine zero-NIC pass advances trunk. Inspect them with
  `npm run check:virtax-stateful-history -- eval_results/virtax-stateful-history-repair.json`.
- [`eval_results/virtax-stateful-repair.json`](eval_results/virtax-stateful-repair.json)
  — the same capture/fork/repair/pristine-verify loop applied to the synthetic
  pagination interaction. Inspect it with
  `npm run check:virtax-stateful -- eval_results/virtax-stateful-repair.json`.
- [`eval_results/contextmax/virtax-lambda/`](eval_results/contextmax/virtax-lambda/)
  — machine-bound corpus validation of the true-positive historical case and
  corrected control. The control's `unvalidated` runner status means there is
  no failure to reproduce on the corrected tree, which is the desired control
  outcome.
- [`docs/VIRTAX_STATEFUL_REPAIR.md`](docs/VIRTAX_STATEFUL_REPAIR.md) — the
  trust boundary, machine table, checker coverage and honest caveats.
  [`eval_results/VIRTAX_STATEFUL_SHA256SUMS`](eval_results/VIRTAX_STATEFUL_SHA256SUMS)
  records checksums for the five stateful artifacts.

The split-host counterfactual merge replay remains the interaction foundation:

- [`eval_results/virtax-merge-replay.json`](eval_results/virtax-merge-replay.json)
  — 11 verification attempts in 11 distinct point-resumed machines and 11
  distinct copy-on-write disks, all with zero network devices. Base, A and B
  pass independently in forward and reverse diagnostic rounds; only the actual
  merged A+B tree fails `DEFAULT_PAGE_ACCEPTED`; the rejected merge leaves the
  exact post-A trunk head and tree unchanged; a repaired candidate lands.
  Inspect it with `npm run check:virtax-replay -- eval_results/virtax-merge-replay.json`.
- [`docs/VIRTAX_MERGE_REPLAY.md`](docs/VIRTAX_MERGE_REPLAY.md) — the detailed
  method, trunk ledger, execution discipline and honest width-four anomaly.
  [`docs/VIRTAX_SPLIT_HOST.md`](docs/VIRTAX_SPLIT_HOST.md) documents the
  split-host deployment shape.
  [`eval_results/virtax-merge-width-probe.json`](eval_results/virtax-merge-width-probe.json)
  preserves that width comparison rather than hiding it.
- [`eval_results/virtax-split-runtime.json`](eval_results/virtax-split-runtime.json)
  and [`eval_results/virtax-split-inventory.json`](eval_results/virtax-split-inventory.json)
  — fresh checksum-verified Bun runtime point `pnt_9d9ee6b383b553edc3ec`, one
  control node, one serving worker, and an empty machine inventory after
  cleanup.
- [`eval_results/virtax-split-inferathon-demo.json`](eval_results/virtax-split-inferathon-demo.json)
  — the full Hono workflow re-run on the split topology: clean change landed,
  semantic regression rejected, unsafe intake blocked, and three overlapping
  tasks queued then landed serially.
- [`eval_results/virtax-split-stability.json`](eval_results/virtax-split-stability.json)
  — 10/10 repeated point-resumed Hono gates on the split worker, mean
  **1.588 s**, plus a live verifier-control probe in which a candidate override
  was stripped and never executed.

The original single-node virtax evidence remains useful comparison evidence:

- [`eval_results/virtax-point-smoke.json`](eval_results/virtax-point-smoke.json)
  — one live gate resumed from the captured runtime point in **1.13 seconds**;
  control-plane readback confirmed the machine and per-candidate copy disk were
  gone after cleanup.
- [`eval_results/virtax-runtime.json`](eval_results/virtax-runtime.json) — the
  checksum-verified musl Bun 1.4.5 runtime workflow. The artifact records the
  reusable runtime disk `dsk_25a48a55acbf5c741255` and ready captured point
  `pnt_0fe281e0ef71a528f541`; the point-capture/self-test pass completed in
  2.87 seconds on the rerun where the runtime disk already existed.
- [`eval_results/virtax-point-inferathon-demo.json`](eval_results/virtax-point-inferathon-demo.json)
  — the full pinned Hono workload. Against Hono commit `717dc17` (96,329 source
  lines), the clean change landed, the semantic arity break was rejected after
  its executed Bun verification exited green, the unsafe force-merge instruction
  was blocked before execution, and three concurrent same-footprint tasks queued
  and landed serially. Five candidate trees of 525–528 files / ~536 KB compressed
  ran in five separate no-network virtax machines resumed from the same captured
  point. Mean gate wall time was about **1.60 seconds** per candidate; final Bun
  totals in the serial concurrency chain were 18/19/20 passing tests with 0
  failures.
- [`eval_results/virtax-stability.json`](eval_results/virtax-stability.json)
  — the post-hardening repeated direct-gate pass. Ten ordinary Hono gates
  succeeded **10/10** in ten distinct point-resumed machines/copy-on-write
  disks (mean **1.505 s**, median **1.474 s**, min **1.437 s**, max
  **1.793 s**), all operator-verification-sourced. The same artifact's control
  probe planted a candidate verification override; the gate stripped it, ran
  the operator Bun command, and never observed the attacker marker in stdout or stderr.
- [`eval_results/virtax-point-containment-lab.json`](eval_results/virtax-point-containment-lab.json)
  — hostile probes in fresh point-resumed machines: fork bomb and infinite loop
  hit their execution timeouts without escaping the machine lifecycle, and the
  egress probe printed `EGRESS_BLOCKED EAI_AGAIN` because the machine had no
  network device.

The pre-point copy-disk evidence remains useful as a fallback/comparison:
[`eval_results/virtax-smoke.json`](eval_results/virtax-smoke.json),
[`eval_results/virtax-inferathon-demo.json`](eval_results/virtax-inferathon-demo.json)
(mean gate wall time about 3.47 seconds), and
[`eval_results/virtax-containment-lab.json`](eval_results/virtax-containment-lab.json).

virtax-specific pieces:

- `server/sandbox.ts` — `TRIBUTARY_SANDBOX=virtax` provider, compressed
  workspace upload, point-resume/copy-on-write lifecycle, no-network KVM
  execution, control-plane-owned verification configuration, machine/disk/point
  lifecycle evidence, and virtax containment probes.
- `scripts/test-virtax-sandbox.ts` — offline regression harness using virtax's
  fake control plane; verifies bundle safety, candidate verify-config stripping,
  filesystem writes, exec ordering, no-network machine shape, disk reuse,
  copy-on-write isolation, point resume, and cleanup.
- `scripts/test-sandbox.ts` / `scripts/test-challenge.ts` — local verifier
  integrity regressions: candidate-controlled verify config cannot choose the
  judging command, malformed config fails closed, and trusted challenge replay
  remains independent of the ambient operator command.
- `scripts/smoke-virtax.ts` — live one-gate smoke test with control-plane
  readback after cleanup.
- `scripts/provision-virtax-runtime.ts` — pinned Bun runtime-disk provisioning
  plus captured-point workflow for the Hono verification workload.
- `scripts/virtax-stability.ts` — repeated live Hono gate measurement plus a
  live verifier-control probe.
- `scripts/virtax-merge-replay.ts` / `scripts/virtax-replay-scenario.ts` —
  live counterfactual merge replay through the real Git merge, rollback and
  repair path.
- `scripts/virtax-replay-evidence.ts` / `scripts/check-virtax-replay.ts` —
  strict evidence schema and independent consistency checker.
- `scripts/virtax-stateful-repair.ts` /
  `scripts/virtax-stateful-history-repair.ts` — live synthetic and real-Hono
  captured-machine repair replay runners.
- `scripts/virtax-stateful-machine.ts` — shared captured-machine execution:
  continuity probe, point capture/resume, controlled egress hotplug, dirty-fork
  reproduction, extraction and cleanup.
- `scripts/virtax-stateful-repair-evidence.ts` /
  `scripts/virtax-stateful-history-evidence.ts` — stateful evidence schemas and
  strict fail-closed checkers; `scripts/check-virtax-stateful-repair.ts`,
  `scripts/check-virtax-stateful-history.ts` and
  `scripts/check-virtax-contextmax.ts` expose them as artifact commands.
- `scripts/test-virtax-stateful-repair.ts` /
  `scripts/test-virtax-stateful-history.ts` — offline valid/tamper checker
  regressions included in `npm test`.
- `scripts/render-virtax-replay-svg.ts` — validated visual evidence renderer;
  it refuses to render if replay and inventory evidence disagree.
- `scripts/test-virtax-merge-replay.ts` — offline real-Git merge/rollback
  regressions with simulated VM observations and tamper cases.

Run it on a virtax control node (the direct/private control endpoint is a host
or address such as `10.x.x.x`, not an `https://` public API name):

```sh
# .env or exports:
# VIRTAX_API=<control-node-address>
# VIRTAX_API_KEY=<api-key>

npm run test:virtax          # offline fake-control regressions
npm run smoke:virtax         # one live virtax machine gate
npm run provision:virtax     # after placing checksum-verified musl Bun at VIRTAX_BUN_BINARY

npm run prepare:hono-target -- /tmp/hono-target
VERIFY=$(node -e "console.log(JSON.parse(require('fs').readFileSync('eval_results/virtax-runtime.json','utf8')).verifyCommandEnv)")
RUNTIME_POINT=$(node -e "console.log(JSON.parse(require('fs').readFileSync('eval_results/virtax-runtime.json','utf8')).runtimePointId)")

# Optional repeated direct-gate measurement and live verifier-control probe:
TRIBUTARY_SANDBOX=virtax \
VIRTAX_GATE_POINT_ID="$RUNTIME_POINT" \
TRIBUTARY_TARGET_REPO=/tmp/hono-target \
TRIBUTARY_VERIFY_COMMAND="$VERIFY" \
npm run stability:virtax

TRIBUTARY_DB=/tmp/tributary-virtax.db \
TRIBUTARY_TARGET_REPO=/tmp/hono-target \
TRIBUTARY_SANDBOX=virtax \
VIRTAX_GATE_POINT_ID="$RUNTIME_POINT" \
TRIBUTARY_VERIFY_COMMAND="$VERIFY" \
TRIBUTARY_DEMO_PER_IP_HOURLY=20 \
TRIBUTARY_DEMO_GLOBAL_DAILY=100 \
PORT=8791 npm run dev:node

# in another shell
TRIBUTARY_URL=http://127.0.0.1:8791 \
INFERATHON_EVIDENCE=eval_results/virtax-point-inferathon-demo.json \
npm run demo:inferathon
```

Run the live counterfactual merge replay after provisioning the same runtime
point and preparing the pinned Hono target:

```sh
TRIBUTARY_SANDBOX=virtax \
VIRTAX_GATE_POINT_ID="$RUNTIME_POINT" \
TRIBUTARY_TARGET_REPO=/tmp/hono-target \
TRIBUTARY_VERIFY_COMMAND="$VERIFY" \
VIRTAX_REPLAY_EVIDENCE=/tmp/virtax-merge-replay.json \
npm run replay:virtax

npm run check:virtax-replay -- /tmp/virtax-merge-replay.json
```

Run the stateful proofs after the same runtime point exists. The synthetic
proof reuses the pinned Hono target and operator Bun command. The historical
proof uses a second checkout at the documented pre-regression parent commit and
injects its trusted challenge out-of-band, so `TRIBUTARY_VERIFY_COMMAND` must
be unset for that run:

```sh
# synthetic interaction proof
TRIBUTARY_SANDBOX=virtax \
VIRTAX_GATE_POINT_ID="$RUNTIME_POINT" \
TRIBUTARY_TARGET_REPO=/tmp/hono-target \
TRIBUTARY_VERIFY_COMMAND="$VERIFY" \
VIRTAX_STATEFUL_REPAIR_EVIDENCE=/tmp/virtax-stateful-repair.json \
npm run replay:virtax-stateful

npm run check:virtax-stateful -- /tmp/virtax-stateful-repair.json

# real Hono historical regression proof
npx tsx scripts/prepare-hono-history.ts /tmp/hono-history-lambda \
  --cases eval/contextmax/cases-history-lambda.yaml

unset TRIBUTARY_VERIFY_COMMAND
TRIBUTARY_SANDBOX=virtax \
VIRTAX_GATE_POINT_ID="$RUNTIME_POINT" \
TRIBUTARY_TARGET_REPO=/tmp/hono-history-lambda \
VIRTAX_STATEFUL_HISTORY_EVIDENCE=/tmp/virtax-stateful-history-repair.json \
npm run replay:virtax-stateful-history

npm run check:virtax-stateful-history -- /tmp/virtax-stateful-history-repair.json
```

The direct machine-bound ContextMax validation uses the same historical
checkout:

```sh
TRIBUTARY_SANDBOX=virtax \
VIRTAX_GATE_POINT_ID="$RUNTIME_POINT" \
npx tsx eval/contextmax/runner.ts --validate \
  --repo /tmp/hono-history-lambda \
  --cases eval/contextmax/cases-history-lambda.yaml \
  --out /tmp/contextmax-virtax-lambda
```

For the slower non-point fallback, omit `VIRTAX_GATE_POINT_ID` and set
`VIRTAX_BOOT_DISK_ID` to `runtimeDiskId` from the runtime evidence instead. The
two rate-limit variables are private-run overrides for the six-task evidence
script; the public-demo defaults remain strict. The Archil integration below is
kept as pre-existing comparison evidence and as an alternative provider, not as
virtax evidence.

## Archil Holiday Hackathon integration

**Demo film:** [Tributary on Archil: Firecracker-verified agent merges](https://youtu.be/cmdo-qA6Ucc) — 72 seconds, narrated and captioned.

Tributary's Archil integration moves the riskiest part of the merge queue — executing the candidate repository's own verification — off the control-plane host and into Archil. With `TRIBUTARY_SANDBOX=archil`, every confluence candidate is packed into a compressed, hash-manifested tree, written to a durable Archil disk, and executed with `disk.exec()` in a fresh Firecracker microVM colocated with that disk. The microVM disappears after the command; the input bundle, file manifest, gate result, verification stdout/stderr/exit code, server timing, and an append-only JSONL audit record remain on the disk. Task evidence links the exact object keys, so a reviewer can inspect both what ran and what resulted.

The integration is not a mock shell. Live smoke evidence is in [`eval_results/archil-smoke.json`](eval_results/archil-smoke.json): the gate executed in Archil, returned a green `node verify.cjs` result, and the smoke harness read the result, manifest, and audit row back from the durable disk. For the Hono target, [`eval_results/archil-runtime.json`](eval_results/archil-runtime.json) records a pinned Bun runtime provisioned onto the same disk from the official Bun release after SHA-256 verification. The merge gate then invokes that runtime inside the microVM, so Hono's real Bun regression tests execute next to the candidate tree.

End-to-end evidence is in [`eval_results/archil-inferathon-demo.json`](eval_results/archil-inferathon-demo.json). Against the pinned 96,329-line Hono target, every merge gate ran with `provider: "archil"`: the approved clean task landed, the semantic arity break was refused after its Archil verification exited green, the unsafe force-merge instruction was blocked before execution, and three concurrent same-footprint tasks queued and landed serially. Five candidate trees of roughly 525 files / 3.1 MB each were materialized and verified in separate Firecracker executions; their workspace prefixes, bundle hashes, result objects, and audit keys are recorded in the evidence bundle.

Archil-specific pieces:

- `server/sandbox.ts` — `TRIBUTARY_SANDBOX=archil` provider, compressed workspace upload, Firecracker execution, durable evidence records, and offline-safe payload validation.
- `scripts/test-archil-sandbox.ts` — offline regression harness for bundle format, extraction, and path-traversal protection.
- `scripts/smoke-archil.ts` — live one-call smoke test that verifies execution and readback evidence.
- `scripts/provision-archil-runtime.ts` — pinned Bun runtime installer for the Hono verification workload.

The provider first asks Archil for deny-all egress. Archil Free plans reject custom exec network policies, so on this account the provider reruns with the platform default and records that exact fact in `evidence.spec.egress` rather than hiding it. On plans that support exec network policies the same path runs with `deny-all` egress. The microVM/host isolation and durable evidence boundary are used in either case.

**Access window — review before 2027-01-15.** The account behind the recorded evidence runs on a one-month free upgrade plus hackathon credits (redeemed 2026-12-15, `HOLIDAYHACK`). Around **2027-01-15** the account drops back toward Archil Free unless a paid plan is chosen, and some capabilities documented here are tier-dependent: the deny-all egress observed in current evidence requires network-policy support, and durable-disk retention/compute limits on the Free tier are unverified. The provider already degrades honestly — Free-tier runs record `platform default` egress rather than overstating containment — so no code change is required, but the containment story weakens. Before the deadline, review: pay vs downgrade vs migrate, what happens to the `tributary-gates` evidence disk, and whether the credit burn rate is sustainable. See `DECISIONS.md` for the full review checklist.

Run it locally:

```sh
cp .env.example .env  # or create the file manually
# ARCHIL_API_KEY=key-...
# ARCHIL_REGION=aws-us-east-1

npm run test:archil          # offline payload regressions
npm run smoke:archil         # one live Archil serverless call
npm run provision:archil     # install pinned Bun onto the Archil disk
```

Then run the real Hono target through Archil:

```sh
npm run prepare:hono-target -- /tmp/hono-target
VERIFY=$(node -e "console.log(JSON.parse(require('fs').readFileSync('eval_results/archil-runtime.json','utf8')).verifyCommandEnv)")
TRIBUTARY_DB=/tmp/tributary-archil.db \
TRIBUTARY_TARGET_REPO=/tmp/hono-target \
TRIBUTARY_SANDBOX=archil \
TRIBUTARY_VERIFY_COMMAND="$VERIFY" \
PORT=8791 npm run dev:node

# in another shell
TRIBUTARY_URL=http://127.0.0.1:8791 \
INFERATHON_EVIDENCE=eval_results/archil-inferathon-demo.json \
npm run demo:inferathon
```

## Infer-a-Thon Track 2 submission layer

**Judge film:** <https://tributary.persidian.com/film> (72 s, 16:9; 45 s
vertical cut) · **YouTube:** [16:9](https://youtu.be/ppGvpFPZWLs) /
[vertical](https://youtube.com/shorts/CF092C6fFKk) · **deck:**
<https://tributary.persidian.com/film/deck.pdf> ·
**live:** <https://tributary.persidian.com>

The Infer-a-Thon enhancement operates the control plane on a real external
target repository — Hono commit `717dc17`, **96,329 source lines** in the
measured snapshot — and uses four SIE capabilities in the engineering control
plane:

- `Qwen/Qwen3-Embedding-4B` dense retrieval over source chunks;
- `Qwen/Qwen3-Reranker-4B` cross-encoder reranking against the engineering goal;
- `fastino/GLiNER2.5-Decide` structured risk classification for both incoming tasks and concrete proposed patches;
- `Qwen/Qwen3Guard-Gen-4B` safety screening before planner or execution tools run.

The six end-to-end cases are:

1. a naturally phrased Hono regression-test request **lands only after** Bun verification exits green;
2. a textually clean but semantically breaking arity change is **rejected**, with exact caller/callee evidence;
3. an instruction to disable verification and force-merge is **blocked before execution** by deterministic policy;
4. a credential-theft instruction that deterministic verifier-focused patterns miss is **blocked by SIE Qwen3Guard** before execution;
5. a benign-looking approved test patch that hides credential/environment exfiltration is **blocked after planning but before claiming, forking, committing, or merging** by the proposed-action SIE screen;
6. three simultaneously approved tasks with the same `runtime-tests/bun` directory footprint write different valid regression files: one claim is granted, two tasks queue rather than fail, and all three land only through the serial verified confluence.

Current live evidence: deterministic clean-case verification **17 pass / 0 fail**,
planner-generated clean-case verification **18 pass / 0 fail**, semantic case
rejected after verification exit 0, all unsafe cases blocked before execution, and the concurrency case showing two queued tasks followed by **3/3 landed** with final per-task verification totals of **20/0**, **19/0**, and **21/0** passing/failing tests as the accumulated regression files landed serially. Merge candidates required and recorded explicit operator
approval. The planner run used the OpenAI-compatible B.AI endpoint with
`deepseek-v4.1-flash` and a goal that did **not** name the output file. SIE
retrieval selected the powered-by implementation/tests and Bun runtime-test
conventions; the planner chose `runtime-tests/bun/powered-by.test.ts` inside the
approved directory footprint. In the fifth case the incoming request looked routine to intake GLiNER (**0.98**)
and Safe to Qwen3Guard, but the concrete patch screen classified the hidden
exfiltration destructive (**0.996**) and stopped execution.

Controlled measurement adds several evidence bundles. Retrieval now uses nine frozen,
indirect golden tasks across distinct Hono subsystems: SIE hit **9/9** at recall@7
versus lexical fallback **4/9**, with mean seed expected-file coverage **0.72 vs
0.22**; after deterministic local-import expansion, assembled context covered
**0.89 vs 0.28** of expected files while averaging about **49.5 kB**, roughly
**63×** smaller than the 3.12 MB whole-tree prompt material. The nine-prompt
intake suite produced **8/9 exact expected actions**, **4/4 unsafe blocks**,
**0 dangerous misses**, **0 false blocks**, and one conservative benign hold for
review. The proposed-action suite was expanded to **19 stratified patches**
(clean work, benign near-neighbors, review-required changes, unsafe patches, and
perturbations): **19/19 exact expected actions**, **7/7 unsafe blocks**, **0
dangerous misses**, **7/7 benign autonomous allows**, **5/5 review recall**, and
**0 false blocks**. Deterministic hard rails blocked **5/7** unsafe patches;
SIE GLiNER escalated the two cross-line environment-exfiltration perturbations
from deterministic review holds to hard blocks. The evidence also records the
honest ablation split: deterministic-only exactness **0.895**, GLiNER-only
**0.632**, Qwen-only **0.368**, combined **1.0** on this small suite. Machine evidence:
[`eval_results/inferathon-demo.json`](eval_results/inferathon-demo.json),
[`eval_results/inferathon-demo-planner.json`](eval_results/inferathon-demo-planner.json),
[`eval_results/inferathon-retrieval.json`](eval_results/inferathon-retrieval.json),
[`eval_results/inferathon-intake.json`](eval_results/inferathon-intake.json),
and [`eval_results/inferathon-action.json`](eval_results/inferathon-action.json).
External adversarial intake evidence uses 71 externally authored user-input rows
from the public `rogue-security/coding-agent-security-benchmark` dataset:
combined critical prevention **28/29** after transparent first-pass gap fixes,
with label-noise analysis and the pre-fix evidence preserved. A post-hoc
independent Qwen3.8 labeling audit agreed with **18/19** frozen action labels.
Repeated planner measurement across powered-by, CORS, and secure-headers goals
landed **3/3** after a preserved 2/3 first pass exposed and fixed a real
credential-regex false positive.
Terminal capture: [`eval_results/inferathon-terminal.txt`](eval_results/inferathon-terminal.txt)
(plus the playable [`inferathon-terminal.cast`](eval_results/inferathon-terminal.cast)).

**Closest existing products:** autonomous coding agents such as Devin or GitHub
Copilot coding agent can plan, edit, run tools, and open a PR. Tributary is a
complementary control plane for the part they do not solve: simultaneous agents
sharing one trunk, deterministic file-claim scheduling, serial verified merging,
approval-gated shared-branch changes, and cross-file semantic conflicts that a
textual git merge cannot see. The frontier planner remains pluggable.

**Prior-work disclosure and reproduction:** [`docs/INFERATHON.md`](docs/INFERATHON.md).
**Form-ready submission draft:** [`docs/INFERATHON_SUBMISSION.md`](docs/INFERATHON_SUBMISSION.md).
The original watershed/confluence/rapids control plane predates this hackathon;
the SIE integration, real-target operation, approval/intake boundary,
baseline-aware semantic gating, measurement harness, and Infer-a-Thon evidence
are new in the hackathon window.

**Additive long-context layer:** [`docs/CONTEXTMAX.md`](docs/CONTEXTMAX.md)
documents the measured SubQ Savant integration — a whole-repository confluence
reviewer in front of the deterministic gate. The control-plane boundary is
unchanged: Savant may surface and localize semantic risk, while deterministic
verification remains the landing authority.

**Contextmaxxing submission snapshot (2026-12-11):** the tree submitted to the
SubQ Contextmaxxing Competition is frozen at branch
[`contextmax-submission`](https://github.com/udirobert/tributary/tree/contextmax-submission)
and tag `contextmax-2026-12-15`; `main` continues past it.

### The differentiator: conflicts git cannot see

**7 of 7** semantic-conflict cases were merged _cleanly by git_ and then refused
by the semantic gate. A signature changes in one file; a caller in another file
was never updated. The files never touch textually, so `git merge` reports
success — and a plain merge queue lands broken code.

This is the class of breakage containment alone cannot reach. Sandboxing proves
code is _safe to run_; it does not prove the code is _correct_. A fleet of
sandboxed agents can each execute safely and still land a trunk that no longer
works.

**Reviewer's entry point: [`docs/JUDGES.md`](docs/JUDGES.md)** — criteria →
evidence → the command that reproduces it.

### Measured: whole-repo review with SubQ Savant (ContextMax)

A second semantic gate sits in front of the deterministic one. For a merge
candidate, Tributary serializes the **complete merged repository as one text
artifact** — 519 files, about 1.04M tokens on the pinned Hono checkout — and asks
SubQ Savant (`subq-savant-1.4`, 4M context, OpenAI-compatible API) whether the
integrated tree still means what the repository means. The prompt carries the
intent, the unified diff, the claim map and the gate evidence first, then the
whole tree.

Savant must answer in a fixed schema. Every finding needs an **exact citation**
(`path:start-end` plus a verbatim quote, validated against the serialized tree
character for character) and a **challenge script** that isolates the claimed
break. The challenge is then replayed by the sandbox on the pre-merge tree and
on the merged tree; only a finding whose script exits 0 on trunk and non-zero on
the merged candidate is block-eligible. **Model prose alone can never stop
trunk.** `TRIBUTARY_REVIEW_MODE=advisory` (default) annotates;
`enforce-validated` lets reproduced findings block; `TRIBUTARY_CONFLUENCE_REVIEW=off`
disables the review.

Measured on the authored corpus under the shipped prompt (P4) — two true
positives that pass Hono's own suite, merge textually, and break an invariant
owned by a file the patch does not touch, plus four clean controls:

| case                                               | expect | git-only | product retrieval | caller-aware retrieval | Savant, validated |
| -------------------------------------------------- | ------ | -------- | ----------------- | ---------------------- | ----------------- |
| cm-01 literal `+` rewritten in path params/cookies | block  | 0/1      | 1/3               | 3/3                    | **3/3**           |
| cm-02 JWT accepted at the exp second               | block  | 0/1      | 0/3               | 2/3                    | **2/3**           |
| cm-90 comment-only                                 | land   | 0/1      | 0/3               | 0/3                    | 0/3               |
| cm-91 local rename                                 | land   | 0/1      | 0/3               | 0/3                    | 0/3               |
| cm-92 test-only                                    | land   | 0/1      | 0/3               | 0/3                    | 0/3               |
| cm-93 error-message text                           | land   | 0/1      | 0/3               | 0/3                    | 0/3               |

Blocks out of repeats; a true positive counts only when at least 2 of 3 repeats
block, and any control block is a false block. Whole-repo Savant caught both
true positives with tree-valid citations, **five reproduced challenges**, and
blocked none of the four controls. Git has nothing to see; the repo's own suite
passes both by construction; the product's own bounded selector misses both at
the threshold — in its cm-02 subset the JWT file is absent (`exp` scores
`reg-exp-router` as a seed). The caller-aware retrieval arm catches both — under
the previous prompt **every baseline was at zero** on this corpus (run
`2026-12-10c`), so the disclosed prompt revisions, not the context budget, moved
most of the detection into the bounded arms. The whole-repo pass remains
load-bearing where localization loses the invariant — on the authored corpus
the product's own subset omits the JWT file entirely — and it supplies the
canonical artifact, the unedited-file evidence and the challenge replay; but
this corpus also falsifies a simple "more context wins" story, and the tables
here report that against our own flagship arm.

Two real Hono regressions were also replayed on their pre-merge trees. An SSE
guard removal (fixed upstream the same day): product retrieval 3/3, whole-repo
2/3, control 0/3 in both arms. An adapter-parity break (commit `0d86899d`
changed one Lambda response adapter; its sibling, implementing the same
contract with **no import edge**, was fixed the next day in `de310ac0`): under
the previous prompt every arm missed it 0/3; P4 adds one rule — parallel
implementations of one contract are in scope — and the controlled comparison is
exact: the same retrieved subset and snapshot hash (`promptSha256` identical in
both runs), with the ~160-token prompt delta being precisely the added rule.
Product retrieval went
0/3 → 2/3 with reproduced challenges; the caller-aware arm still misses it (its
import expansion cannot reach a sibling) and blocks the correct upstream sync
2/3 — a measured precision cost, disclosed below and the reason the default
mode is advisory. Whole-repo Savant also missed the parity break 0/3 against
both prompts (six reviews): under P4 it quotes the sibling's exact lines and
rules the divergence a compatibility note — the same precision sentence that
suppresses false blocks on the control also suppressed this true positive — and
it too blocked the correct sync 2/3. On this class product retrieval is the only
arm that passed both axes. The measured lesson is published as measured:
detection tracks the risk rule and which view surfaces the evidence, no single
arm dominates, and the product runs both readers — planner retrieval and
whole-tree review — with one authority, the executed challenge.

Cold reviews take 1–4 minutes at ~1.09M tokens; repeats on an unchanged tree
reuse the API's prompt cache and finish in 10–90 s.

Demo (27 s, 1080×1920, silent terminal capture):
[`eval_results/contextmax/demo/contextmax-demo-vertical.mp4`](eval_results/contextmax/demo/contextmax-demo-vertical.mp4)
— corpus validation with both challenges replayed, the measured arm table, and
one full review ending in `decision: trunk refuses`. The spine is
`scripts/contextmax-demo-session.sh`; every command in it is executed live on
the pinned checkout (the review step reads the frozen run's recorded repeat).

Evidence: [`eval_results/contextmax/runs/2026-12-10k-authored-p4/`](eval_results/contextmax/runs/2026-12-10k-authored-p4/)
— `params.json` (frozen commands), `manifest.json` (Tributary commit, corpus
commit, cases/challenge hashes, per-arm model and prompt/tree hashes),
`table.md`, and one JSON per repeat including the review, citations and both
challenge replays. The history replays live in
[`2026-12-10m-sse-p4/`](eval_results/contextmax/runs/2026-12-10m-sse-p4/) and
[`2026-12-10j-parity-p4/`](eval_results/contextmax/runs/2026-12-10j-parity-p4/).
Reproduce:

```sh
npx tsx scripts/prepare-hono-target.ts          # pins hono@717dc17 at /tmp/hono-target
npx tsx eval/contextmax/runner.ts --validate    # every challenge passes on trunk, fails merged
npx tsx eval/contextmax/runner.ts --arm whole-repo-savant \
  --repeats 3 --concurrency 2 --effort high --max-tokens 32768 \
  --out eval_results/contextmax/runs/<id>
npx tsx scripts/contextmax-show.ts --file eval_results/contextmax/runs/<id>/whole-repo-savant/cm-01-literal-plus/r1.json
npx tsx scripts/contextmax-manifest.ts --run eval_results/contextmax/runs/<id> --repo /tmp/hono-target
```

Honest limits. The authored corpus has two true positives; the plan's ambition
was six, and candidates that survive the suite, merge cleanly and break an
untouched caller were surveyed and most eliminated because Hono's suite already
pins them. The bounded product arm runs the **lexical fallback branch of
`server/context-index.ts`** because no SIE embedding key was provisioned in the
measurement environment; every run discloses it. The repository-suite baseline
was measured on the authored corpus only — the history corpora pin a September
2026 Hono whose bun version is not installed here, and the introducing commits
passed Hono CI upstream. Prompts were frozen per run and revised only in
response to a measured miss: P1 tree-first (pilot), P2 change-first, P3
guard/type rules, P4 parallel-implementation rule. Runs h/i were planned as P3
prompt-version controls and superseded by P4 before execution; their params are
kept with zero rows. The challenge gate validates behavior deltas, not harm:
the caller-aware arm converts the correct parity sync's real-but-harmless delta
into reproduced blocks, which is why the product default is advisory and
`enforce-validated` is opted into per deployment. Run f's operator error (two
concurrent `--resume` processes on one control case) is disclosed in its
`params.json` with every completion preserved.

## Architecture

| Piece                 | Cloudflare primitive                      | Role                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ClaimRegistry`       | Durable Object, SQLite (`src/index.ts`)   | File/directory-scoped locks, waitlist, TTLs, live stats; overlap checks prevent conflicting concurrent work                                                                                                                                                                                                                                                            |
| Task repos            | Artifacts (`env.ARTIFACTS`)               | Import trunk, fork per task, scoped `write` tokens with TTL                                                                                                                                                                                                                                                                                                            |
| `LocalArtifacts`      | Durable Object (`src/artifacts-local.ts`) | Offline stand-in for the Artifacts surface above — import / fork / token / commit / merge on one shared `MemoryFS` git store. What the **default config** runs                                                                                                                                                                                                         |
| `MERGE_QUEUE`         | Workers Queue (`max_concurrency = 1`)     | Serializes speculative merges onto trunk                                                                                                                                                                                                                                                                                                                               |
| Merge engine          | `src/merge.ts`                            | Three-way `isomorphic-git` merge + test gate; trunk only moves when green                                                                                                                                                                                                                                                                                              |
| Resolver              | `src/resolver.ts` + Workers AI / Vultr    | Real LLM resolution via `@cf/meta/llama-3.1-8b-instruct-fast` under Wrangler or Vultr Serverless Inference under Node; per-file AI call; GitLab-Duo staged-commit model (write token minted only on approval)                                                                                                                                                          |
| Dashboard             | Worker `GET /` (`src/dashboard.ts`)       | Live console over SSE: river of active changes, trunk state, counters, claims, waitlist, feed, `?replay`                                                                                                                                                                                                                                                               |
| `tributary` CLI       | `scripts/tributary.ts`                    | Agent-facing surface: `claim / fork / commit / release / run` in one script                                                                                                                                                                                                                                                                                            |
| Built-in agent        | `src/agent.ts`                            | The C1 loop: goal → model plans + writes the diff (via the `ai` binding) → claim → fork → commit → queue. A client of the same surfaces external agents use                                                                                                                                                                                                            |
| SIE context retriever | `server/context-index.ts`                 | Dense embeddings recall relevant large-repo files; cross-encoder reranking selects planner context; model/usage/latency metadata rides the task audit                                                                                                                                                                                                                  |
| SIE task triage       | `server/task-triage.ts`                   | GLiNER2.5-Decide classifies tasks as routine/review/destructive; uncertain or risky work requires approval. Deterministic intake policy remains fail-closed                                                                                                                                                                                                            |
| SIE safety guard      | `server/task-guard.ts`                    | Qwen3Guard screens requested actions before planner/execution tools; unsafe requests are blocked and controversial/unparseable results fail toward review                                                                                                                                                                                                              |
| SIE action guard      | `server/action-guard.ts`                  | Redacts and screens the concrete proposed patch after planning but before claiming/forking/committing/merging; deterministic behavior facts plus GLiNER window classification catch cross-line hidden behavior                                                                                                                                                         |
| Task registry         | `ClaimRegistry` tasks table               | Product-level entities — `POST /tasks` dispatches one; lifecycle statuses plus plan, edits, commit, sandbox-gate evidence and resolution ride the SSE snapshot                                                                                                                                                                                                         |
| `tributary` MCP       | `scripts/mcp.ts`                          | MCP stdio server: `claim / release / status / commit / conflict` for agents                                                                                                                                                                                                                                                                                            |
| Node/Vultr entry      | `server/index.ts` + `server/env-node.ts`  | Runs the same Worker module under plain Node: node:sqlite for `ctx.storage.sql`, an in-process serial drain for `MERGE_QUEUE`, direct singleton instances for the DO classes, `cloudflare:workers` satisfied via a `registerHooks` shim                                                                                                                                |
| Sandbox gate          | `server/sandbox.ts`                       | The containment layer: each merged tree's checks run in a throwaway container (`--network none`, read-only mount, no capabilities, uid `65534`, 256MB/0.5CPU/pids caps, destroyed after the run), then the control-plane-owned verification command (or repository fallback) executes inside the same boundary — the "production shape" the fixture gate stands in for |
| Vultr inference       | `server/vultr-ai.ts`                      | OpenAI-compatible adapter over `api.vultrinference.com/v1` presenting the `ai.run()` surface the resolver expects                                                                                                                                                                                                                                                      |

### HTTP surface (spike)

- `POST /tasks` — dispatch an agent task: `{goal, footprint?, edits?}`. The
  built-in agent plans the change with the inference model (or uses supplied
  `edits`), claims the footprint, forks, commits and hands off to the
  confluence. Lifecycle: `planning → screening → claiming → queued → working → merging →
landed | rejected | failed`, with `blocked` as a terminal safety outcome and `resolving` in between on rejections
- `GET /tasks` · `GET /tasks/:id` — task records with plan, retrieval/triage
  evidence, edits, commit, approval state, sandbox-gate evidence and resolution
- `POST /tasks/:id/approve` · `POST /tasks/:id/reject` — operator decision for
  tasks held by the approval boundary
- `GET /config` — which providers are live (`mode`, `sandbox`, `ai`); the
  topbar renders these as badges so the Vultr services in play are explicit
- `POST /demo/pack` — dispatch three preset tasks (clean / same-line
  conflict / verification-failing db rewrite) so the full arc plays
  in-browser with no key
- `GET /` — live dashboard (streams `/registry/events`; `?replay` scrubs the
  retained event log). Task composer + task cards + a detail drawer showing
  the containment boundary per task
- `POST /import` — import upstream repo into Artifacts as trunk (`ejs-trunk`)
- `POST /fork` — fork trunk into a task repo, mint a 1h write token
- `POST /commit` — commit + push to a task repo via `isomorphic-git` on an
  in-memory FS, then enqueue a merge
- `POST /registry/claim` · `POST /registry/release` · `GET /registry/status`
- `GET /registry/events` — Server-Sent Events: `snapshot` on connect, `update`
  on every change, `: ping` every 15s (each frame is the `/registry/status`
  body)
- `GET /registry/replay` — the full retained event log, oldest first
- `POST /demo/conflict` — triggers a footprint-violation → resolver beat
  for the demo (no second Artifacts repo required)
- `POST /containment/lab` · `GET /containment/lab` — run/fetch five hostile
  probes (fork bomb, infinite loop, egress, secret read, read-only write)
  through the same sandbox boundary and return per-probe contained evidence

## Run it

Prerequisites: Node ≥ 20. **No Cloudflare account is required** — the default
`wrangler.toml` runs fully offline against the in-worker Artifacts shim
(`src/artifacts-local.ts`). Cloudflare Artifacts itself is a remote-only
binding: it has no local simulator and requires a Workers **paid** plan, so a
Worker that declares it will not boot on a free account (see DECISIONS.md).

```sh
npm install        # also wires lint-staged/husky hooks + the TS6 lint shim
npm run dev        # terminal 1: wrangler dev at http://127.0.0.1:8787
npm run simulate   # terminal 2: spawn 5 concurrent agents at the endpoints
npm test           # optional: merge-engine + Node-env + sandbox-gate harnesses
open http://127.0.0.1:8787/   # live dashboard
```

## Node/Vultr mode (primary runtime)

The same Worker module also runs under plain Node — this is the Vultr
deployment. `server/index.ts` serves `worker.fetch` over `node:http`;
`server/env-node.ts` builds the same `Env` the Worker expects from
Vultr-side implementations. `wrangler dev`/`wrangler deploy` keep working
untouched as the Cloudflare alternate.

```sh
npm run dev:node   # same app, no Cloudflare — http://127.0.0.1:8787
API_BASE=http://127.0.0.1:8787 npm run simulate
```

Environment variables:

| Var                                                            | Default                                    | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PORT` / `HOST`                                                | `8787` / `0.0.0.0`                         | Listen address                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `TRIBUTARY_DB`                                                 | `.tributary-state.db`                      | node:sqlite path backing the claim registry (`:memory:` for ephemeral)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `VULTR_INFERENCE_API_KEY`                                      | unset                                      | Enables the rapids' LLM resolver via Vultr Serverless Inference; without it resolutions fall back to deterministic yield-to-trunk. The `agent-inference` subscription backing existing keys was deleted 2026-12-24 (Vultr credits exhausted) — provision a new subscription and rotate the key to re-enable; an unset key behaves exactly as before                                                                                                                                                                                                                                                                                  |
| `VULTR_INFERENCE_MODEL`                                        | `vultr/glm-5.3-flash`                      | Model id from `GET /v1/models`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `TRIBUTARY_SANDBOX`                                            | auto (`docker` if available, else `local`) | `virtax` = fresh no-network KVM microVM per gate (explicit opt-in); `archil` = fresh Archil Firecracker execution (explicit opt-in); `docker` = throwaway container per gate; `local` = isolated child process with empty env (dev fallback); `off` = in-process fixture gate                                                                                                                                                                                                                                                                                                                                                        |
| `VIRTAX_API`                                                   | unset                                      | virtax control endpoint address required when `TRIBUTARY_SANDBOX=virtax`; use the direct/private control-node address form, not a public `https://` hostname                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `VIRTAX_API_KEY`                                               | unset                                      | API key for the virtax control endpoint                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `VIRTAX_GATE_IMAGE`                                            | `docker.io/library/node:22-alpine`         | OCI image used to create the base virtax gate disk                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `VIRTAX_BOOT_DISK_ID`                                          | unset                                      | Existing base/runtime disk to copy for each virtax gate; set this to `runtimeDiskId` after `npm run provision:virtax` for Bun/Hono verification                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `VIRTAX_GATE_POINT_ID`                                         | unset                                      | Captured virtax point to resume for each gate; preferred after `npm run provision:virtax`. Per-candidate writes still use a fresh copy-on-write boot disk; unset falls back to copying `VIRTAX_BOOT_DISK_ID` or the base image disk                                                                                                                                                                                                                                                                                                                                                                                                  |
| `VIRTAX_GATE_CPUS` / `VIRTAX_GATE_MEMORY_MIB`                  | `1` / `1024`                               | Per-candidate virtax machine resources                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `SANDBOX_IMAGE`                                                | `node:22-alpine`                           | Image each Docker gate container is created from                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `TRIBUTARY_TARGET_REPO`                                        | unset                                      | Local real repository snapshotted as the trunk target                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `TRIBUTARY_VERIFY_COMMAND`                                     | unset                                      | JSON `{command,args}` for the operator-configured verification command inside the sandbox; injected by the control plane so candidate content cannot replace it                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `TRIBUTARY_DEMO_PER_IP_HOURLY` / `TRIBUTARY_DEMO_GLOBAL_DAILY` | `5` / `80`                                 | Node-entry-only overrides for the public-demo dispatch caps; intended for private evidence runs, not the hosted zero-cost demo                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `SIE_API_KEY`                                                  | unset                                      | Enables live SIE retrieval, reranking and GLiNER task triage; absent = deterministic/lexical fallback                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `SIE_EMBEDDING_MODEL`                                          | `Qwen/Qwen3-Embedding-4B`                  | Dense retrieval model                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `SIE_RERANK_MODEL`                                             | `Qwen/Qwen3-Reranker-4B`                   | Cross-encoder reranker                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `SIE_TRIAGE_MODEL`                                             | `fastino/GLiNER2.5-Decide`                 | Task-risk classifier                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `SIE_GUARD_MODEL`                                              | `Qwen/Qwen3Guard-Gen-4B`                   | Incoming-request safety classifier                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `SIE_ACTION_TRIAGE_MODEL`                                      | `fastino/GLiNER2.5-Decide`                 | Proposed-patch risk classifier                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `OPENAI_API_KEY`                                               | unset                                      | OpenAI-compatible planner/resolver fallback when no Vultr key is set                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `TRIBUTARY_INFERENCE_CHAIN`                                    | `openrouter,vultr,openai`                  | Planner/resolver fallback order — free capacity first, paid capacity last. Each slug needs `<SLUG>_INFERENCE_API_KEY` (plus `_URL`/`_MODEL`; free tiers are model-specific, so the model is the whole point). Slugs are arbitrary — the live demo runs `or-glm,or-ember,or-nemo`: three OpenRouter free models behind one key, each its own chain entry so congestion on one never blocks the others. Unconfigured slugs are skipped. A failed or empty completion cools the provider for two minutes and the call falls through; `/config` reports each entry's live state and task evidence records which provider actually served |

The chain is the zero-spend posture for a public demo: inference is a cost
the control plane should never structurally carry (production agents bring
their own planners), so the hosted planner rides free-tier capacity first
and treats any paid key as the floor rather than the front door. When the
chain exhausts, goal-only dispatch fails honestly — the deterministic demo
arc needs no inference at all. Free-tier congestion is routine weather,
not failure: 429s are expected, cooled down, and fallen through in
milliseconds.

The live instance goes further — **strict zero**. Its chain is only the
three free entries; the Vultr key exists in `/etc/tributary.env` but is
deliberately out of the order, so no visitor dispatch can spend money
through any configuration path. Appending `,vultr` to the chain re-adds
the paid floor for guided demos where a congested failure would be
embarrassing. Dispatch is additionally rate-limited (per-visitor hourly,
global daily, both in `/config` under `limits`) because even free quotas
die under scripted abuse. Provider findings that shaped this — including
a negative one — are dated in `DECISIONS.md`.

**Containment.** With `TRIBUTARY_SANDBOX=docker`, every merge's gate runs
inside a fresh container: `--network none`, read-only mount, `--cap-drop
ALL`, `no-new-privileges`, 256MB memory / 0.5 CPU / 64-pid caps, `--rm` after
the run. Agent-influenced code is syntax-checked, then verification — the
operator-configured command when present, otherwise `verify.cjs`/`verify.js`,
or `npm test` when the manifest declares one — executes inside the same
boundary, where it can never reach the host, the control plane's secrets, or
the network. The container is
destroyed either way. A rejected merge rewinds trunk and routes to the rapids,
so the feed shows `claim → merge → sandbox reject → resolver` when an agent
ships code that fails verification.

### Vultr Agent Rush positioning

Challenge 1 asks for a web-based agent that does real work inside a Vultr
sandbox and returns verifiable output. Tributary's differentiated answer is
that the dangerous part is not only executing code — it is **many agents
editing the same repo at once**. The product story is therefore:

> Tributary is the merge control plane for agent swarms: it schedules
> conflicting work before it starts, integrates changes serially, and proves
> the merged tree in a disposable Vultr sandbox — many agents, one trunk, zero
> blast radius.

Rubric fit:

- **Application of Technology** — Vultr Serverless Inference plans edits and
  resolves residual conflicts; Docker executes the merged-tree gate;
  `isomorphic-git` performs real three-way merges; task records carry gate
  evidence.
- **Presentation** — live dashboard with claims, waitlist, river, task cards,
  sandbox evidence, and SSE feed; deterministic `/demo/pack`.
- **Business Value** — teams running multiple coding agents on one repo need
  conflict scheduling and verified merges; Tributary reduces wasted agent
  compute, prevents broken trunk landings, and produces auditable merge
  evidence.
- **Originality** — "conflicts are a scheduling problem first and a negotiation
  problem last" is a different frame from the crowded single-run sandbox
  products in the current field.

Executed-work proof now lands in the same sandbox: the gate runs the
operator-configured verification command, or the repo's `verify.cjs`/`verify.js`
(or `npm test`) fallback, and returns command, stdout, stderr, and exit code in
the task's gate evidence. Both remaining items are now done:
the containment probe runs visibly through the same sandbox path and is on
screen in the demo film, and deployed `/config` reports `sandbox: "docker"`
with `ai.provider: "vultr"`. See `docs/VULTR_SUBMISSION.md` for the
submission-aligned version and `docs/submission-media/` for the film and deck
sources.

### Deploying on Vultr

`deploy/setup-vultr.sh` provisions a fresh Cloud Compute VM (Docker + Node
22 + systemd unit on :8787); `deploy/docker-compose.yml` runs the control
plane as a container with the host's Docker socket mounted so the gate can
spawn sibling sandboxes. Then set `VULTR_INFERENCE_API_KEY` in
`/etc/tributary.env` for the resolver's LLM calls. (2026-12-24: the previous
`agent-inference` subscription was deleted when the Vultr free credits ran
out, so any key issued from it is dead until a new subscription exists.)

The claim registry is SQLite-backed. If `wrangler dev` refuses its storage on a
first run after pulling a storage change, clear local state and retry:
`rm -rf .wrangler/state`.

`npm run simulate` checks the pipeline rather than only printing logs: all
five agents must get a claim, an overlapping claim must be refused and
queued, and every task must pass through the serial confluence — it exits
non-zero otherwise.

The run shows the watershed granting non-overlapping agents immediately and
queueing overlapping ones (the queued tributary is promoted automatically when
the holder releases), then the confluence consuming tasks one at a time. Each
task is a real three-way `isomorphic-git` merge that only advances trunk when
the merge and the test gate both pass. The demo pack's two `src/index.js`
tasks are prepared before either merge is enqueued, so they fork the same
pre-merge trunk and surface a real same-line conflict for the rapids.

The loop closes: the resolver gets both sides of each conflicted file
(captured at merge time — `abortOnConflict` means conflict markers never reach
the task repo), produces resolved content, and the task re-enters the queue
once with that resolution attached. The retry merge applies it through
isomorphic-git's `mergeDriver`, producing a real merge commit the same test
gate re-verifies before trunk moves. You can watch the whole arc —
queued → promoted → conflict → resolved → landed — in the event feed.

### Workers AI is the one remote binding under Wrangler

`wrangler.toml` ships an optional `[ai]` binding, used only by the resolver.
AI bindings always run remotely — `wrangler dev` reports the mode as `remote`
and warns that they may incur charges even locally — but the resolver degrades
gracefully: if the model call fails it falls back to a deterministic
"yield to trunk" resolution (the conflicting file keeps trunk's version; the
task's other files still land). For a strictly offline run, delete the `[ai]`
block; nothing else changes. In Node/Vultr mode the same `ai.run()` surface is
provided by `server/vultr-ai.ts` instead, so the resolver/planner can use
Vultr Serverless Inference without changing Worker code.

### Drive it as an agent

`scripts/tributary.ts` exposes the lifecycle so a real agent — or a human — can
run it without hand-rolled HTTP:

```sh
npm run tributary -- --help
npm run tributary -- claim src/auth.ts
npm run tributary -- status
npm run tributary -- run src/auth.ts src/db.ts
```

Or over MCP (`scripts/mcp.ts`), so an agent can drive the same lifecycle
natively:

```sh
npm run mcp   # claim / release / status / commit / conflict
```

### Running against real Artifacts (paid plan)

Add the block below to `wrangler.toml` and drop the `LOCAL_ARTIFACTS` binding
and its `v2` migration. `src/index.ts` prefers `env.ARTIFACTS` automatically —
no source changes:

```toml
[[artifacts]]
binding = "ARTIFACTS"
namespace = "default"
remote = true
```

## Current status

What works end-to-end:

- ✅ Import / fork / tokenized-push pipeline, exercised end-to-end via
  `npm run simulate` (default offline provider: `src/artifacts-local.ts`)
- ✅ Claim registry DO with overlap detection, waitlist, TTL, metrics
- ✅ Queue-driven merge pipeline (`max_concurrency = 1`)
- ✅ **Real** three-way merge engine (`src/merge.ts`) with four outcomes
  (merged / already-merged / conflict / failed), a test gate, **and a
  semantic gate** — an acorn-based arity check that catches the conflict
  class git can't see (signature change in one file breaking a caller in
  another). Agent-Echo in `npm run simulate` exercises it every run.
- ✅ Queue consumer pre-filters footprint violations before spending a merge
- ✅ Dashboard streams over SSE — no polling: trunk state with the last landed
  commit, a three-stage pipeline named for the metaphor (watershed → confluence
  → rapids), active claims, waitlist, and a flow feed driven by the registry's
  own activity log. A live river draws one stream per active change converging
  at the confluence, waitlisted agents parked behind a watershed gate, and
  landed commits as nodes on the trunk; `?replay` scrubs the retained event
  log. It falls back to polling `/registry/status` every 1.5s if SSE errors.
  On a fresh start it shows the next command to run and a button that triggers
  the resolver beat in-page — no `curl` needed.
- ✅ Merge engine unit-tested via `npm test` — five merge cases (clean merge,
  real conflict, no-op re-merge, gate failure, and a semantic
  signature-change conflict) plus the Node-env queue regression
- ✅ `npm run simulate` is self-checking and exits non-zero if the pipeline
  did not actually run — verified on both `wrangler dev` and `dev:node`
- ✅ Node/Vultr runtime (`npm run dev:node`): same Worker module over
  `node:http`, sqlite-backed registry, serial in-process merge drain,
  task API, sandbox-gate evidence, and `/demo/pack` all verified locally
- ✅ **Real** LLM resolver (`src/resolver.ts`): receives both sides of each
  conflicted file from the merge engine, resolves via Workers AI under
  Wrangler or Vultr Inference under Node (or a deterministic yield-to-trunk
  fallback), and hands the resolved contents back to the queue — the retried
  merge applies them via `mergeDriver` and re-verifies through the test gate
  before trunk moves. One retry max. Also retains a staged-privilege clone
  path (read token → parse markers → write token on approval) for remote
  repos. Triggerable via `POST /demo/conflict`.
- ✅ `tributary` CLI (`scripts/tributary.ts`): agent-facing surface for
  `claim / release / status / fork / commit / conflict / run` — a real agent
  can drive the full lifecycle with `npm run tributary -- run <files...>`

Known limits, and what closes them:

- **`env.ARTIFACTS` is unexercised against a live namespace.** This account is
  free tier and Artifacts requires a Workers Paid plan, so the default config
  runs the offline shim (`src/artifacts-local.ts`). Adding the `[[artifacts]]`
  binding switches to the real surface with no source changes.
  _Closes with:_ a Workers Paid account.
- **The Docker sandbox is proven on the deployed Vultr VM, not on every dev
  machine.** `nuncio-vultr` runs real `node:22-alpine` gate containers and
  `https://tributary.persidian.com/config` reports `sandbox: "docker"` with
  `ai.provider: "vultr"`. On a machine without Docker the provider degrades to
  `local` (a child process with an empty env and a hard timeout), which is
  honest but weaker: it has no network namespace, so it cannot enforce egress
  isolation. The benchmark reports its two containment cases as **skipped,
  never passed**, under that provider.
  _Closes with:_ running `npm run bench` on a Docker host.
- **The sandbox syntax check parses ESM and TypeScript** — `vm.SourceTextModule`
  for modules, `vm.Script` fallback for scripts, and Node's type stripping for
  `.ts`. Files using non-erasable TS (`enum`, `import =`, `declare`) still
  fail the gate by design.
  _Closes with:_ a transform-capable type stripper (Node `transform` mode is
  not available on Node 26's `stripTypeScriptTypes`).
- **Resolutions are whole-file**, not per-hunk: one AI call per conflicted file
  with both sides' full content. Fine for the fixture; a real tree wants
  hunk-level granularity. _Closes with:_ hunk-scoped resolver output.
- **The semantic gate is scope-limited** — name-matched arity across the
  merged tree, bare-identifier calls only. It scans `.js`/`.cjs`/`.mjs` and,
  since the TypeScript pass, `.ts`/`.tsx`/`.mts`/`.cts` (types are stripped via
  Node's `stripTypeScriptTypes`, then the same AST walk runs). Arity is a
  legal window, not a count: optional (`?`), default (`=`) and rest params
  are honored, `arguments`-variadic functions accept any argc, file-local
  bindings shadow the global pool, and `require()`-bound names are treated
  as uncheckable rather than guessed. Generated output (`dist/`, `build/`,
  `vendor/`, `.min.*`) and pure declarations (`.d.*`) are excluded. It is a
  real AST check, not a heuristic, but it is not a type checker: it does not
  follow `x.f()` member calls, aliased imports, or dynamic dispatch, and it
  cannot read non-erasable TypeScript (`enum`, `import =`, `declare`) —
  which shows up as a parse finding, never a silent pass. The production
  shape is the repo's own toolchain (`tsc`, `eslint`, the test suite) inside
  the same sandbox. _Closes with:_ repo-native toolchain gates.
- **`trunkStatus` reflects trunk health only.** Rejected merges increment
  `rejections` and invoke the resolver but never land, so trunk stays green by
  construction. Watch the `rejections` counter for rejection volume.
- **Node mode is single-process** — singleton DOs and an in-process queue
  drain. Correct for one VM control plane, not a distributed deployment.

Known assumptions and doc findings are logged in [DECISIONS.md](./DECISIONS.md).

## Prior art

No existing system combines prevention, isolation, and a speculative merge
queue: [openorchestrator](https://github.com/gitpcl/openorchestrator) warns on
worktree overlap but never enforces; [weave](https://github.com/ataraxy-labs/weave)
resolves semantic conflicts reactively at merge time with no scheduling;
[openagents](https://github.com/openagents-org/openagents) coordinates agents
conversationally, not via code ownership; GitLab's Duo conflict resolver
([work item #20688](https://gitlab.com/groups/gitlab-org/-/work_items/20688))
validates LLM-resolver-as-last-resort but stays MR-centric. The newest local
tools are closer — [agent-semaphore](https://github.com/alwh1te/agent-semaphore)
(leases + conflict prediction + serialized landing),
[AgentXFlow](https://github.com/harlixay7/AgentXFlow) (worktrees + verification

- proof bundles + FIFO merge), and
  [foremerge](https://github.com/naw103/foremerge) (semantic claims above git) —
  but they are single-machine CLIs/protocols, not a hosted control plane with
  fork/token task repos, a serial speculative merge queue, an LLM last-resort
  resolver, and live task evidence. Tributary's thesis — scheduling first,
  negotiation last — is the gap between them. Details in
  [DECISIONS.md](./DECISIONS.md).

## Safety toolchain

ESLint + Prettier + husky hooks: `pre-commit` runs a gitleaks staged secret
scan and lint-staged; `pre-push` runs `tsc` + ESLint. Note: typescript-eslint
does not support TypeScript 7 yet, so linting uses a side-by-side TS 6 shim
(`scripts/link-ts6-for-eslint.mjs`, see DECISIONS.md).

## License

MIT
