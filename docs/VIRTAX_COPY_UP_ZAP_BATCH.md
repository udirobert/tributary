# virtax core patch: batching copy-up unmaps for dense writes

This is Tributary's in-window contribution to the virtax core memory path. It is
separate from the product-level merge evidence: the merge replays use stock
virtax, while this patch investigates and improves a host-module cost that those
workloads expose.

Upstream issue:
[boxd-sh/virtax#2412](https://github.com/boxd-sh/virtax/issues/2412).
Tributary's final public technical comment with measurements and limits is
[issuecomment-8173645695](https://github.com/boxd-sh/virtax/issues/2412#issuecomment-8173645695); the immediately preceding comment explains the design in more detail. Upstream maintainer laurci's
[29 December response](https://github.com/boxd-sh/virtax/issues/2412#issuecomment-8178319345)
thanks the shape and figures, confirms that batching only the unmap avoids the
memory cost of upstream's speculative-copy-up experiment, and says virtax is
weighing the shape for nested-KVM hosts — while explicitly making no release
promise.

Patch branch:
[`udirobert/virtax@113943e`](https://github.com/udirobert/virtax/commit/113943e78415d5d186945dd71ac4ee8efca09a3f)
(`copy-up-zap-batch-v3`). Base: upstream virtax `main`
`e16fa162809ef631bdc10aac1d9501f014ade150`.

![Batch the unmap, not the copy-up](assets/virtax-copyup-patch.svg)

## The problem

After a machine point/freeze, pages that are still shared from below are write
protected. A write fault must copy the page up and remove the stale shared
mapping. On the base module, that removal is a separate `unmap_mapping_range`
and remote TLB flush for every 4 KiB page. Dense write-after-read workloads
therefore pay approximately one flush per page; parallel vCPUs amplify that
cost because the flushes are remote.

virtax 0.1.24/0.1.25 already removed the unnecessary unmap for pages the
machine itself had not read. The remaining cost is the true read-before-write
case: a resumed machine reads shared memory, then overwrites it.

## The patch shape

The patch batches the unmap, not the copy-up:

- it examines the aligned 8-page run around the faulting page;
- it batches only neighbouring pages whose `below` bits show that this same
  region may still map them from the frozen source;
- it does not copy speculative neighbours up, avoiding memory amplification;
- it clears the neighbours' `below` bits only after the zap has ended and
  before the faulting copy begins, preserving the module's documented
  unmap-before-copy ordering;
- it uses a density gate: a sparse first write still unmaps only its own page,
  while dense neighbouring writes use the batched run.

A page in an already zapped run can still be read later; the read maps it below
again and sets its bit. If it is then written, it is copied up and zapped as
needed. Correctness does not depend on predicting the future.

## Measured result

Machine-readable artifact:
[`eval_results/virtax-copyup/virtax-copyup-zap-batch.json`](../eval_results/virtax-copyup/virtax-copyup-zap-batch.json).
Validate it and every referenced evidence file with:

```sh
npm run check:virtax-copyup -- eval_results/virtax-copyup/virtax-copyup-zap-batch.json
```

Native pthread workload, 128 MiB shared anonymous mapping, write-after-read:

| guest vCPUs | base time | base flushes/page | patched time | patched flushes/page | speedup |
| ----------: | --------: | ----------------: | -----------: | -------------------: | ------: |
|           2 |   3.807 s |             1.001 |      1.896 s |                0.127 |   2.01x |
|           4 |   3.611 s |             1.002 |      1.812 s |                0.128 |   1.99x |
|           8 |   4.270 s |             1.003 |      1.960 s |                0.131 |   2.18x |

Sequential dense Python touch rows show the same mechanism: about
130.8–136.4 µs/page and 1.00 flush/page on base, versus 70.7–71.5 µs/page and
0.13 flush/page patched — roughly **47% lower cost / 1.9x faster**, with about
**87% fewer remote flushes**. The flush ratio is consistent with the 8-page
batch shape.

Sparse stride-8 control:

| metric               |     base |  patched |
| -------------------- | -------: | -------: |
| writes               |    8,192 |    8,192 |
| flushes/write        |    1.001 |    1.003 |
| copy-up memory delta | 37.1 MiB | 38.0 MiB |

The sparse control matters because the patch deliberately does not speculate in
memory: neighbours are unmapped only when density is already observed, and they
are not copied up.

## Correctness evidence

The patch adds an upstream-style hooked regression test,
`freeze::dense_copy_ups_unmap_their_run_without_copying_its_pages_up`. It
watches the module's zap hooks and checks that:

- a dense write's zap includes a neighbour in the same run;
- that neighbour is not copied up;
- an already batch-unmapped page does not zap again when written;
- a sparse first write includes no neighbour;
- only actually written pages are copied up.

Recorded result:
[`patched-dense-copyup-test.log`](../eval_results/virtax-copyup/patched-dense-copyup-test.log)
— **1 passed**.

Other checks:

- focused freeze subset: **9/9 passed**;
- custom capture/copy-up/remove interleaving: `exercise-ok`;
- full memory suite: **127/128 passed in 817 s**. The single failure was the
  host-wide free-memory noise assertion in
  `removal::nothing_is_left_once_everything_is_removed`; the module's own
  `held` readback was zero. The same removal test was rerun against the
  unpatched base module and failed there too
  ([`base-hooks-removal-test.log`](../eval_results/virtax-copyup/base-hooks-removal-test.log)),
  so it is disclosed as environmental noise rather than claimed as a clean
  full-suite pass.

## Method and honesty limits

Both modules were built from the same current-main tree and swapped on one boxd
Frankfurt host: nested KVM, AMD EPYC, 8 vCPU / 32 GiB, kernel `6.18.0-boxd6`,
virtax 0.1.25 services. KVM flush counters are whole-host counters; no other
machine ran during a benchmark row. The artifact records module/input and
output SHA-256 digests, exact commands, counters, and evidence-file hashes.

These are nested-KVM measurements, not a bare-metal estimate. The robust claim
is the mechanism-level reduction in remote flushes plus the measured improvement
in dense fault-dominated workloads, not a universal application speedup. The
density heuristic cannot know the future: an abandoned dense-looking run can
pay refaults on neighbours, but those neighbours are still not copied up and
therefore do not cause the memory amplification of speculative copy-up.

## Upstream response

Laurci measured the broader copy-up shape on bare metal and found no benefit
there because the dominant cost is the per-page fault exit rather than the
unmap/flush path. That negative result is important and does not contradict
this artifact: Tributary’s claim is deliberately scoped to nested KVM, where
the remote unmap/flush cost is much heavier and where many cloud machines run.
The maintainer response explicitly notes that distinction and says virtax is
weighing the batch-only-unmap shape for those hosts. It is engagement and
technical validation, not acceptance or a promise of release.

## Why this matters to Tributary

Tributary's stateful repair workflow intentionally captures failing machines
and resumes forks. That makes post-capture memory behavior part of the product
surface, not an implementation detail. This patch is a direct virtax-core
contribution in that surface: it reduces the cost of dense write-after-read
execution after a captured point while preserving the memory-sharing semantics
that make copy-on-write machine forks useful.
