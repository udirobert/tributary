# Split-host virtax deployment notes

This note documents the deployment shape used for the counterfactual merge
replay. It is not a general virtax installation guide; the authoritative
installer documentation belongs to virtax. The point here is to make the
Tributary evidence topology understandable and reproducible.

## Shape

```text
private network, no public ingress for the virtax control plane

┌──────────────────────────────┐         ┌──────────────────────────────┐
│ control host                 │ private │ worker host                  │
│                              │ network │                              │
│ Tributary                    ├────────►│ virtax KVM worker            │
│ virtax control node          │         │ captured runtime point       │
│ evidence collection          │         │ copy-on-write gate disks     │
│ operator verification config │         │ no-network guest machines    │
└──────────────────────────────┘         └──────────────────────────────┘
```

The recorded run used two Frankfurt hosts: a small control machine and an
8 vCPU / 32 GiB-class worker. They were temporary experiment hosts and were
removed after the evidence export. Artifact identifiers refer to deleted
infrastructure.

## Deliberate constraints

- **One serving worker.** This permits a local file-backed storage pool and
  avoids making shared storage or live migration part of the proof.
- **No ingress node requirement.** Verification guests have no network device;
  there is no need to expose them publicly.
- **Private control endpoint.** The virtax API key remained on the control
  host. The public evidence includes machine/disk/point identifiers, never API
  credentials.
- **Fresh runtime point.** The Bun runtime binary was checksum-verified before
  being placed in the runtime image; the running machine was then captured as
  a virtax point.
- **Copy-on-write per candidate.** Even though every gate resumes the same
  point, each receives its own boot-disk copy.
- **Early teardown.** The run exported evidence first, then removed both
  temporary hosts. The runtime point and base disk remained only inside the
  virtax cluster until those hosts were destroyed.

## Why this topology matters

The original evidence demonstrated that Tributary could use virtax on a single
stock host. The split-host generation demonstrates a more realistic operating
model: the merge control plane and verification hypervisor are separate nodes
communicating over private infrastructure. That makes the worker readback in
`eval_results/virtax-split-inventory.json` meaningful evidence rather than a
process-local assertion.

It is still intentionally modest infrastructure. This is not presented as a
multi-worker cluster, a live migration demonstration, or a throughput
benchmark.

## Evidence linkage

- [`../eval_results/virtax-split-runtime.json`](../eval_results/virtax-split-runtime.json)
  — checksum-verified Bun runtime, created runtime disk, fresh captured point.
- [`../eval_results/virtax-split-inventory.json`](../eval_results/virtax-split-inventory.json)
  — control/worker inventory, worker health, runtime point, and empty machine
  list after cleanup.
- [`../eval_results/virtax-merge-replay.json`](../eval_results/virtax-merge-replay.json)
  — the counterfactual merge proof executed through that runtime point.
- [`VIRTAX_MERGE_REPLAY.md`](VIRTAX_MERGE_REPLAY.md) — the detailed experiment
  method and evidence boundaries.

## Reproduction guidance

For a reproduction, follow virtax's current server installation documentation
and keep the topology simple:

1. Create two Linux/KVM-capable hosts with private connectivity.
2. Install the virtax control node on the control host.
3. Enroll one worker host with a local file-backed pool.
4. Do not add ingress unless the workload genuinely needs inbound networking.
5. Provision the checksum-verified Bun runtime with
   `npm run provision:virtax`.
6. Prepare the pinned Hono target and export the exact
   `TRIBUTARY_VERIFY_COMMAND` recorded in the runtime evidence.
7. Run `npm run replay:virtax` with `VIRTAX_GATE_POINT_ID` and a fresh
   `VIRTAX_REPLAY_EVIDENCE` path.
8. Run `npm run check:virtax-replay` against the resulting artifact.
9. Inspect machine/disk inventory afterward and remove temporary hosts when
   finished.

Do not reuse an evidence output path. Do not treat a missing control, wrong
failure mode, timeout, incomplete cleanup, or inconsistent repeated round as a
successful merge-interaction proof; the correct result is inconclusive.
