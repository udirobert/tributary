# virtax core prototype: flattening captured memory layers

> **Upstream status, updated 1 January 2027:** upstream has now decided and is
> building the production version of this idea. On 31 December, maintainer
> laurci wrote on
> [#2929](https://github.com/boxd-sh/virtax/issues/2929#issuecomment-8248419736):
> "Decided, and being built. A first copy will bring of each layer only what no
> newer layer of its chain covers, so it holds about what the machine holds,
> however deep the point's chain is. There is no setting and no new operation,
> and nothing is written to the pool for it." That shape — flattening _during_
> the first bring rather than at capture time — is the design conclusion
> Tributary's own second prototype independently reached and posted upstream on
> 29 December
> ([issuecomment-8184947619](https://github.com/boxd-sh/virtax/issues/2929#issuecomment-8184947619)):
> naive post-bring flattening repeats the dense rewrite for later cold copies,
> so flattening must happen before or during bring. The capture-time prototype
> documented in this file is therefore best read as the measurement that
> established what flattening is worth (roughly 40% lower cold first-copy
> memory) and what it costs (lost storage deduplication, higher capture-ready
> time, `put_away` tradeoffs) — the evidence upstream used while scoping the
> decision — not as the production shape. The companion first-bring prototype
> at
> [`udirobert/virtax@17a3d1d`](https://github.com/udirobert/virtax/commit/17a3d1d4d5eb81b7a2cc074c9ede5fc0a181c6b9)
> (`first-bring-flatten-prototype`) is the closer ancestor of the shape upstream
> chose: it flattens cold chains worker-side while leaving the point immutable,
> and its measured design limits are exactly the ones upstream's during-bring
> design avoids.

This is Tributary's second in-window contribution to the virtax core memory
path. It is separate from the copy-up zap-batching host-module patch: that
patch reduces post-capture write-fault cost, while this prototype attacks the
amount of memory a cold first copy of a layered machine point must hold.

Upstream issue:
[boxd-sh/virtax#2929](https://github.com/boxd-sh/virtax/issues/2929).
Maintainer laurci confirmed the mechanism there, thanked Tributary for the
first measurements, and said upstream is scoping whether flattening belongs at
capture, on request, or when a worker first brings a chain it holds nothing of:
[issuecomment-8178405119](https://github.com/boxd-sh/virtax/issues/2929#issuecomment-8178405119).
Tributary's 0.1.26 follow-up, including the lifecycle fix, large-memory,
guest-pause and `put_away` evidence, is
[issuecomment-8180044564](https://github.com/boxd-sh/virtax/issues/2929#issuecomment-8180044564).

Patch branch:
[`udirobert/virtax@0a10e01`](https://github.com/udirobert/virtax/commit/0a10e01c5dcf04c5ad19a2101970211be79227b3)
(`capture-flatten-prototype`). Base: virtax 0.1.26,
`e16fa162809ef631bdc10aac1d9501f014ade150`. The three-commit series patch has
SHA-256 `c66beb0b00e7b1c091c72748d29ab52ecfec8457d681434a4f49443db24f2b17`; the
combined diff has SHA-256 `c6a0826413e04fbb90269c25ea717e5b163e70eaae17788e6c5dbcf6e98770a6`.
The combined patch applies cleanly to upstream `main`
`60c93fe04999d781a7672420bf049691bf0a8da2`.

![One layer, not the whole frozen stack](assets/virtax-capture-flatten.svg)

## The problem

A machine point can name several frozen memory layers. When a copy is first
started from that point on a worker, the storage layer brings each layer
whole. A page overwritten in a newer layer is therefore held in both the old
and new layer, even though only the newest byte is semantically visible. In
Tributary terms, a captured failing machine can become more expensive to fork
than the machine's actual newest memory state.

## The prototype shape

The patch is deliberately small and opt-in:

- adds worker configuration `flatten_captures`, default `false`;
- after the existing memory freeze returns, if a caller-requested capture
  leaves at least two frozen layers under a region, the worker calls the
  existing host-module merge operation on those frozen layers;
- the point then names one flattened memory layer per memory region instead
  of the entire frozen chain;
- hibernation and move-internal freezes are not flattened;
- unconfigured workers keep stock behavior exactly.

The second commit narrowed the first prototype so internal machine-state
freezes are not rewritten. The third fixed a real lifecycle leak: the newest
frozen layer replaced by the merge was not named by the point and would never
be discovered by the ordinary cluster give-up pass. The capture path now
forgets that layer after the merge succeeds; older merged-away layers remain
on the ordinary whole-in-pool path.

The flattened layer is not free: it is written whole rather than sharing the
earlier points' segments in the storage pool. The patch therefore exposes a
memory-versus-storage-deduplication tradeoff; it does not claim flattening
should be unconditional.

## Validate the evidence

Machine-readable artifact:
[`eval_results/virtax-capture-flatten/virtax-capture-flatten.json`](../eval_results/virtax-capture-flatten/virtax-capture-flatten.json).
Validate it, the raw logs, worker journal, patch hashes, pause evidence,
`put_away` evidence and test logs with:

```sh
npm run check:virtax-capture-flatten -- eval_results/virtax-capture-flatten/virtax-capture-flatten.json
```

The lab was a single-node virtax 0.1.26 boxd machine using nested KVM. The
stock worker was the release binary; the flattening worker was the same
release plus the three-patch series. Repetitions were interleaved. The source
machine was removed before copying, and the evidence uses controlled
before/after host-module deltas because machine/runtime memory accompanies
the workload payload.

## First-copy memory

Small shape: 512 MiB Python guest, 128 MiB non-zero anonymous memory, then
rewrites of 64 and 32 MiB across three captures.

| first-copy `in_memory` delta | runs (MiB)          |      mean |
| ---------------------------- | ------------------- | --------: |
| capture flattening off       | 336.9, 337.2, 337.5 | **337.2** |
| capture flattening on        | 237.2, 237.4, 237.1 | **237.2** |

Large shape: 1408 MiB Python guest, 1024 MiB non-zero anonymous memory, then
rewrites of 512 and 256 MiB across three captures.

| first-copy `in_memory` delta | runs (MiB)     |       mean |
| ---------------------------- | -------------- | ---------: |
| capture flattening off       | 1928.0, 1928.2 | **1928.1** |
| capture flattening on        | 1149.7, 1149.2 | **1149.5** |

At the larger shape the first copy held **778.7 MiB less memory**,
**40.4% lower / 1.68x lower**. The direct mechanism evidence is exact: every
unflattened first copy had four host-module layers (three brought point layers
plus its own) and ordered `Bring` with three memory layers; every flattened
first copy had two (one brought point layer plus its own) and ordered `Bring`
with one. The checker re-parses those journal orders rather than trusting the
summary JSON.

Every first copy in the small, large and `put_away` memory experiments —
**12/12** — verified the newest byte of every workload page after resume.

## Capture cost and guest pause

At the large shape, mean point-ready times were:

| capture                     | stock mean | flatten mean |
| --------------------------- | ---------: | -----------: |
| first (one layer; no merge) |    0.765 s |      0.796 s |
| second                      |    0.570 s |      0.957 s |
| third                       |    0.277 s |      1.170 s |

Point readiness is not guest pause. A heartbeat inside the guest measured
capture pauses in the tens of milliseconds in both configurations: means of
about 46 vs 50 ms at the first capture, 32 vs 42 ms at the second, and 27 vs
27 ms at the third. This is single-host evidence, not a general pause bound,
but the merge did not create a multi-hundred-millisecond guest pause here.
The visible cost is mainly the extra dense layer write before the point is
ready.

## `put_away` interaction

The large shape was also run once in each configuration with `put_away` using
a 4 GiB file and `keep = "512MiB"`. Resident memory was capped in both modes,
so the meaningful comparison is total in-memory plus put-away pages and IO
time:

| first copy after settle |      stock | flatten captures |
| ----------------------- | ---------: | ---------------: |
| `in_memory`             |  500.2 MiB |        498.9 MiB |
| `put_away`              | 1427.5 MiB |        650.4 MiB |
| total                   | 1927.7 MiB |   **1149.3 MiB** |
| create-to-running       |    3.568 s |      **1.714 s** |

The capture-side cost became much worse: second/third point-ready times were
0.764/0.299 s stock versus 4.917/5.934 s with flattening. This is one
interleaved pair, so it is mechanism evidence rather than a stable performance
number: once old pages are away, flattening has to materialize and write the
dense newest-version layer again.

## Storage tradeoff

The storage-sharing cost is visible in pool segment grants:

| capture layers | small shape | large shape  |
| -------------- | ----------- | ------------ |
| unflattened    | 4 + 2 + 1   | 18 + 9 + 5   |
| flattened      | 4 + 4 + 4   | 18 + 18 + 18 |

Those counts are shape-specific allocation evidence, not a compression model,
but they show why flattening must remain a choice: the cold copy uses less RAM
and less first-copy IO, while the pool loses sharing with earlier points and
can store a dense latest-version layer again.

## Correctness and lifecycle evidence

Focused upstream-style worker point tests passed:

- exact 0.1.25 release backport: **9 passed; 0 failed**;
- virtax 0.1.26/current-main tree: **10 passed; 0 failed**.

The regression coverage checks both sides of the lifecycle: the replaced
frozen layer is forgotten after a flattened capture, and hibernation is still
not flattened. Move-internal freezes are excluded by the same
caller-requested capture gate.

Fourteen instrumented memory, pause and `put_away` cases ended with the host
module quiet after cleanup: `in_memory=0`, `put_away=0`, `layers=0` and
`regions=0`. The first small pair was manually observed quiet before the
instrumented settle loop was added; the machine-checkable artifact is precise
about which cases carry the automated proof.

## Honest limits

- this is a worker-wide prototype setting, not a finished per-capture option
  or flatten-on-request API;
- the merge is synchronous in the capture path, although guest heartbeat
  pauses stayed in the tens of milliseconds in this single-host test;
- existing unflattened points are unaffected;
- multi-worker interactions were not tested;
- `put_away` evidence is one interleaved pair and shows a substantial
  capture-ready cost when pages must be brought back;
- measurements are single-node nested-KVM measurements under cluster rules
  13, not universal performance claims.

## Why this matters to Tributary

Tributary captures failing machines and forks them for repair. That makes
the first-copy cost of captured machine state part of the product surface.
This prototype is directly aligned with that workflow: it demonstrates how a
capture can preserve exact newest memory while avoiding the extra memory of
superseded layer versions when a fork first resumes.

It also complements rather than duplicates the copy-up zap-batching patch:
copy-up batching reduces the execution cost after a resumed machine writes,
while capture flattening reduces the amount of memory a cold fork has to hold
in the first place.
