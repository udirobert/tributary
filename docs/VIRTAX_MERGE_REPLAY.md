# Counterfactual confluence: two green branches, one red merge

![Two green branches, one red merge](assets/virtax-merge-replay.svg)

This is the counterfactual foundation of the virtax evidence: Tributary does
not merely ask whether each agent's branch passes in isolation. It asks whether
the **actual merged tree** is safe to join trunk — and preserves executable
evidence when the answer is no. The newer
[`VIRTAX_STATEFUL_REPAIR.md`](VIRTAX_STATEFUL_REPAIR.md) proof builds on this
by capturing the exact failing machine and separating dirty-fork repair from
pristine trunk-moving verification.

The experiment uses a small application fixture layered onto the pinned Hono
source tree. It is deliberately constructed for the demonstration; it is **not
a Hono vulnerability or upstream bug**.

## The counterfactual

Two agents start from the same trunk commit and edit disjoint files:

- Agent A raises the default page size from 20 to 40.
- Agent B lowers the maximum accepted page size from 50 to 30.
- Git merges the two changes without a textual conflict.
- The merged application now has default 40 and maximum 30, so the ordinary
  default request is rejected.

The invariant is intentionally small enough to inspect, but the failure mode is
the important one: independent green checks do not imply that the merged system
is green.

