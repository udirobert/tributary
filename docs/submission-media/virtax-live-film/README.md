# Tributary × virtax — the live-run film (1 January 2027)

This directory holds the authoritative recording behind the live-run film
linked in the hackathon hand-in: a single-take terminal recording of the
stateful repair replay executing on `virtax-lab`, the 8 vCPU / 32 GiB boxd
hackathon machine in Frankfurt.

## What the recording shows

1. The cluster starts clean — no machines, one runtime point.
2. The runtime point's shape is read back live: zero network devices.
3. The pinned Hono checkout (`52febbcc`, parent of the real merged
   regression) is clean.
4. `scripts/virtax-stateful-history-repair.ts` runs end to end while a
   cluster watcher prints machine and capture-point transitions as they
   happen: machines appear on the worker, the failure capture point is
   created, the fork is resumed, everything is removed.
5. The freshly written evidence artifact is read back: the base tree passes,
   the real merged regression fails with the three adapter mismatches, the
   memory probe survives capture + clone + hibernate wake with its counter
   advancing, the pristine repair passes, cleanup is total.
6. The independent checkers accept the new artifact and the copy-up
   kernel-patch evidence chain.

## Files

- `tributary-virtax-live-2027-01-01.cast` — the unedited asciinema v3
  recording (132×36). Replay it with `asciinema play <file>` or render it
  with `agg <file> out.gif`. This is the authoritative artifact: the film
  uploaded to YouTube is a rendering of exactly this recording, with a
  4-second title card before and after and idle gaps over three seconds
  capped for watchability. Nothing else was edited.
- The evidence artifact written in the recording is committed at
  `eval_results/virtax-stateful-history-repair-r3.json` — the third
  independent repetition of the stateful repair proof, and the first one
  captured on film. Its machine IDs, capture point and probe token are the
  ones visible in the recording.

## Verify

```sh
npm run check:virtax-stateful-history -- eval_results/virtax-stateful-history-repair-r3.json
asciinema play docs/submission-media/virtax-live-film/tributary-virtax-live-2027-01-01.cast
```

The tree hashes in the artifact are content-addressed and match the values
documented in `docs/VIRTAX_JUDGES.md`; the run visible in the recording is
therefore the same computation any reproduction on a virtax host must
produce. The virtax team can additionally confirm the machine IDs and time
window (2027-01-01 16:25 UTC) from the hosting control plane — see the
server-side verification invitation in the judge guide.
