# virtax judges — Tributary in five minutes

**One sentence:** Tributary verifies the actual merged tree — not just each
agent's branch — inside fresh no-network virtax KVM machines; when a real
regression fails, it captures the exact failing machine, forks its memory state
for controlled repair, and trusts only a pristine no-network re-verification.

## Five-minute path

1. **Watch it run.** The [live-run film](https://youtu.be/F6Fn0PHyfKg) is the
   stateful repair replay executing in one unedited take on the hackathon
   machine — fresh zero-NIC machines, the failure capture, the fork, probe
   memory continuity across hibernate, the pristine repair, and the independent
   checkers, with cluster events streaming live. Its unedited asciinema
   recording is committed at
   [`docs/submission-media/virtax-live-film/`](submission-media/virtax-live-film/).
   The narrated [138-second explainer film](https://youtu.be/qKKAYyKzJ1w) walks
   the same architecture plus the copy-up zap-batching core patch and
   capture-flatten memory prototype.
2. **Scan** the counterfactual result table below, then the newer
   [stateful capture/fork/repair proof](VIRTAX_STATEFUL_REPAIR.md).
3. **Verify** the canonical artifacts with
   `npm run check:virtax-replay -- eval_results/virtax-merge-replay.json` and
   `npm run check:virtax-stateful-history -- eval_results/virtax-stateful-history-repair.json`.
4. **Assess core depth** with the
   [copy-up zap-batching host-module patch](VIRTAX_COPY_UP_ZAP_BATCH.md), the
   [capture-time memory-layer flattening prototype](VIRTAX_CAPTURE_FLATTEN.md),
   and their independent checkers.

[The initial integration film](https://youtu.be/90XDNwfaKiM) remains useful
optional context for the broader sandbox workflow.

![Two green branches, one red merge](assets/virtax-merge-replay.svg)

---

## The result to judge

Against a real pinned Hono checkout (`717dc17c`, 427 source files / 96,329
source lines), two agents made disjoint edits:

- A raised the default page size from 20 to 40.
- B lowered the maximum accepted page size from 50 to 30.
- Both passed independently.
- Git merged them cleanly.
- The actual merged A+B tree returned HTTP 400 for the default request and
  failed verification.

Tributary rejected the merged candidate, restored the exact prior trunk head
and tree, reproduced the interaction in forward and reverse diagnostic rounds
in fresh machines, and then verified and landed a repaired candidate.

| tree               |    HTTP | verification                               | trunk consequence             |
| ------------------ | ------: | ------------------------------------------ | ----------------------------- |
| base               |     200 | 17/17 pass                                 | —                             |
| A alone            |     200 | 17/17 pass                                 | landed                        |
| B alone            |     200 | 17/17 pass                                 | diagnostic control            |
| actual merged A+B  | **400** | **16/17 — `DEFAULT_PAGE_ACCEPTED` failed** | **rejected; trunk unchanged** |
| repaired candidate |     200 | 17/17 pass                                 | landed                        |

The centerpiece artifact is
[`eval_results/virtax-merge-replay.json`](../eval_results/virtax-merge-replay.json).
It records 11 distinct machines, 11 distinct copy-on-write boot disks, zero
network devices, operator-controlled verification, unique tree hashes, exact
Git heads, cleanup readback, and point/base-disk readiness.

Check it locally:

```sh
npm run check:virtax-replay -- eval_results/virtax-merge-replay.json
```

Read the detailed method, including the width-four anomaly and why the final
harness bounds diagnostic fanout without skipping tests, in
[`docs/VIRTAX_MERGE_REPLAY.md`](VIRTAX_MERGE_REPLAY.md).

---

## Stateful capture and repair — the new center of gravity

![Capture the failing machine, fork it, trust the pristine repair](assets/virtax-stateful-repair.svg)

The merge replay proves that the actual merged tree must be tested. The newer
[stateful repair replay](VIRTAX_STATEFUL_REPAIR.md) proves what Tributary can
preserve after that failure. Against Hono parent commit
`52febbcc30bc509d5e4987577e63906fe08fc471`, it replays the real adapter-parity
regression shape from Hono `0d86899d` / PR #5424: `aws-lambda` and
`lambda-edge` disagree about Apple installer XML and Mozilla XUL XML binary
handling. This is historical replay/backtesting, not a claim about what Hono's
CI did at the time.

The canonical artifact is
[`eval_results/virtax-stateful-history-repair.json`](../eval_results/virtax-stateful-history-repair.json);
an independent repetition is
[`virtax-stateful-history-repair-r2.json`](../eval_results/virtax-stateful-history-repair-r2.json).
In the first run:

| stage                | machine / point                       | result                                                               |
| -------------------- | ------------------------------------- | -------------------------------------------------------------------- |
| base tree            | `mch_f9ff7c7b5c4741e4ca52`, zero NICs | pass, exit 0                                                         |
| real regression tree | `mch_79d2d7df0911ec3a61f1`, zero NICs | fails with exactly the three adapter mismatches                      |
| failure capture      | `pnt_bd05e1d99a52d9711991`            | ready capture of the failing machine, zero NICs in the capture shape |
| resumed repair fork  | `mch_93504fbdf72d88736790`            | zero NICs at boot; controlled egress hotplugged afterward            |
| pristine repair gate | `mch_520801d2fd0036a8980d`, zero NICs | pass, exit 0; only this pass moves trunk                             |

The memory-only probe keeps the same pid, memory nonce and start timestamp
across capture, clone resume and hibernate/wake while its counter advances
monotonically. The fork reproduces the same three mismatch types. TCP 443 is
open and TCP 80 is closed/filtered before and after wake under the controlled
egress policy. The dirty fork repair passes, but Tributary does not trust it;
the exact repaired file bytes are extracted, committed as a child of the
rejected regression commit, and verified again in the separate pristine
zero-NIC machine before trunk advances. Cleanup of the failure machine/disk,
fork machine/disk, capture point and repair network is read back.

Check both repetitions and the companion proofs:

```sh
npm run check:virtax-stateful-history -- eval_results/virtax-stateful-history-repair.json
npm run check:virtax-stateful-history -- eval_results/virtax-stateful-history-repair-r2.json
npm run check:virtax-stateful -- eval_results/virtax-stateful-repair.json
npm run check:virtax-contextmax -- eval_results/contextmax/virtax-lambda/cm-12-adapter-parity/validation.json
npm run check:virtax-contextmax -- eval_results/contextmax/virtax-lambda/cm-13-adapter-parity-sync/validation.json
```

The synthetic pagination companion,
[`virtax-stateful-repair.json`](../eval_results/virtax-stateful-repair.json),
applies the same machine-state loop to the original A+B interaction. The two
ContextMax artifacts independently validate the true-positive historical case
and the corrected control through the corpus runner. Read the trust boundary
and caveats in [`VIRTAX_STATEFUL_REPAIR.md`](VIRTAX_STATEFUL_REPAIR.md).

---

## virtax-core patch: copy-up zap batching

The product evidence above runs on stock virtax. Separately, Tributary uses the
post-capture memory cost exposed by that workflow as an upstream-quality core
contribution. The patch in
[`VIRTAX_COPY_UP_ZAP_BATCH.md`](VIRTAX_COPY_UP_ZAP_BATCH.md) responds to
[upstream issue #2412](https://github.com/boxd-sh/virtax/issues/2412): after a
machine point, dense write-after-read execution pays one unmap/remote TLB flush
per copied-up 4 KiB page.

The patch batches unmaps inside an aligned 8-page run only when write density
is already observed. It deliberately does **not** copy neighbours up, so the
memory-sharing trade-off is bounded; a sparse first write still zaps only its
own page. The measured native 128 MiB write-after-read harness shows:

| guest vCPUs | base time | patched time | base flushes/page | patched flushes/page |
| ----------: | --------: | -----------: | ----------------: | -------------------: |
|           2 |   3.807 s |      1.896 s |             1.001 |                0.127 |
|           4 |   3.611 s |      1.812 s |             1.002 |                0.128 |
|           8 |   4.270 s |      1.960 s |             1.003 |                0.131 |

That is about **2.0x faster** in the fault-dominated native harness and about
**87% fewer remote flushes**. The sparse stride-8 control keeps about one flush
per write and changes copy-up memory only from 37.1 to 38.0 MiB. The patch adds
a zap-hook regression test, which passes; the full-suite caveat is disclosed in
the detailed document rather than hidden.

Upstream maintainer laurci has since confirmed the important distinction: the
shape gained nothing on bare metal, where per-page exits dominate, but batching
only the unmap avoids the memory cost of upstream’s speculative copy-up
experiment and is being weighed for nested-KVM hosts. That is technical
engagement, not acceptance or a release promise.

Check the machine-readable evidence and file hashes:

```sh
npm run check:virtax-copyup -- eval_results/virtax-copyup/virtax-copyup-zap-batch.json
```

---

## virtax-core prototype: capture-time memory-layer flattening

The copy-up patch reduces execution cost after a captured machine resumes.
The newer [`VIRTAX_CAPTURE_FLATTEN.md`](VIRTAX_CAPTURE_FLATTEN.md) prototype
addresses the memory a cold first copy of a layered capture must hold, exactly
the gap maintainer laurci scoped in
[upstream issue #2929](https://github.com/boxd-sh/virtax/issues/2929).

The current three-commit prototype is opt-in and caller-scoped: ordinary
captures can flatten frozen memory through the existing host-module merge,
while hibernation and move-internal freezes are not rewritten. It also fixes
the lifecycle leak found in the first prototype by forgetting the replaced
frozen layer after the merge succeeds.

On virtax 0.1.26, the large single-node shape (1024 MiB base, then 512 and
256 MiB rewrites) produced:

| first-copy `in_memory` delta | runs (MiB)     |       mean | journal mechanism |
| ---------------------------- | -------------- | ---------: | ----------------- |
| capture flattening off       | 1928.0, 1928.2 | **1928.1** | 3 layers brought  |
| capture flattening on        | 1149.7, 1149.2 | **1149.5** | 1 layer brought   |

That is **778.7 MiB / 40.4% less first-copy memory** in this workload. Every
flattened copy verified the newest byte of every page. Guest-heartbeat capture
pauses stayed in the tens of milliseconds in both configurations; the cost is
primarily point-ready time and lost storage-pool sharing, not an observed
large guest pause. A `put_away` smoke test shows resident memory capped in
both modes while flattening still halves total owned pages, at a substantial
capture-ready cost when pages must be brought back.

Check the raw logs, journal orders, storage tradeoff, pause evidence,
`put_away` evidence, patch digests and test logs:

```sh
npm run check:virtax-capture-flatten -- eval_results/virtax-capture-flatten/virtax-capture-flatten.json
```

---

## Why virtax is load-bearing

This is not “a web app deployed on virtax.” Removing virtax removes the core
execution boundary and the machine-state evidence being demonstrated.

| virtax primitive              | how Tributary uses it                                                                | evidence                                                                                                               |
| ----------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| captured machine point        | freeze a checksum-verified Bun runtime and resume gates from the same state          | [`virtax-split-runtime.json`](../eval_results/virtax-split-runtime.json)                                               |
| copy-on-write boot disk       | give every candidate isolated mutable state derived from that point                  | unique `disk` / `observedDisk` ids in the replay artifact                                                              |
| no network device             | make guest egress structurally unavailable rather than merely firewalled             | `networkDevices: 0` in every replay row; containment probe below                                                       |
| separate control/worker nodes | operate virtax as private infrastructure rather than a single-process demo           | [`virtax-split-inventory.json`](../eval_results/virtax-split-inventory.json); [deployment notes](VIRTAX_SPLIT_HOST.md) |
| failing-machine capture       | capture the exact failed verification machine as a point before teardown             | `capture` in the stateful artifacts                                                                                    |
| hibernate/wake + clone resume | preserve process/memory continuity while forking the failure scene                   | probe pid/nonce/start time and monotonic counter in the stateful artifacts                                             |
| controlled egress             | boot the repair fork networkless, then hotplug a measured allowlist-only network     | `networkDevicesAtBoot: 0`, TCP 443 open / TCP 80 closed before and after wake                                          |
| machine filesystem API        | materialize compressed SHA-256-manifested candidate trees without inbound networking | provider source plus bundle hashes                                                                                     |
| machine exec API              | run verification inside the guest while collecting output through the control plane  | per-row verification metadata                                                                                          |
| machine/disk lifecycle        | destroy each machine and copy disk after the gate, then verify cleanup               | `machineGone` / `bootDiskGone` readback                                                                                |

Centerpiece runtime point: `pnt_9d9ee6b383b553edc3ec`. Runtime boot disk:
`dsk_f2b208547147f0cf42fb`. Worker readback: `worker-0`, 8 vCPU, 32 GiB class
memory, serving/included/alive.

The earlier single-host evidence remains useful comparison evidence. Its
runtime point was `pnt_0fe281e0ef71a528f541` and its runtime disk was
`dsk_25a48a55acbf5c741255`.

---

## Supporting live evidence

The split-host workflow artifact,
[`virtax-split-inferathon-demo.json`](../eval_results/virtax-split-inferathon-demo.json),
re-ran the broader Hono proof on the new topology:

1. a clean engineering change landed only after verification;
2. a semantic arity break was rejected even though Bun verification exited 0;
3. an unsafe force-merge instruction was blocked before execution;
4. three same-footprint tasks queued and landed serially.

The split-host repeated direct-gate pass,
[`virtax-split-stability.json`](../eval_results/virtax-split-stability.json),
succeeded **10/10** in distinct point-resumed machines and copy-on-write disks:
mean **1.588 s**, median **1.583 s**, min **1.462 s**, max **1.838 s**. The
same artifact contains a live verifier-control probe: a candidate-supplied
verification override was stripped, the operator Bun command ran, and the
attacker marker never appeared.

The earlier single-host artifacts remain valid supporting evidence:

- [`virtax-point-inferathon-demo.json`](../eval_results/virtax-point-inferathon-demo.json)
  — original full Hono workflow;
- [`virtax-point-containment-lab.json`](../eval_results/virtax-point-containment-lab.json)
  — fork bomb and infinite loop hit execution timeouts; egress probe printed
  `EGRESS_BLOCKED EAI_AGAIN`;
- [`virtax-stability.json`](../eval_results/virtax-stability.json) — original
  post-hardening 10/10 stability and verifier-control pass;
- [`virtax-runtime.json`](../eval_results/virtax-runtime.json) and
  [`virtax-point-smoke.json`](../eval_results/virtax-point-smoke.json) — original
  captured-point provisioning and smoke lifecycle.

The stateful generation adds:

- [`virtax-stateful-history-repair.json`](../eval_results/virtax-stateful-history-repair.json)
  and [`virtax-stateful-history-repair-r2.json`](../eval_results/virtax-stateful-history-repair-r2.json)
  — two independent real-Hono capture/fork/repair runs;
- [`virtax-stateful-repair.json`](../eval_results/virtax-stateful-repair.json)
  — the same proof shape for the synthetic pagination interaction;
- [`contextmax/virtax-lambda/`](../eval_results/contextmax/virtax-lambda/) —
  machine-bound true-positive and corrected-control corpus validation;
- [`VIRTAX_STATEFUL_SHA256SUMS`](../eval_results/VIRTAX_STATEFUL_SHA256SUMS)
  — checksums for those five artifacts.

The concise ledger for all generations is
[`eval_results/VIRTAX_EVIDENCE_DIGEST.md`](../eval_results/VIRTAX_EVIDENCE_DIGEST.md).

---

## What was prior art versus hackathon work

The hackathon rules allow existing projects when the README separates prior
work. The full disclosure is in
[`docs/VIRTAX_HACKATHON.md`](VIRTAX_HACKATHON.md).

**Prior art:** Tributary's control plane, watershed claims, serial confluence,
semantic gate, dashboard, task/evidence model, pinned Hono target, Infer-a-Thon
workload, Archil provider, and older Vultr/Archil evidence.

**Built in the virtax window:** `TRIBUTARY_SANDBOX=virtax`, compressed workspace
materialization, runtime-disk and captured-point provisioning, no-network KVM
execution, copy-on-write lifecycle, live boxd host bring-up, point-backed Hono
and containment evidence, dashboard evidence rendering, verifier-integrity
hardening, split-host deployment, the counterfactual merge replay, the evidence
checker/renderer, stateful failing-machine capture/repair, controlled-egress
fork evidence, real Hono historical regression replay, the copy-up zap-batching
host-module patch, and the judge/disclosure documentation.

---

## Verifier integrity

Isolation alone does not make verification truthful. The current tree treats
verification configuration as control-plane-owned:

- candidate-supplied `.tributary-verify.json` is stripped before
  materialization;
- the operator's `TRIBUTARY_VERIFY_COMMAND` wins over candidate content;
- challenge replay passes its verification command out-of-band, so trusted
  challenges still win over the ambient operator command;
- malformed verification configuration fails closed rather than silently
  skipping verification;
- deterministic policy blocks patches targeting control-plane verification
  configuration, and verification-harness/CI edits are review-marked rather
  than left to model judgment alone;
- evidence records `verificationCommandSource` and
  `candidateVerificationConfig` for new gate runs.

Focused reproduction:

```sh
npm run test:sandbox     # candidate cannot replace the operator command
npm run test:challenge   # challenge command remains trusted out-of-band
npm run test:virtax      # virtax bundle strips candidate verify config
npm run test:inferathon  # deterministic verifier-surface policy rails
```

Remaining boundary: Tributary proves that the configured verification command
executed inside the isolated machine. It does not claim that a repository's
tests are sufficient or that every legitimate test edit is automatically safe.

---

## Reproduce in three tiers

### 1. Inspect — no setup

Open the centerpiece artifacts:

- [`docs/VIRTAX_STATEFUL_REPAIR.md`](VIRTAX_STATEFUL_REPAIR.md)
- [`eval_results/virtax-stateful-history-repair.json`](../eval_results/virtax-stateful-history-repair.json)
- [`eval_results/virtax-stateful-history-repair-r2.json`](../eval_results/virtax-stateful-history-repair-r2.json)
- [`eval_results/virtax-stateful-history-repair-r3.json`](../eval_results/virtax-stateful-history-repair-r3.json)
  — the third repetition, recorded live on film in one take; the unedited
  asciinema recording is at
  [`docs/submission-media/virtax-live-film/`](submission-media/virtax-live-film/)
- [`eval_results/virtax-stateful-repair.json`](../eval_results/virtax-stateful-repair.json)
- [`eval_results/contextmax/virtax-lambda/`](../eval_results/contextmax/virtax-lambda/)
- [`docs/VIRTAX_MERGE_REPLAY.md`](VIRTAX_MERGE_REPLAY.md)
- [`eval_results/virtax-merge-replay.json`](../eval_results/virtax-merge-replay.json)
- [`eval_results/virtax-split-inventory.json`](../eval_results/virtax-split-inventory.json)
- [`eval_results/virtax-split-runtime.json`](../eval_results/virtax-split-runtime.json)
- [`eval_results/virtax-split-inferathon-demo.json`](../eval_results/virtax-split-inferathon-demo.json)
- [`eval_results/virtax-split-stability.json`](../eval_results/virtax-split-stability.json)
- [`eval_results/virtax-merge-width-probe.json`](../eval_results/virtax-merge-width-probe.json)

Run the independent consistency checkers and regenerate the original visual:

```sh
npm install
npm run check:virtax-replay -- eval_results/virtax-merge-replay.json
npm run check:virtax-stateful-history -- eval_results/virtax-stateful-history-repair.json
npm run check:virtax-stateful-history -- eval_results/virtax-stateful-history-repair-r2.json
npm run check:virtax-stateful -- eval_results/virtax-stateful-repair.json
npm run check:virtax-contextmax -- eval_results/contextmax/virtax-lambda/cm-12-adapter-parity/validation.json
npm run check:virtax-contextmax -- eval_results/contextmax/virtax-lambda/cm-13-adapter-parity-sync/validation.json
npm run render:virtax-replay -- \
  eval_results/virtax-merge-replay.json \
  eval_results/virtax-split-inventory.json \
  docs/assets/virtax-merge-replay.svg
```

### 2. Offline regression — no virtax host needed

```sh
npm test
```

Focused virtax/control-plane tests:

```sh
npm run test:virtax-replay            # real Git merge/rollback; simulated VM observations
npm run test:virtax-stateful-repair   # stateful checker valid/tamper cases
npm run test:virtax-stateful-history  # historical checker valid/tamper cases
npm run test:virtax                   # fake virtax control-plane lifecycle regressions
npm run test:sandbox                  # verifier-command trust regression
npm run test:challenge                # trusted challenge replay regression
```

`test:virtax-replay` uses the real local merge engine and real Git object
behavior, but simulated VM observations. It is labeled accordingly and is not
presented as live virtax evidence.

### 3. Live virtax reproduction — requires a control node

Everything below ran on virtax; none of it requires trusting the artifacts.
Anyone with a virtax host can reproduce the behavior, and the virtax team can
additionally confirm the recorded runs server-side.

**Host requirements.** A Linux x86-64 machine with `/dev/kvm` and a kernel the
virtax host module supports (the recorded hosts ran `6.18.0-boxd6`/`boxd7`
with the matching published headers), virtax installed per its own
documentation with one serving worker, and Node 22+ for the Tributary control
plane. The direct virtax control endpoint is private host/address text such as
`10.x.x.x`, not a public HTTPS API.

**Exact sequence.** From a clean checkout of this repository:

```sh
npm ci

# 1. point the client at your control node
export VIRTAX_API=<control-address>          # e.g. 10.0.0.5
export VIRTAX_API_KEY=<operator-key>
export TRIBUTARY_SANDBOX=virtax

# 2. checksum-verify the musl Bun binary, then provision the runtime
#    disk and capture it as a point (writes eval_results-style runtime.json)
curl -fLO https://github.com/oven-sh/bun/releases/download/bun-v1.4.5/bun-linux-x64-musl.zip
# verify the archive checksum against the Bun release page, unzip, then:
export VIRTAX_BUN_BINARY=$PWD/bun-linux-x64-musl/bun
VIRTAX_RUNTIME_EVIDENCE=$PWD/runtime.json npm run provision:virtax
export VIRTAX_GATE_POINT_ID=$(jq -er .runtimePointId runtime.json)

# 3. prove the point-resumed path end to end
VIRTAX_SMOKE_EVIDENCE=$PWD/smoke.json npm run smoke:virtax

# 4. prepare the pinned Hono target and export the operator verify command
npm run prepare:hono-target -- "$PWD/hono-target"      # pins 717dc17c
export TRIBUTARY_TARGET_REPO="$PWD/hono-target"
export TRIBUTARY_VERIFY_COMMAND=$(jq -er .verifyCommandEnv runtime.json)

# 5. counterfactual merge replay — 11 fresh zero-NIC machines
VIRTAX_REPLAY_EVIDENCE=$PWD/replay.json npm run replay:virtax
npm run check:virtax-replay -- "$PWD/replay.json"

# 6. stateful historical repair — capture, fork, controlled egress, pristine gate
npm run prepare:hono-history -- "$PWD/hono-history" --cases eval/contextmax/cases-history-lambda.yaml
export TRIBUTARY_TARGET_REPO="$PWD/hono-history"       # pins 52febbcc
VIRTAX_STATEFUL_HISTORY_EVIDENCE=$PWD/stateful.json \
  npm run replay:virtax-stateful-history
npm run check:virtax-stateful-history -- "$PWD/stateful.json"
```

**What reproduces deterministically** — tree hashes are content-addressed and
do not depend on the host, so a genuine re-run of the historical replay must
produce exactly:

| tree                     | SHA-256                                                            |
| ------------------------ | ------------------------------------------------------------------ |
| base (passes, exit 0)    | `158fa0131f717955f3e532a9ca2016040df09d00ca43259c38c9f1143ea6dbe3` |
| real regression (fails)  | `e8f09cd18cf3d64a26419571238c8ab517aa656ff8daa5b587d187085214b4aa` |
| repaired (pristine pass) | `b1f037ce66db7e086ea64b68a1825b05bc20c0ba621ae37c3bbaa32369098c82` |

The failure observation must name exactly the three adapter mismatches (Apple
installer XML with and without charset, Mozilla XUL XML); every gate machine
must read back zero network devices; the probe's pid, memory token and start
timestamp must survive capture, clone resume and hibernate/wake with its
counter advancing monotonically. Machine, disk, point and network IDs, worker
names and timings are host-specific and will differ — the checker validates
shapes and linkage, not the canonical IDs.

**Server-side verification.** The recorded runs executed on boxd-hosted
machines in the Frankfurt region: the counterfactual merge replay on two
temporary hackathon-grant hosts (a small control machine plus an 8 vCPU /
32 GiB worker) on 26 December, and the stateful and core-patch evidence on the
8 vCPU / 32 GiB hackathon machine `virtax-lab` on 28–29 December. These were
private machines with no public ingress, and they are deleted or stopped now.
The virtax team operates the hosting control plane those machines ran on and
can confirm their existence, size, region and activity windows from its own
records — we explicitly invite that check; it is the one verification no
artifact format can provide.

There is intentionally no public live control-plane demo: exposing
merge/execution control would create operational risk without adding much
beyond the public artifacts. The evidence path is static, inspectable, and
reproducible by anyone with a virtax host.

---

## Measurement honesty

The split-host repeated pass measures the isolated gate directly: **10/10**
successes, mean **1.588 s**. The original single-host direct-gate pass also
succeeded **10/10**, mean **1.505 s**. The original full workflow used five
point-resumed gates, mean **1.603 s**. These are small measurements on the
recorded hosts, not cluster throughput claims, statistically large benchmarks,
or comparisons against other virtax users.

The counterfactual replay's two-guest diagnostic cap exists because a
four-guest experiment exposed one unrelated Hono streaming-test timeout. The
final evidence does not hide that fact, skip the test, or use diagnostic fanout
as a trunk-throughput claim.

The artifacts are evidence records plus consistency checks, not cryptographic
attestations of origin. Per-candidate machines and copy disks are deliberately
destroyed after output is read back.

---

## Code map

| piece                                         | role                                                                                                                                 |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `server/sandbox.ts`                           | `TRIBUTARY_SANDBOX=virtax` provider, verifier-integrity boundary, no-network machine lifecycle, runtime readback, containment probes |
| `scripts/virtax-merge-replay.ts`              | live counterfactual merge replay runner                                                                                              |
| `scripts/virtax-replay-scenario.ts`           | real Git branch/merge/rollback/repair scenario                                                                                       |
| `scripts/virtax-replay-evidence.ts`           | evidence schema and strict consistency checker                                                                                       |
| `scripts/check-virtax-replay.ts`              | human-readable artifact verification command                                                                                         |
| `scripts/render-virtax-replay-svg.ts`         | validated visual evidence renderer                                                                                                   |
| `scripts/test-virtax-merge-replay.ts`         | offline real-Git replay regressions and tamper cases                                                                                 |
| `scripts/virtax-stateful-repair.ts`           | live synthetic capture/fork/repair runner                                                                                            |
| `scripts/virtax-stateful-history-repair.ts`   | live real-Hono historical capture/fork/repair runner                                                                                 |
| `scripts/virtax-stateful-machine.ts`          | shared captured-machine execution, probe, egress, extraction and cleanup flow                                                        |
| `scripts/virtax-stateful-repair-evidence.ts`  | synthetic stateful schema/checker plus memory-probe definition                                                                       |
| `scripts/virtax-stateful-history-evidence.ts` | historical stateful schema/checker                                                                                                   |
| `scripts/check-virtax-contextmax.ts`          | machine-bound ContextMax artifact verification command                                                                               |
| `scripts/test-virtax-sandbox.ts`              | offline virtax control-plane regression harness                                                                                      |
| `scripts/smoke-virtax.ts`                     | live one-gate smoke plus cleanup readback                                                                                            |
| `scripts/provision-virtax-runtime.ts`         | pinned Bun runtime disk and captured-point provisioning                                                                              |
| `scripts/virtax-stability.ts`                 | repeated live gate measurement plus verifier-control probe                                                                           |
| `eval_results/VIRTAX_EVIDENCE_DIGEST.md`      | concise human-readable evidence ledger                                                                                               |
