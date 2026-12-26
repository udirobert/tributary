# virtax judges — Tributary in five minutes

**One sentence:** Tributary moves the dangerous part of multi-agent merging —
executing untrusted candidate verification — into fresh virtax KVM machines
that have no guest network device, while preserving machine, disk, point,
command, output, and cleanup evidence before trunk moves.

**Demo film:** [Tributary on virtax — verified agent merges in no-network KVM machines](https://youtu.be/90XDNwfaKiM)
(73 seconds, narrated and captioned).

**Start with the evidence digest:**
[`eval_results/VIRTAX_EVIDENCE_DIGEST.md`](../eval_results/VIRTAX_EVIDENCE_DIGEST.md).
The raw machine-readable artifacts linked there are the source of truth.

---

## The result to judge

Against a real pinned Hono checkout (`717dc17c`, 427 source files / 96,329
source lines), the recorded run shows:

1. a clean engineering change landing only after verification;
2. a semantic arity break rejected even though Bun verification exited green;
3. an unsafe force-merge instruction blocked before execution;
4. three same-footprint tasks queuing and landing serially;
5. five candidate trees executing in five separate point-resumed no-network KVM
   machines, mean gate wall time **1.603 s** on the measured host;
6. fork-bomb and infinite-loop probes hitting execution timeouts, and an egress
   probe printing `EGRESS_BLOCKED EAI_AGAIN`;
7. a post-hardening repeated pass succeeding **10/10**, mean **1.505 s** /
   max **1.793 s**, including a live probe in which a candidate-supplied
   verification override was stripped and the operator command still ran.

The test counts increase from 17 to 20 across the serial concurrency chain
because each successful task adds one regression test file. That is expected,
not flake.

---

## Why virtax is load-bearing

This is not “a web app deployed on virtax.” Removing virtax removes the core
execution boundary being demonstrated.

| virtax primitive        | how Tributary uses it                                                                | evidence                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| captured machine point  | freeze a checksum-verified Bun/runtime machine state and resume gates from it        | [`virtax-runtime.json`](../eval_results/virtax-runtime.json)                             |
| copy-on-write boot disk | give every candidate isolated mutable state derived from the same frozen runtime     | `baseDiskId` / `bootDiskId` in the Hono artifact                                         |
| no network device       | make guest egress structurally unavailable rather than merely firewalled             | [`virtax-point-containment-lab.json`](../eval_results/virtax-point-containment-lab.json) |
| machine filesystem API  | materialize compressed SHA-256-manifested candidate trees without inbound networking | provider source plus bundle hashes in evidence                                           |
| machine exec API        | run verification inside the guest while collecting output through the control plane  | `verification` blocks in task evidence                                                   |
| machine/disk lifecycle  | destroy each machine and copy disk after the gate, then verify cleanup               | smoke readback and per-candidate cleanup statements                                      |

Runtime point: `pnt_0fe281e0ef71a528f541`. Runtime disk:
`dsk_25a48a55acbf5c741255`.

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
hardening, and the judge/disclosure documentation.

---

## Verifier integrity

Isolation alone does not make verification truthful. The current tree therefore
treats verification configuration as control-plane-owned:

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

The live post-hardening artifact
[`virtax-stability.json`](../eval_results/virtax-stability.json) proves the
boundary in real virtax machines: ten ordinary Hono gates were operator-sourced
with no candidate verification config, while the control probe's malicious
candidate config was stripped, the operator Bun command ran, and the attacker
marker never appeared.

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

Open the digest and raw artifacts:

- [`eval_results/VIRTAX_EVIDENCE_DIGEST.md`](../eval_results/VIRTAX_EVIDENCE_DIGEST.md)
- [`eval_results/virtax-runtime.json`](../eval_results/virtax-runtime.json)
- [`eval_results/virtax-point-smoke.json`](../eval_results/virtax-point-smoke.json)
- [`eval_results/virtax-point-inferathon-demo.json`](../eval_results/virtax-point-inferathon-demo.json)
- [`eval_results/virtax-point-containment-lab.json`](../eval_results/virtax-point-containment-lab.json)
- [`eval_results/virtax-stability.json`](../eval_results/virtax-stability.json)

### 2. Offline regression — no virtax host needed

```sh
npm install
npm test
```

Focused virtax/control-plane tests:

```sh
npm run test:virtax
npm run test:sandbox
npm run test:challenge
```

`test:virtax` uses virtax's fake control plane. It verifies the compressed
bundle shape, path traversal protection, no-network machine request, disk copy
lifecycle, point resume, execution ordering, and cleanup calls without claiming
live KVM evidence.

### 3. Live virtax reproduction — requires a control node

The direct virtax control endpoint is private host/address text such as
`10.x.x.x`, not a public HTTPS API. On a control node:

```sh
npm run test:virtax
npm run smoke:virtax
npm run provision:virtax     # after placing checksum-verified musl Bun at VIRTAX_BUN_BINARY
```

The full Hono commands are in the README's virtax section. A live control node
needs `VIRTAX_API`, `VIRTAX_API_KEY`, the prepared Hono target, and either
`VIRTAX_GATE_POINT_ID` for the point-resumed path or `VIRTAX_BOOT_DISK_ID` for
the slower copy-disk fallback.

There is intentionally no public live control-plane demo in the form: the
recorded host is a private boxd machine, and exposing merge/execution control
would create operational risk without adding much beyond the public artifacts.
The evidence path is static, inspectable, and reproducible by anyone with a
virtax host.

---

## Measurement honesty

The workflow latency is **five gates on one stock boxd machine**: mean 1.603 s,
min 1.509 s, max 1.826 s. A separate post-hardening direct-gate pass repeated
the pinned Hono snapshot **10/10** times with mean 1.505 s, median 1.474 s,
min 1.437 s, and max 1.793 s. Together they demonstrate that point-resumed
verification is in the seconds range for this workload and is repeatable on the
measured host; they are not a cluster throughput claim, not a statistically
large benchmark, and not a comparison against other virtax users.

The evidence records control-plane readback plus Tributary task evidence. The
demo does not claim durable object storage of every artifact inside virtax.
Per-candidate machines and copy disks are deliberately destroyed after output
is read back.

---

## Code map

| piece                                    | role                                                                                                               |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `server/sandbox.ts`                      | `TRIBUTARY_SANDBOX=virtax` provider, verifier-integrity boundary, no-network machine lifecycle, containment probes |
| `scripts/test-virtax-sandbox.ts`         | offline virtax control-plane regression harness                                                                    |
| `scripts/smoke-virtax.ts`                | live one-gate smoke plus cleanup readback                                                                          |
| `scripts/provision-virtax-runtime.ts`    | pinned Bun runtime disk and captured-point provisioning                                                            |
| `scripts/virtax-stability.ts`            | repeated live gate measurement plus verifier-control probe                                                         |
| `scripts/test-sandbox.ts`                | verifier-command trust regression                                                                                  |
| `scripts/test-challenge.ts`              | trusted challenge replay regression                                                                                |
| `eval_results/VIRTAX_EVIDENCE_DIGEST.md` | concise human-readable evidence ledger                                                                             |
