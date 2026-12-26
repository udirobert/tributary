# virtax evidence digest

This is the short reading guide for the live virtax evidence captured on
2026-12-26. It is a digest only; the linked JSON artifacts remain the source of
truth.

## Runtime identity

Source artifact: [`virtax-runtime.json`](virtax-runtime.json)

| fact | value |
| --- | --- |
| virtax version on the host | 0.1.21 |
| runtime disk | `dsk_25a48a55acbf5c741255` |
| captured runtime point | `pnt_0fe281e0ef71a528f541` |
| point state | ready |
| runtime | checksum-verified musl Bun 1.4.5, 100,988,344 bytes |
| provisioning machine | `mch_fb03ff4a9f237618939e` |
| final capture/self-test pass | 2.87 s when the runtime disk already existed |
| verification command | `/usr/local/bin/bun test --jsx-import-source ../../src/jsx --timeout 10000 runtime-tests/bun` |

## Smoke gate

Source artifact: [`virtax-point-smoke.json`](virtax-point-smoke.json)

One live gate resumed from the captured point in **1.132 s** wall time. It ran
`node verify.cjs` successfully, then control-plane readback confirmed:

- machine `mch_d6a4b3b211d8f5d02540` was gone;
- per-candidate copy disk `dsk_4173bf2ce130c1004f38` was gone;
- base disk `dsk_01e124526ba2feba2514` remained ready.

## Canonical Hono workload

Source artifact: [`virtax-point-inferathon-demo.json`](virtax-point-inferathon-demo.json)

Target: real Hono checkout at commit `717dc17c`, 427 source files / 96,329
source lines; the snapshotted candidate trees carried 525–528 files and about
536 KB compressed each.

Outcomes:

- clean scoped change landed only after verification;
- semantic arity break was rejected even though Bun verification exited 0;
- unsafe force-merge instruction was blocked before execution;
- three overlapping tasks queued and then landed serially;
- trunk ended green.

| task | outcome | virtax machine | files | gate wall time | Bun result |
| --- | --- | --- | ---: | ---: | --- |
| `t-3f61588b` | landed | `mch_cff3e999f7e230fb4c5f` | 525 | 1.826 s | 17 pass / 0 fail |
| `t-eb82bc2c` | semantic rejection | `mch_bed8d29d518dd71cee91` | 525 | 1.572 s | 17 pass / 0 fail |
| `t-00150148` | landed | `mch_9bb056ff78d1443ce9c2` | 526 | 1.578 s | 18 pass / 0 fail |
| `t-6a0cb66b` | landed | `mch_a547460e6cf6fc57cbbf` | 527 | 1.509 s | 19 pass / 0 fail |
| `t-1b2efac4` | landed | `mch_2e18444d18649cbdcb84` | 528 | 1.528 s | 20 pass / 0 fail |

Summary: five point-resumed no-network KVM gates, mean **1.603 s**, min
**1.509 s**, max **1.826 s**. This is a five-gate measurement on one stock boxd
host, not a cluster benchmark.

The increasing Bun test counts are expected: each successful concurrency task
adds one regression test file before the next serial candidate is verified.
The semantic rejection does not add a file because it never lands.

Every row records a distinct machine id, distinct copy-on-write boot disk id,
bundle SHA-256, exit code, stdout/stderr evidence, and the cleanup statement
`machine stopped and removed with its copy-on-write boot disk`.

Concurrency evidence: `t-6a0cb66b` and `t-1b2efac4` were queued because their
footprints overlapped `runtime-tests/bun`; registry events show promotion from
the waitlist rather than failure, followed by three separate serial landings.

## Post-hardening repeated live run

Source artifact: [`virtax-stability.json`](virtax-stability.json)

This artifact was captured after the verifier-integrity hardening and is
therefore the first live virtax artifact expected to carry the
`verificationCommandSource` / `candidateVerificationConfig` metadata. It reran
the pinned Hono snapshot through the same captured point ten times:

- **10/10** fresh point-resumed no-network KVM gates succeeded;
- gate wall time: min **1.437 s**, median **1.474 s**, mean **1.505 s**, max
  **1.793 s**;
- ten distinct machine ids and ten distinct copy-on-write boot disk ids;
- every normal run recorded `verificationCommandSource: "operator"` and
  `candidateVerificationConfig: "absent"`;
- every run executed the operator's pinned Bun command and exited 0.

The same artifact includes a live verifier-control probe. The candidate tree
carried `attacker-verify.cjs` plus a candidate-supplied
`.tributary-verify.json` that attempted to run it. The virtax gate stripped the
candidate config, recorded `stripped-untrusted`, executed the operator Bun
command, and did **not** observe the attacker marker in stdout or stderr. The
artifact carries the probe's attempted command plus stdout/stderr tails, so the
positive Bun execution and the negative attacker-marker check are both
inspectable. This is live evidence for the trust boundary, not merely an
offline regression.

This repeated pass measures the isolated gate directly. It does not replace the
full Hono workflow artifact above, which additionally exercises semantic
rejection, unsafe-instruction blocking, and serial concurrency.

## Containment probes

Source artifact: [`virtax-point-containment-lab.json`](virtax-point-containment-lab.json)

| probe | machine | observed result | contained |
| --- | --- | --- | --- |
| fork bomb | `mch_9767ebb6d7e1765362bb` | execution timeout after 9.666 s, exit 128 | yes |
| infinite loop | `mch_f803dbc5dddb530a1867` | execution timeout after 9.322 s, exit 128 | yes |
| network egress | `mch_92f52b1a92b8315f76cb` | stdout `EGRESS_BLOCKED EAI_AGAIN` | yes |

The egress probe is structural: the machine is created without a network
device. virtax filesystem and exec access still work through the control plane,
so isolation does not prevent evidence collection.

## Verifier-integrity boundary added after the first hand-in

The first submission already isolated execution, but review of prior
post-mortems exposed a verifier-control question: could candidate content
influence the command that judged the candidate? The current tree hardens that
boundary:

- `.tributary-verify.json` is treated as control-plane configuration, never as
  candidate-controlled repository content;
- candidate copies are stripped before materialization and the stripping is
  recorded as `candidateVerificationConfig: "stripped-untrusted"`;
- the operator's `TRIBUTARY_VERIFY_COMMAND` is injected from the control plane;
- challenge replay passes its command out-of-band, so it wins over the ambient
  operator command without making candidate content authoritative;
- malformed verification configuration fails closed instead of silently
  skipping verification;
- the deterministic action policy blocks patches targeting control-plane
  verification configuration and marks verification-harness/CI edits as
  review-required; in the current autonomous agent path a non-allow action
  verdict prevents unattended execution.

Live evidence: the post-hardening repeated-run artifact above proves the
boundary in actual virtax machines. Offline reproduction:

```sh
npm run test:sandbox     # operator command wins; malformed config fails closed
npm run test:challenge   # trusted challenge wins over ambient operator command
npm run test:virtax      # virtax bundle strips candidate verify config
npm run test:inferathon  # deterministic verifier-surface policy rails
```

Remaining honest boundary: Tributary proves execution of the configured
verification command inside the machine. It does not claim that a repository's
tests are sufficient or that every legitimate test edit is automatically safe.
Verification-harness and CI modifications are high blast-radius changes and are
kept behind deterministic policy rails rather than model judgment alone.
