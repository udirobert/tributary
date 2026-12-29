A follow-up on the prototype, now rerun on virtax 0.1.26.

First, I found and fixed a lifecycle bug in my first version. The host-module merge replaces the region's chain references, but the merged-away layers remain listed in the module until their caller forgets them. `keep_short` handles that through `forget_merged_away`; capture flattening could not use the same path for the newest frozen layer because the flattened point never names that layer, so the cluster's ordinary give-up pass never learned that it existed. The result was one leaked host-module layer reference per flattened capture.

The fix is https://github.com/udirobert/virtax/commit/0a10e01c5dcf04c5ad19a2101970211be79227b3: once the merge succeeds, the capture path forgets the newest frozen layer it replaced. Older merged-away layers are already cluster-visible and stay on the ordinary whole-in-pool give-up path. The regression test now checks both sides of the lifecycle: the replaced frozen layer is forgotten, and hibernation is still not flattened; move-internal freezes are excluded by the same caller-requested capture gate. Focused own-point tests pass 9/9 with the exact 0.1.25 backport and 10/10 against 0.1.26; the same patch also applies cleanly to current `main` (`60c93fe04999d781a7672420bf049691bf0a8da2`).

Live evidence below is from a single-node boxd lab after upgrading control, worker, host module, guest bundle and `vx` to 0.1.26. The stock worker is the release binary; the flattening worker is the same release plus the three-patch series. The source machine is removed before the first copy, and every resumed copy verifies the newest byte of every workload page. After cleanup the host module returned to `in_memory=0, put_away=0, layers=0, regions=0` in every repetition.

### First-copy memory, 128/64/32 MiB shape, three interleaved repetitions

| first-copy `in_memory` delta | runs (MiB) | mean |
| --- | ---: | ---: |
| stock | 336.9, 337.2, 337.5 | 337.2 |
| flatten captures | 237.2, 237.4, 237.1 | 237.2 |

### First-copy memory, 1024/512/256 MiB shape, two interleaved repetitions

| first-copy `in_memory` delta | runs (MiB) | mean |
| --- | ---: | ---: |
| stock | 1928.0, 1928.2 | 1928.1 |
| flatten captures | 1149.7, 1149.2 | 1149.5 |

So at the larger shape the first copy held 778.7 MiB less memory here, 40.4% lower / 1.68x lower. The mechanism evidence is exact: every stock first copy had four host-module layers (three brought point layers plus its own) and ordered `Bring` with three memory layers; every flattened first copy had two (one brought point layer plus its own) and ordered `Bring` with one.

The storage cost is equally repeatable. In the small shape the three capture memory layers were granted `4+2+1` pool segments stock versus `4+4+4` flattened. At the large shape they were `18+9+5` stock versus `18+18+18` flattened.

### Capture cost

At the large shape, point-ready times were:

| capture | stock mean | flatten mean |
| --- | ---: | ---: |
| first (one layer; no merge) | 0.765 s | 0.796 s |
| second | 0.570 s | 0.957 s |
| third | 0.277 s | 1.170 s |

Point readiness is not guest pause. A heartbeat in the guest measured capture pauses that stayed in the tens of milliseconds in both configurations: means of about 46 vs 50 ms at the first capture, 32 vs 42 ms at the second, and 27 vs 27 ms at the third. I would still not generalize that beyond this host, but the merge itself did not create a multi-hundred-millisecond guest pause here; the visible cost is mainly the extra dense layer write before the point is ready.

### `put_away` smoke test

I also tried the large shape once in each configuration with `put_away` using a 4 GiB file and `keep = "512MiB"`. As you predicted, resident memory alone stops discriminating the two shapes:

| first copy after settle | stock | flatten captures |
| --- | ---: | ---: |
| `in_memory` | 500.2 MiB | 498.9 MiB |
| `put_away` | 1427.5 MiB | 650.4 MiB |
| total | 1927.7 MiB | 1149.3 MiB |
| create-to-running | 3.568 s | 1.714 s |

The capture-side cost became much worse, though: second/third point-ready times were 0.764/0.299 s stock versus 4.917/5.934 s with flattening. This is only one interleaved pair, so I would treat it as mechanism evidence rather than a stable performance number: once old pages are away, flattening has to materialize and write the dense newest-version layer again.

### Placement read

This makes capture-time flattening look like a clone-heavy choice rather than a default. If a point is never copied, the write/storage cost is paid for no benefit. If copies are expected, flattening at capture creates one representation every copy can share. Flattening when a worker first brings a chain avoids the cost for uncopied points, but a naive per-copy flatten duplicates that work for each copy and loses sharing between copies; sharing such a flattened representation across copies seems to need some cluster-visible association or cache. Flatten-on-request may be the cleaner semantic API, at the cost of more surface.

I can prototype the first-bring shape as a comparison if that would help the scoping. The capture-time version is now much better bounded: exact memory/IO benefit, exact storage-deduplication cost, pause evidence, lifecycle regression coverage, and an explicit `put_away` interaction.