**Narrated walkthrough:** [Tributary on virtax — merge repair + virtax-core copy-up patch](https://youtu.be/3Bx8Ev-Ywko)
(117 seconds; the stateful repair proof follows the counterfactual foundation, then the host-module patch evidence).

## Live result

Source artifact:
[`eval_results/virtax-merge-replay.json`](../eval_results/virtax-merge-replay.json)

| tree              | default | cap | HTTP result | serial merge gate | forward replay  | reverse replay  |
| ----------------- | ------: | --: | ----------: | ----------------- | --------------- | --------------- |
| base              |      20 |  50 |         200 | —                 | pass, 17/17     | pass, 17/17     |
| agent A alone     |      40 |  50 |         200 | pass, 17/17       | pass, 17/17     | pass, 17/17     |
| agent B alone     |      20 |  30 |         200 | —                 | pass, 17/17     | pass, 17/17     |
| actual merged A+B |      40 |  30 |     **400** | **fail, 16/17**   | **fail, 16/17** | **fail, 16/17** |
| A plus repaired B |      40 |  40 |         200 | pass, 17/17       | —               | —               |

Only the combined tree failed `DEFAULT_PAGE_ACCEPTED`. A and B were forked
from the same trunk commit before either landed. The A+B input was captured
inside Tributary's real merge gate seam after Git produced the merged tree and
before the failed outcome rewound trunk; it was not assembled afterward by
concatenating patches.

## Trunk ledger

| moment                 | trunk commit                               | tree hash prefix | meaning                       |
| ---------------------- | ------------------------------------------ | ---------------- | ----------------------------- |
| base                   | `2c856c84575c5bf9ad2220f1e69ca5cce395318b` | `e3e5f1fa`       | fixture on pinned Hono        |
| after A landed         | `24e9002d357fdf196d2e476683bd689d5e4f190f` | `86901858`       | verified A                    |
| after A+B was rejected | `24e9002d357fdf196d2e476683bd689d5e4f190f` | `86901858`       | exact head and tree preserved |
| after repair landed    | `de42f98a8f76991382a831b82278ff49490f2db1` | `d437b7c0`       | verified repair               |

This is the core safety property: a red merged candidate must not move the
last green trunk. The evidence shows both the Git object id and the full tree
content digest before and after rejection.

## Why virtax is integral

The replay ran on a split virtax deployment: a separate control host and an
8 vCPU / 32 GiB KVM worker. Every gate resumed from captured runtime point
`pnt_9d9ee6b383b553edc3ec`, whose boot disk was
`dsk_f2b208547147f0cf42fb`.

Each of the 11 gate attempts received:

- a fresh virtax machine;
- a fresh copy-on-write boot disk;
- 1 vCPU and 1 GiB memory;
- zero network devices;
- the same operator-controlled Bun verification command;
- control-plane readback that the machine and copy disk were gone afterward.

The 11 machine ids and 11 copy disk ids are unique in the artifact. The
captured runtime point and base disk remained ready. The final inventory
artifact, [`eval_results/virtax-split-inventory.json`](../eval_results/virtax-split-inventory.json),
records one control node, one serving/included/alive worker, no remaining
machines, and the retained frozen runtime point. The temporary hosts were
removed after export; the evidence identifiers refer to infrastructure that no
longer exists. The deployment shape and reproduction constraints are documented
in [`VIRTAX_SPLIT_HOST.md`](VIRTAX_SPLIT_HOST.md).

## Execution discipline

Trunk mutation is serial. The replay does not weaken that property.

1. A and B were both forked from the same base commit.
2. A was merged and verified through the real merge path.
3. B was merged textually onto post-A trunk.
4. The actual combined tree was verified in virtax and failed.
5. The merge engine restored the post-A trunk head and tree.
6. The base/A/B/A+B trees were replayed diagnostically in fresh machines in
   forward order and again in reverse order.
7. A corrected B was created from post-A trunk, merged, verified, and landed.

Diagnostic fanout was bounded to two simultaneous guests. That bound is an
evidence-quality control, not a claim about trunk throughput. All trunk writes
remained serialized through the real merge engine.

## The width-four anomaly, kept visible

The first implementation launched four diagnostic guests at once. In that
configuration, Hono's existing streaming test
`streaming > stream > Should call onAbort` timed out once after 10 seconds.
That test is unrelated to the pagination invariant. Tributary's checker
therefore treated the affected runs as inconclusive rather than calling them
merge-interaction evidence.

We did not delete the test, increase its timeout, retry until it passed, or
attribute the failure to virtax. A separate width probe,
[`eval_results/virtax-merge-width-probe.json`](../eval_results/virtax-merge-width-probe.json),
records the controlled comparison:

|      diagnostic width | result                                                 |
| --------------------: | ------------------------------------------------------ |
| 4 simultaneous guests | one unrelated Hono streaming timeout in one B-tree run |
| 2 simultaneous guests | expected outcomes only                                 |
|     1 guest at a time | expected outcomes only                                 |

The final replay harness therefore sets `maxInFlight: 2` and independently
rejects any Bun-level test timeout, even if the process exit code happens to
look consistent. The complete test suite still runs; no test was skipped.

This is not enough evidence to diagnose the underlying timing sensitivity. It
is evidence that the harness distinguishes a witnessable merge interaction
from an inconclusive infrastructure/test-timing result.

## Verification command boundary

The same operator command judged every tree:

```text
/usr/local/bin/bun test --jsx-import-source ../../src/jsx --timeout 10000 runtime-tests/bun
```

Every replay row records `verificationCommandSource: "operator"` and
`candidateVerificationConfig: "absent"`. Candidate content did not choose the
command used to judge it.

## Inspect the evidence

No virtax account is needed to check the internal consistency of the recorded
run:

```sh
npm install
npm run check:virtax-replay -- eval_results/virtax-merge-replay.json
```

The checker validates, among other things:

- the exact forward/reverse attempt sequence;
- five distinct tree hashes;
- unique machine and copy disk ids;
- zero network devices;
- operator-owned verification configuration;
- the expected HTTP/test outcome for every tree;
- exact post-rejection trunk head and tree equality;
- correct branch ancestry;
- successful repaired merge;
- point and base-disk readiness;
- machine/copy-disk cleanup readback.

Regenerate the visual artifact from the same evidence:

```sh
npm run render:virtax-replay -- \
  eval_results/virtax-merge-replay.json \
  eval_results/virtax-split-inventory.json \
  docs/assets/virtax-merge-replay.svg
```

The renderer refuses to produce the diagram unless the replay artifact and the
split-host inventory agree on the worker, runtime point, base disk, and final
empty machine inventory.

Offline regression coverage, using real Git merge/rollback behavior but
simulated VM observations:

```sh
npm run test:virtax-replay
```

Live reproduction requires a virtax control node, a prepared Hono target, and
a captured Bun runtime point. See the virtax section of the README for the
full command sequence.

## Evidence boundaries

These artifacts are machine-readable evidence records plus consistency checks.
They are not cryptographic attestations of origin. They demonstrate what the
recorded control plane observed during the run; they do not make the ephemeral
infrastructure independently auditable after deletion.

The experiment also does not claim that a repository's tests are sufficient in
general. It demonstrates a narrower and important property: when a meaningful
verification command exists, Tributary can apply it to the actual merged tree
inside isolated machines and prevent a red combination from moving trunk.

Finally, the two-guest diagnostic bound is not a performance claim. The result
to judge is correctness under isolation: independently green changes can still
form a red merge, and Tributary can prove, reject, preserve, repair, and land
the correct outcome. For the next layer — capture the failing machine itself,
fork memory/process state, and trust only pristine re-verification — continue
to [`VIRTAX_STATEFUL_REPAIR.md`](VIRTAX_STATEFUL_REPAIR.md).
