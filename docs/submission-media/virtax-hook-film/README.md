# Tributary × virtax — the counterfactual hook film (1 January 2027)

This directory holds the authoritative recording behind the counterfactual
hook that opens the ledger film: "two green branches, one red merge."

## What the recording shows

A small fixture application — a pagination service — where two agents make
disjoint edits: agent A raises the default page size in `defaults.ts`,
agent B lowers the maximum page size in `limits.ts`. The invariant: the
default request must be accepted.

1. `git merge` combines the two branches cleanly — no textual conflict.
2. Every resulting tree then meets the same verification command, live and
   unedited: base passes (200), agent A passes (200), agent B passes (200),
   **the merged tree fails (400)** — the default page size now exceeds the
   maximum — and the repair passes (200).
3. The independent merge-replay checker accepts the artifact:
   `npm run check:virtax-replay -- eval_results/virtax-merge-replay.json`.

## What the fixture is — and is not

The fixture application is constructed: a minimal pagination service built
so that two individually-safe edits compose into a broken merge. The
verification is real, live and unedited: each tree is checked out and the
same command runs against it, on camera, in one take. This is exactly the
shape of the real merged regression the main replay reproduces against the
pinned Hono checkout — the fixture exists because it compresses the
counterfactual into sixty legible seconds, not because the effect needs
constructing; the same effect on the real tree is what the stateful repair
replay proves.

## Files

- `tributary-virtax-hook-2027-01-01.cast` — the unedited asciinema v3
  recording. Replay with `asciinema play <file>`. The film segment is a
  rendering of exactly this recording; idle gaps are compressed in the
  render and the film says so on screen.

- `hook-driver.sh` — the exact script that drove the recorded session,
  included so the construction of the fixture trees is transparent. It ran
  on the lab host; the paths are absolute to that machine.

## Verify

```sh
npm run check:virtax-replay -- eval_results/virtax-merge-replay.json
asciinema play docs/submission-media/virtax-hook-film/tributary-virtax-hook-2027-01-01.cast
```
