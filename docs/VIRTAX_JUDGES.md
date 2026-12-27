# virtax judges — Tributary in five minutes

**One sentence:** Tributary verifies the actual merged tree — not just each
agent's branch — inside fresh no-network virtax KVM machines, and the
centerpiece run shows two independently green branches producing a red merge
that never moves trunk.

## Five-minute path

1. **Watch** the [73-second replay film](https://youtu.be/ccovoOY5ul8), narrated
   and captioned. It walks through the split-host counterfactual replay, trunk
   ledger, bounded fanout and cleanup evidence.
2. **Scan** the result table below and the detailed method in
   [Counterfactual confluence: two green branches, one red merge](VIRTAX_MERGE_REPLAY.md).
3. **Verify** the canonical artifact with
   `npm run check:virtax-replay -- eval_results/virtax-merge-replay.json`.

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

## Why virtax is load-bearing

This is not “a web app deployed on virtax.” Removing virtax removes the core
execution boundary and the machine-state evidence being demonstrated.

| virtax primitive              | how Tributary uses it                                                                | evidence                                                                                                               |
| ----------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| captured machine point        | freeze a checksum-verified Bun runtime and resume gates from the same state          | [`virtax-split-runtime.json`](../eval_results/virtax-split-runtime.json)                                               |
| copy-on-write boot disk       | give every candidate isolated mutable state derived from that point                  | unique `disk` / `observedDisk` ids in the replay artifact                                                              |
| no network device             | make guest egress structurally unavailable rather than merely firewalled             | `networkDevices: 0` in every replay row; containment probe below                                                       |
| separate control/worker nodes | operate virtax as private infrastructure rather than a single-process demo           | [`virtax-split-inventory.json`](../eval_results/virtax-split-inventory.json); [deployment notes](VIRTAX_SPLIT_HOST.md) |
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

The concise ledger for both generations is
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
checker/renderer, and the judge/disclosure documentation.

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

- [`docs/VIRTAX_MERGE_REPLAY.md`](VIRTAX_MERGE_REPLAY.md)
- [`eval_results/virtax-merge-replay.json`](../eval_results/virtax-merge-replay.json)
- [`eval_results/virtax-split-inventory.json`](../eval_results/virtax-split-inventory.json)
- [`eval_results/virtax-split-runtime.json`](../eval_results/virtax-split-runtime.json)
- [`eval_results/virtax-split-inferathon-demo.json`](../eval_results/virtax-split-inferathon-demo.json)
- [`eval_results/virtax-split-stability.json`](../eval_results/virtax-split-stability.json)
- [`eval_results/virtax-merge-width-probe.json`](../eval_results/virtax-merge-width-probe.json)

Run the independent consistency checker and regenerate the visual:

```sh
npm install
npm run check:virtax-replay -- eval_results/virtax-merge-replay.json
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
npm run test:virtax-replay  # real Git merge/rollback; simulated VM observations
npm run test:virtax         # fake virtax control-plane lifecycle regressions
npm run test:sandbox        # verifier-command trust regression
npm run test:challenge      # trusted challenge replay regression
```

`test:virtax-replay` uses the real local merge engine and real Git object
behavior, but simulated VM observations. It is labeled accordingly and is not
presented as live virtax evidence.

### 3. Live virtax reproduction — requires a control node

The direct virtax control endpoint is private host/address text such as
`10.x.x.x`, not a public HTTPS API. On a control node:

```sh
npm run test:virtax
npm run smoke:virtax
npm run provision:virtax     # after placing checksum-verified musl Bun at VIRTAX_BUN_BINARY
```

The full Hono commands, including `replay:virtax`, are in the README's virtax
section. A live control node needs `VIRTAX_API`, `VIRTAX_API_KEY`, the prepared
Hono target, and either `VIRTAX_GATE_POINT_ID` for the point-resumed path or
`VIRTAX_BOOT_DISK_ID` for the slower copy-disk fallback.

There is intentionally no public live control-plane demo: the recorded hosts
were private ephemeral machines, and exposing merge/execution control would
create operational risk without adding much beyond the public artifacts. The
evidence path is static, inspectable, and reproducible by anyone with a virtax
host.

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

| piece                                    | role                                                                                                                                 |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `server/sandbox.ts`                      | `TRIBUTARY_SANDBOX=virtax` provider, verifier-integrity boundary, no-network machine lifecycle, runtime readback, containment probes |
| `scripts/virtax-merge-replay.ts`         | live counterfactual merge replay runner                                                                                              |
| `scripts/virtax-replay-scenario.ts`      | real Git branch/merge/rollback/repair scenario                                                                                       |
| `scripts/virtax-replay-evidence.ts`      | evidence schema and strict consistency checker                                                                                       |
| `scripts/check-virtax-replay.ts`         | human-readable artifact verification command                                                                                         |
| `scripts/render-virtax-replay-svg.ts`    | validated visual evidence renderer                                                                                                   |
| `scripts/test-virtax-merge-replay.ts`    | offline real-Git replay regressions and tamper cases                                                                                 |
| `scripts/test-virtax-sandbox.ts`         | offline virtax control-plane regression harness                                                                                      |
| `scripts/smoke-virtax.ts`                | live one-gate smoke plus cleanup readback                                                                                            |
| `scripts/provision-virtax-runtime.ts`    | pinned Bun runtime disk and captured-point provisioning                                                                              |
| `scripts/virtax-stability.ts`            | repeated live gate measurement plus verifier-control probe                                                                           |
| `eval_results/VIRTAX_EVIDENCE_DIGEST.md` | concise human-readable evidence ledger                                                                                               |
