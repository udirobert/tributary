# virtax evidence digest

This is the short reading guide for the live virtax evidence. It is a digest
only; the linked JSON artifacts remain the source of truth. There are three
generations below: the newest stateful capture/fork/repair replay is the center
of gravity; the split-host counterfactual merge replay is the interaction
foundation; the earlier single-host workflow remains supporting evidence.

## virtax-core contribution: copy-up zap batching

Read the human explanation first:
[`docs/VIRTAX_COPY_UP_ZAP_BATCH.md`](../docs/VIRTAX_COPY_UP_ZAP_BATCH.md). The
machine-readable artifact is
[`virtax-copyup/virtax-copyup-zap-batch.json`](virtax-copyup/virtax-copyup-zap-batch.json).

This is a host-module patch for upstream virtax issue #2412, distinct from the
product-level merge replay. It batches post-capture copy-up unmaps only for
dense aligned write runs and does not copy speculative neighbours up. In the
native 128 MiB write-after-read harness it reduces remote flushes from about
1.00/page to 0.13/page and improves the measured write phase by about 2.0x at
2, 4 and 8 guest vCPUs. A sparse stride-8 control remains unbatched and shows
no meaningful memory amplification. The patch includes a passing zap-hook
regression test; the full-suite environmental failure and base-module control
are explicitly disclosed in the artifact. Upstream maintainer laurci has
responded that the batch-only-unmap shape avoids the memory cost of upstream’s
speculative-copy-up experiment and is being weighed for nested-KVM hosts, with
no release promise.

Independent consistency check:

```sh
npm run check:virtax-copyup -- eval_results/virtax-copyup/virtax-copyup-zap-batch.json
```

The artifact carries SHA-256 digests for the patch file, native base/patched
logs, sequential dense/sparse logs, upstream first-writes controls, and the
correctness logs.

## virtax-core prototype: capture-time memory-layer flattening

Read the human explanation first:
[`docs/VIRTAX_CAPTURE_FLATTEN.md`](../docs/VIRTAX_CAPTURE_FLATTEN.md). The
machine-readable artifact is
[`virtax-capture-flatten/virtax-capture-flatten.json`](virtax-capture-flatten/virtax-capture-flatten.json).

This is an opt-in worker prototype for upstream virtax issue #2929, distinct
from both the product replay and the copy-up host-module patch. On virtax
0.1.26, ordinary caller-requested captures can flatten frozen memory through
the existing host-module merge operation; hibernation and move-internal
freezes are excluded. The current three-commit series also fixes the lifecycle
leak in the first prototype by forgetting the replaced frozen layer after the
merge succeeds.

In the large shape (1024 MiB base, then 512 and 256 MiB rewrites), two
interleaved repetitions per mode showed mean cold first-copy memory falling
from 1928.1 MiB to 1149.5 MiB — 778.7 MiB / 40.4% lower. In the small shape
(128/64/32 MiB), three interleaved repetitions per mode showed 337.2 MiB to
237.2 MiB — about 100 MiB / 29.6% lower. Every first copy in the memory
experiments verified the newest byte of every workload page. The worker
journal records three memory layers in every unflattened first-copy `Bring`
order and exactly one in every flattened order; the independent checker
re-parses those journal lines and the pool segment grants.

The evidence is deliberately two-sided. Capture-ready time rises on
multi-layer captures, while guest-heartbeat pauses stayed in the tens of
milliseconds in both modes in this single-host test. A one-pair `put_away`
smoke test shows resident memory capped in both modes, total owned pages still
falling from 1927.7 to 1149.3 MiB, first-copy create-to-running falling from
3.568 to 1.714 seconds, but second/third capture-ready time rising sharply
when pages must be brought back. Storage-pool sharing is lost: large-shape
segment grants were 18+9+5 unflattened versus 18+18+18 flattened.

Independent consistency check:

```sh
npm run check:virtax-capture-flatten -- eval_results/virtax-capture-flatten/virtax-capture-flatten.json
```

The artifact carries SHA-256 digests for the three-commit patch series,
combined patch, interleaved raw harness logs, worker journal, upstream-style
test logs, pause logs, `put_away` logs and reproduction harnesses.

## Center of gravity: stateful capture/fork/repair

Read the human explanation first:
[`docs/VIRTAX_STATEFUL_REPAIR.md`](../docs/VIRTAX_STATEFUL_REPAIR.md). The
canonical machine-readable artifact is
[`virtax-stateful-history-repair.json`](virtax-stateful-history-repair.json)
(SHA-256 `be5bff56d14e3e807277bf6c66a5151c4a4155677353f463b3d9a9200cee75a6`).
A second independent repetition is
[`virtax-stateful-history-repair-r2.json`](virtax-stateful-history-repair-r2.json)
(SHA-256 `c4466d6bdb95b0cb2734654132c394cfbd9c7d07fa35cd16c71d92245c0522d6`).

The run uses real Hono parent commit
`52febbcc30bc509d5e4987577e63906fe08fc471` and replays the real adapter-parity
regression shape from Hono `0d86899d` / PR #5424. This is historical
replay/backtesting, not a claim about what upstream CI did at the time.

| fact | first live run |
| --- | --- |
| base verification | `mch_f9ff7c7b5c4741e4ca52`, zero NICs, exit 0 |
| regression verification | `mch_79d2d7df0911ec3a61f1`, zero NICs, exit 1 with exactly three mismatch types |
| failure capture | ready point `pnt_bd05e1d99a52d9711991`, captured with zero NICs |
| repair fork | `mch_93504fbdf72d88736790`, zero NICs at boot, then controlled egress hotplugged |
| memory continuity | same pid/nonce/start time across capture, clone and wake; counter advances monotonically |
| fork reproduction | exit 1, same three mismatch types |
| dirty repair diagnostic | exit 0 in the fork, explicitly not trusted |
| pristine repair verification | `mch_520801d2fd0036a8980d`, zero NICs, exit 0; only this pass advances trunk |
| rollback ledger | post-rejection trunk head/tree exactly equal to base |
| cleanup | failure/fork machines and disks, capture point and network all read back gone |

Controlled egress is declared as UDP/TCP 53 plus TCP 443. The artifact records
matching readback and independent probes: TCP 443 open, TCP 80 closed/filtered,
before and after hibernate/wake.

Independent consistency checks:

```sh
npm run check:virtax-stateful-history -- eval_results/virtax-stateful-history-repair.json
npm run check:virtax-stateful-history -- eval_results/virtax-stateful-history-repair-r2.json
```

Companion artifacts:

- [`virtax-stateful-repair.json`](virtax-stateful-repair.json) — the same
  machine-state loop applied to the constructed A+B pagination interaction;
- [`contextmax/virtax-lambda/cm-12-adapter-parity/validation.json`](contextmax/virtax-lambda/cm-12-adapter-parity/validation.json)
  — direct machine-bound validation that trunk passes and the real regression
  tree fails in a distinct zero-NIC machine;
- [`contextmax/virtax-lambda/cm-13-adapter-parity-sync/validation.json`](contextmax/virtax-lambda/cm-13-adapter-parity-sync/validation.json)
  — corrected-control validation. The runner status `unvalidated` means there
  is no failure to reproduce on the corrected tree, the desired control outcome;
- [`VIRTAX_STATEFUL_SHA256SUMS`](VIRTAX_STATEFUL_SHA256SUMS) — checksums for
  these five stateful artifacts.

## Foundation: counterfactual merge replay

Read the human explanation first:
[`docs/VIRTAX_MERGE_REPLAY.md`](../docs/VIRTAX_MERGE_REPLAY.md). The canonical
machine-readable artifact is [`virtax-merge-replay.json`](virtax-merge-replay.json)
(SHA-256 `7fb5f17722c2f0abe9f6f53cbffaed87748c6f0f034ba035246583d95657c780`).

Two agents forked the same trunk and edited disjoint files. Each passed alone.
Git merged them cleanly. The actual merged tree failed verification. Tributary
rejected it, preserved the exact post-A trunk head and tree, reproduced the
result in forward and reverse diagnostic rounds, and landed a repaired change.

| tree | default / cap | HTTP | outcome |
| --- | --- | ---: | --- |
| base | 20 / 50 | 200 | pass 17/17 in both replay rounds |
| A alone | 40 / 50 | 200 | serial merge gate plus both rounds pass 17/17 |
| B alone | 20 / 30 | 200 | both replay rounds pass 17/17 |
| merged A+B | 40 / 30 | **400** | serial merge gate plus both rounds fail 16/17 |
| repaired candidate | 40 / 40 | 200 | lands after passing 17/17 |

Infrastructure and lifecycle facts:

- split control/worker virtax deployment, one serving 8 vCPU / 32 GiB-class worker;
- captured runtime point `pnt_9d9ee6b383b553edc3ec` and boot disk
  `dsk_f2b208547147f0cf42fb`;
- 11 distinct machines and 11 distinct copy-on-write boot disks;
- zero network devices in every gate;
- operator-controlled verification in every row;
- machine and copy-disk cleanup verified by control-plane readback;
- post-A and post-rejection trunk both `24e9002d357fdf196d2e476683bd689d5e4f190f`,
  with identical tree hash `869018585e638b9728a4ac4547cdc83aab691ceae3b547b27e8a3632375b8d00`;
- repaired trunk `de42f98a8f76991382a831b82278ff49490f2db1`.

Independent consistency check:

```sh
npm run check:virtax-replay -- eval_results/virtax-merge-replay.json
```

Supporting split-host artifacts:

- [`virtax-split-runtime.json`](virtax-split-runtime.json) — fresh checksum-verified
  Bun 1.4.5 runtime point provisioning;
- [`virtax-split-inventory.json`](virtax-split-inventory.json) — control/worker
  inventory and no remaining machines after cleanup;
- [`virtax-split-inferathon-demo.json`](virtax-split-inferathon-demo.json) — full
  Hono workflow re-run on the split topology;
- [`virtax-split-stability.json`](virtax-split-stability.json) — 10/10 repeated
  direct gates, mean 1.588 s, plus live verifier-control probe;
- [`virtax-merge-width-probe.json`](virtax-merge-width-probe.json) — honest
  diagnostic-width comparison showing why the final replay bounds fanout to two;
- [`VIRTAX_SPLIT_SHA256SUMS`](VIRTAX_SPLIT_SHA256SUMS) — checksums for the six
  split-host JSON artifacts.

The checksums help detect accidental modification of the public files. They do
not authenticate origin, and the checker is a consistency check rather than a
cryptographic attestation.

## Earlier single-host runtime identity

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
