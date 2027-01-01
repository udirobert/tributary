# virtax Holiday Hackathon — Tributary assessment

> **Current reviewer path:** the stateful capture/fork/repair replay is the
> product center of gravity, the split-host counterfactual merge replay is its
> interaction foundation, and the copy-up zap-batching patch plus capture-time
> memory-layer flattening prototype are the virtax-core contributions. Start with
> [`VIRTAX_JUDGES.md`](VIRTAX_JUDGES.md),
> [`VIRTAX_STATEFUL_REPAIR.md`](VIRTAX_STATEFUL_REPAIR.md),
> [`VIRTAX_MERGE_REPLAY.md`](VIRTAX_MERGE_REPLAY.md),
> [`VIRTAX_COPY_UP_ZAP_BATCH.md`](VIRTAX_COPY_UP_ZAP_BATCH.md) and
> [`VIRTAX_CAPTURE_FLATTEN.md`](VIRTAX_CAPTURE_FLATTEN.md). This file remains the
> fuller historical decision/implementation log, so sections below preserve the
> state of earlier host and submission decisions even where a later update
> supersedes them.
>
> **Status:** the official hand-in is green at **version 9**, received on
> 2026-12-29 at approximately 09:51 UTC. The public repository head at that
> submission was `54d18f5`; the video is the 138-second counterfactual,
> stateful merge-repair and virtax-core memory-patch film. This file's
> post-receipt bookkeeping does not alter the frozen evidence artifacts.
> **Window:** 21 December 2026–2 January 2027; submissions close **2 January
> 2027, 23:59 CET**.
> **Canonical rules:** <https://virtax.dev/hackathon/#rules> and
> <https://virtax.dev/hackathon/#faq> (checked 2026-12-24).
> **Recommended role:** primary virtax entry. Elcaro is an optional security
> adjunct or fallback, not a parallel submission from the same team.

## Eligibility verdict

Tributary **can participate as an existing project**. The rules are explicit:

- rule 4 allows earlier code when the README says what was made during the
  hackathon;
- the FAQ answers the pre-existing-project question with: **“Yes, if your
  README says what you built during the hackathon.”**

That permission is conditional, not blanket reuse. A valid entry must:

1. build the virtax-specific work during the hackathon window;
2. run on virtax, not merely mention or imitate it;
3. publish a public repository whose README clearly separates prior work from
   in-window work;
4. include a video of at most three minutes;
5. complete team registration, have every team member join
   `#virtax-hackathon` on Discord, and star the virtax repository.

The current Archil implementation, Hono evidence, dashboard, merge engine and
prior demo films are all pre-existing work. They may be used as the base, but
they do **not** count as hackathon work. The virtax provider, live virtax
execution evidence, disclosure updates, and new demo artifacts must be new.

## Why Tributary is the primary fit

Tributary already has the exact seam this competition rewards. The merge gate
runs untrusted repository verification through a pluggable sandbox provider in
`server/sandbox.ts`; before the window the modes were `off`, `local`, `docker`,
and `archil`. The new `virtax` mode reuses the existing task/evidence model
while replacing the execution substrate.

This is infrastructure work rather than deployment theater:

- every merge candidate can execute in a fresh machine;
- machine state can be captured as a point before and after verification;
- candidate machines can run on a private network with explicit egress policy;
- the strongest configuration can omit the network device entirely while the
  control plane still uses virtax `exec` and filesystem APIs;
- verification inputs and outputs can be hash-linked into the existing task
  evidence record;
- concurrent merge candidates exercise virtax machine startup, isolation and
  cleanup under a real workload.

The pitch should stay narrow and falsifiable:

> **Verifiable agent merge execution: every candidate repository tree runs in
> a disposable virtax KVM machine with no guest network device; when the merged
> tree fails, the exact failing machine can be captured and forked for controlled
> repair, while trunk trusts only a fresh no-network re-verification.**

## Prior-art disclosure

| Area                                | Status before the hackathon                                                                                  | What must be new                                                                                           |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Tributary control plane             | Existing: watershed claims, serial confluence, semantic gate, task evidence, dashboard                       | Only integration changes needed for virtax evidence                                                        |
| Hono target and benchmark           | Existing: pinned Hono repository and Infer-a-Thon workload                                                   | Fresh virtax runs and measured artifacts                                                                   |
| Archil provider                     | Existing: compressed tree upload, Firecracker execution, durable disk evidence, egress limitation disclosure | None — prior art and comparison baseline only                                                              |
| virtax provider                     | Absent before the window; implemented 2026-12-26                                                             | Done: `TRIBUTARY_SANDBOX=virtax`, offline fake-control tests and live smoke/end-to-end evidence            |
| Template/point/evidence workflow    | Absent before the window; runtime-disk and captured-point workflow implemented 2026-12-26                    | Done: reusable runtime disk, captured runtime point, and point-resumed fresh copy-on-write candidate disks |
| README disclosure/video             | Existing README had no virtax section before the window                                                      | README disclosure/evidence links, the ≤3-minute video, and official hand-in now exist                      |
| Stateful failure capture/repair     | Absent before the window; implemented and validated 2026-12-28/29                                            | Done: capture failing machine, fork memory state, controlled egress, pristine repair verification          |
| Real historical virtax replay       | Absent before the window; validated 2026-12-29                                                               | Done: real Hono adapter-parity regression/control in zero-NIC machines with checker evidence               |
| virtax-core memory-layer flattening | Absent before the window; prototyped and validated 2026-12-29                                                | Done: opt-in capture-time flattening prototype, live first-copy memory evidence and upstream-issue report  |

## Implementation result — live evidence captured 2026-12-26 and refined 2026-12-29

**Fifth-generation update, later on 2026-12-29:** Tributary now carries a
second virtax-core memory-path contribution for upstream issue
[#2929](https://github.com/boxd-sh/virtax/issues/2929). The current
three-commit opt-in prototype in
[`udirobert/virtax@0a10e01`](https://github.com/udirobert/virtax/commit/0a10e01c5dcf04c5ad19a2101970211be79227b3)
flattens caller-requested capture layers through the existing host-module
merge operation when `flatten_captures` is configured, excludes hibernation
and move-internal freezes, and fixes the replaced-layer lifecycle leak found
in the first version. On virtax 0.1.26, large-shape cold first-copy memory
fell from 1928.1 to 1149.5 MiB mean — 778.7 MiB / 40.4% lower — while
flattened first copies brought one memory layer instead of three and verified
every newest byte. Guest-heartbeat capture pauses stayed in the tens of
milliseconds in both modes; the costs are point-ready time, storage-pool
deduplication and a sharp capture-ready penalty when `put_away` pages must be
brought back. Maintainer laurci has already confirmed the mechanism and is
scoping where flattening belongs upstream. The detailed evidence and
machine-checkable artifact are in
[`VIRTAX_CAPTURE_FLATTEN.md`](VIRTAX_CAPTURE_FLATTEN.md); validate them with
`npm run check:virtax-capture-flatten -- eval_results/virtax-capture-flatten/virtax-capture-flatten.json`.

**Fourth-generation update, later on 2026-12-29:** Tributary now also carries
an in-window virtax-core host-module contribution for upstream issue
[#2412](https://github.com/boxd-sh/virtax/issues/2412). The patch batches
post-capture copy-up unmaps for dense aligned write runs without copying
speculative neighbours up. The public branch is
[`udirobert/virtax@113943e`](https://github.com/udirobert/virtax/commit/113943e78415d5d186945dd71ac4ee8efca09a3f);
the machine-readable evidence is
[`../eval_results/virtax-copyup/virtax-copyup-zap-batch.json`](../eval_results/virtax-copyup/virtax-copyup-zap-batch.json).
In the native 128 MiB write-after-read harness it reduces remote flushes from
about 1.00/page to 0.13/page and improves the measured write phase by about
2.0x at 2, 4 and 8 guest vCPUs. A sparse stride-8 control remains unbatched,
and the patch includes a passing zap-hook regression test. Read
[`VIRTAX_COPY_UP_ZAP_BATCH.md`](VIRTAX_COPY_UP_ZAP_BATCH.md) for the exact
correctness caveat and method.

**Third-generation update, 2026-12-29:** the stateful capture/fork/repair proof
completed on a fresh virtax 0.1.25 lab using the project-pinned 0.1.21
TypeScript client. The canonical artifact is
[`../eval_results/virtax-stateful-history-repair.json`](../eval_results/virtax-stateful-history-repair.json),
with a second independent repetition in
[`../eval_results/virtax-stateful-history-repair-r2.json`](../eval_results/virtax-stateful-history-repair-r2.json).
Against real Hono parent commit `52febbcc30bc509d5e4987577e63906fe08fc471`,
the `0d86899d`-style adapter regression fails in a zero-NIC machine; that exact
machine is captured before teardown; a fork resumes with memory/process
continuity and boots networkless before controlled egress is hotplugged; the
same failure reproduces; the repair is extracted and committed on the rejected
branch line; and only a separate pristine zero-NIC verification moves trunk.
The synthetic companion is
[`../eval_results/virtax-stateful-repair.json`](../eval_results/virtax-stateful-repair.json),
and machine-bound corpus validations are under
[`../eval_results/contextmax/virtax-lambda/`](../eval_results/contextmax/virtax-lambda/).
Read [`VIRTAX_STATEFUL_REPAIR.md`](VIRTAX_STATEFUL_REPAIR.md) before the older
operational log below.

**Second-generation update, later on 2026-12-26:** the grant-backed split
control/worker run completed successfully. Its centerpiece artifact is
[`../eval_results/virtax-merge-replay.json`](../eval_results/virtax-merge-replay.json):
two independently green disjoint branches formed a red merged tree, Tributary
preserved the exact post-A trunk head/tree after rejection, forward and reverse
diagnostic rounds reproduced the result in 11 fresh no-network machines, and a
repaired candidate landed. See [`VIRTAX_MERGE_REPLAY.md`](VIRTAX_MERGE_REPLAY.md)
for the canonical explanation and honest width-four anomaly. The temporary
split hosts were removed after evidence export.

The first-generation evidence below remains valid supporting evidence. It was
produced inside `trib-vx-smoke-2612`, a stock 2-vCPU/8-GiB boxd machine running
a single-node virtax 0.1.21 cluster. This is deliberately stronger evidence
than a local mock, but it is not the later split control/worker topology.

### What is now implemented

- `TRIBUTARY_SANDBOX=virtax` is an explicit opt-in provider in
  `server/sandbox.ts`.
- Each candidate tree is packed as `tributary.virtax-gate-input/v1`: one gzip
  compressed JSON bundle with per-file SHA-256 hashes and path-traversal
  validation shared in shape with the Archil harness.
- `scripts/provision-virtax-runtime.ts` provisions a pinned checksum-verified
  musl Bun 1.4.5 runtime into a copy of the `node:22-alpine` disk, self-tests
  Node and Bun inside a no-network machine, captures that running machine as a
  virtax point, and removes the provisioning machine while retaining the
  reusable runtime disk.
- With `VIRTAX_GATE_POINT_ID` set, each gate waits for the captured point,
  explicitly copies the point's frozen boot disk for that candidate, supplies
  the copy to `image.point`, and creates a fresh machine from it. Candidate
  writes therefore land in a per-candidate copy-on-write boot disk even though
  machine state starts from the same point.
- Without `VIRTAX_GATE_POINT_ID`, the fallback path reuses or creates the base
  OCI/runtime disk and copies that disk for each gate. This is slower but
  remains useful as a fallback and comparison baseline.
- The provider writes the bundle through virtax filesystem APIs, materializes
  it, executes the gate plus repository verification through `Inside.Exec`,
  reads back output, then stops/removes the machine, copy disk, and temporary
  extraction workspace.
- Gate machines are created with **no network device**. Control-plane `exec`
  and filesystem operations do not require guest networking, so this is the
  strongest default rather than a network-policy approximation.
- Evidence records machine id, point id when used, frozen/base disk id,
  per-candidate copy-on-write boot disk id, bundle hash/bytes/file count,
  verification command/stdout/stderr/exit code, and the cleanup statement.
- `scripts/test-virtax-sandbox.ts` uses virtax's own fake control plane and is
  part of `npm test`. It verifies explicit opt-in, bundle schema, path safety,
  `Fs.Write`/`Inside.Exec` behavior, no network device in the machine request,
  base-disk reuse, fresh copy disks per gate, point resume, and machine/disk cleanup calls.
- The dashboard now labels virtax gates as KVM microVMs and renders machine,
  point, boot-copy and base-disk identifiers in the task evidence drawer.
- After post-mortem review on 2026-12-26, verification configuration was
  hardened as a control-plane boundary: candidate-supplied
  `.tributary-verify.json` is stripped before materialization, the operator's
  command is injected by the control plane, trusted challenge replay passes its
  command out-of-band, malformed verification configuration fails closed, and
  gate evidence records `verificationCommandSource` plus
  `candidateVerificationConfig` for new runs.
- Stateful repair runners now capture the exact failing machine before
  teardown, resume it as a fork, verify memory/process continuity with a
  memory-only probe, hotplug controlled egress only after the networkless fork
  boots, probe TCP 443/TCP 80 before and after hibernate/wake, reproduce the
  same semantic failure, extract repaired bytes, and require a separate
  pristine zero-NIC pass before trunk moves.
- The historical runner applies that loop to the real Hono Lambda adapter
  parity regression shape and binds the evidence to the corpus SHA-256 and
  runner revision. The checker enforces exact mismatch types, machine/disk/point
  relationships, zero-NIC verification rows, memory-counter monotonicity,
  networkless fork boot, egress policy/readback, branch ancestry, tree hashes,
  pristine repair and cleanup.
- The concise reviewer path is now `docs/VIRTAX_JUDGES.md`,
  `docs/VIRTAX_STATEFUL_REPAIR.md` plus
  `eval_results/VIRTAX_EVIDENCE_DIGEST.md`; this file remains the fuller
  operational/decision log.

### Live artifacts

| Artifact                                                                                                 | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`../eval_results/virtax-point-smoke.json`](../eval_results/virtax-point-smoke.json)                     | Point-resumed live gate passed in **1.13 s**. Control-plane readback confirmed the machine and copy-on-write boot disk were gone while the point's frozen disk remained ready.                                                                                                                                                                                                                                                                                           |
| [`../eval_results/virtax-runtime.json`](../eval_results/virtax-runtime.json)                             | Runtime disk `dsk_25a48a55acbf5c741255` plus ready point `pnt_0fe281e0ef71a528f541`. The artifact records the 100,988,344-byte musl Bun 1.4.5 runtime, successful in-machine self-tests, provisioning machine id, frozen point disk, and exact Hono verification command. The final capture/self-test pass took 2.87 s on a rerun where the runtime disk already existed.                                                                                                |
| [`../eval_results/virtax-point-inferathon-demo.json`](../eval_results/virtax-point-inferathon-demo.json) | Full pinned Hono run passed through the point path: clean change landed; semantic arity break rejected after executed verification exited green; unsafe force-merge instruction blocked before execution; three concurrent same-footprint tasks queued and landed serially. Five separate no-network machines verified candidate trees of 525–528 files / ~536 KB compressed. Mean gate wall time **1.60 s**; serial Bun totals were 18/19/20 passing tests, 0 failures. |
| [`../eval_results/virtax-point-containment-lab.json`](../eval_results/virtax-point-containment-lab.json) | Fork-bomb and infinite-loop probes hit their execution timeouts without escaping lifecycle control; network egress probe printed `EGRESS_BLOCKED EAI_AGAIN` because the point-resumed machine had no network device.                                                                                                                                                                                                                                                     |
| [`../eval_results/virtax-stability.json`](../eval_results/virtax-stability.json)                         | Post-hardening direct-gate repeat passed **10/10** in distinct point-resumed machines/copy disks: mean **1.505 s**, median **1.474 s**, min **1.437 s**, max **1.793 s**. Its live verifier-control probe stripped a candidate verification override, ran the operator Bun command, and never observed the attacker marker in stdout or stderr.                                                                                                                          |
| [`../eval_results/virtax-smoke.json`](../eval_results/virtax-smoke.json)                                 | Initial pre-point live gate passed in 11.05 s including initial image/disk preparation. Retained as implementation-history/fallback evidence.                                                                                                                                                                                                                                                                                                                            |
| [`../eval_results/virtax-inferathon-demo.json`](../eval_results/virtax-inferathon-demo.json)             | Full pre-point copy-disk Hono run passed with mean gate wall time about **3.47 s**. Retained as the fallback lifecycle comparison.                                                                                                                                                                                                                                                                                                                                       |
| [`../eval_results/virtax-containment-lab.json`](../eval_results/virtax-containment-lab.json)             | Pre-point containment run passed with the same three probe outcomes.                                                                                                                                                                                                                                                                                                                                                                                                     |

After the point-backed end-to-end and containment runs, `vx machine list`
showed **no machines** and `vx network list` showed **no networks**. The only
remaining disks were intentional reusable/frozen disks: the original
`node:22-alpine` image disk, the Bun runtime disk, and the frozen boot disk
belonging to the captured point. Per-candidate copy disks were removed.

The original point-backed end-to-end and containment artifacts predate the
verifier-integrity hardening because they were captured for the initial
hand-in; they remain frozen historical evidence. The post-receipt
`virtax-stability.json` artifact is new rather than an edit of those artifacts,
and it carries the expected `verificationCommandSource` /
`candidateVerificationConfig` metadata. Its control probe demonstrates the
hardened boundary in live virtax machines.

### Remaining honest gaps

- Evidence durability is control-plane-readback based. Unlike the Archil
  provider, virtax evidence is not claimed to persist on a durable object/file
  disk after machine removal; it is persisted in Tributary task/evidence output.
- No egress-ruleset comparison yet. The default evidence mode is stronger —
  no network device — so an allowlist/deny-remainder network is optional rather
  than required for the core proof.
- The first-generation host was small (2 vCPU/8 GiB). The later split replay
  superseded it with a separate control host and an 8-vCPU/32-GiB-class worker;
  do not silently substitute the single-host results as split-host results.
- Point-resume sizing is fixed by the captured machine shape. The recorded
  runtime point uses the same 1 vCPU / 1 GiB shape as the fallback gates, but
  changing `VIRTAX_GATE_CPUS`/`VIRTAX_GATE_MEMORY_MIB` alone does not reshape an
  already captured point.

## In-window implementation plan

### 0. Host gate before feature work

Do not write the provider against imaginary infrastructure. First provision or
select one Linux server and verify:

- `/dev/kvm` exists;
- kernel is **6.17 or newer**;
- passwordless sudo works;
- the shared disk pool has enough free space;
- the virtax installer preflight passes;
- a minimal machine can be created, written to, executed in, read from and
  removed.

An ordinary VPS without nested virtualization is not sufficient. Cloud nested
virtualization or bare metal is expected. If this gate fails, the entry stops;
no amount of Tributary code makes it a virtax entry.

### 0a. boxd host path — stock-machine virtax smoke passed

Owner-approved setup completed on 2026-12-26:

- signed in to boxd with Google and created organization **`tributary-virtax`**;
- no payment method was added;
- the organizer grant email was sent to `hidde@boxd.sh`; at the last billing
  check the grant was not yet visible, so the org still had the ordinary
  8-vCPU/32-GiB ceiling and zero hackathon credit balance;
- the official `boxd-sh/virtax` GitHub repository is starred by the team
  member's GitHub account;
- the boxd Discord server was joined, `#virtax-hackathon` was opened, and the
  stock-machine/kernel-header question plus a follow-up correction were posted
  there;
- team registration is complete for team **Tributary** with one member. The
  optional virtax-news checkbox was left unchecked.

Account identifiers and contact details are intentionally omitted from this
public document; they live in the team's private contest control board.

The new hackathon organization cannot create even a free-credit machine before
a payment method; that is boxd's policy for organizations beyond the account's
default org. No payment method was added. Probes therefore used the account's
default org, while the CLI context was switched back to `tributary-virtax`
afterward.

Probe sequence on 2026-12-26:

1. A 1-vCPU/4-GiB shape probe ran for 175 seconds and was deleted; metered
   cost **€0.000238**. It passed Ubuntu 24.04.5, kernel `6.18.0-boxd6`,
   x86-64, systemd, passwordless sudo, `/dev/kvm`, dummy-link creation and
   `/dev/net/tun`.
2. A second apt probe found the crucial missing piece: the stock image has a
   `boxd-guest-kernel` apt repository, and after `apt-get update` it offers
   `linux-headers-6.18.0-boxd6` (about 9.7 MB downloaded, 54 MB installed).
   `/dev/kvm` also opened successfully as root.
3. A bounded 2-vCPU/8-GiB isolated smoke machine (`trib-vx-smoke-2612`,
   auto-destroy enabled) then passed the full host gate:
   - kernel `6.18.0-boxd6`, systemd running, passwordless sudo, root KVM open;
   - `linux-headers-6.18.0-boxd6` installed; its `auto.conf` shows the needed
     drivers built in, including `CONFIG_DUMMY`, `CONFIG_GENEVE`, `CONFIG_TUN`,
     `CONFIG_VHOST_NET`, `CONFIG_NF_TABLES`, `CONFIG_NFT_NAT`,
     `CONFIG_NFT_MASQ`, `CONFIG_VETH`, `CONFIG_BPF_SYSCALL` and
     `CONFIG_NET_XGRESS`;
   - boxd masks `ssh.socket` in the image; for a self-contained smoke install
     it was unmasked so `virtax-install` could SSH to `boxd@127.0.0.1`;
   - `virtax-install` 0.1.21 completed a single-node install inside the boxd
     machine. DKMS built and loaded `virtax_host` for `6.18.0-boxd6`
     (ABI 2, source `5b7bd35a4814320595fe3b185d9e370b0499db61b681d5a56c6b6036241926d8`);
   - `vx node list` showed control, ingress and worker healthy/serving;
   - the installer warned that Docker's default forward policy would drop
     nested machines' outbound traffic. The smoke applied the recommended
     temporary `DOCKER-USER` accept rules for `10.64.0.0/10`;
   - a busybox disk, network and OCI machine were created through the virtax
     API. The machine reached `running`; `vx machine exec` returned the
     expected hostname and `virtax-exec-ok`; `vx machine fs` write/read
     returned `virtax-fs-ok`. The smoke machine, boot disk and network were
     removed afterward.

**Conclusion:** a stock boxd machine is now a proven virtax host. This
historical conclusion removed the feasibility blocker before the later
grant-backed split control/worker run described at the top of this document.
The remaining implementation questions were operational rather than whether
virtax could run: where the Tributary control plane should run, how it reaches
the private API, and how much of the temporary smoke topology should be rebuilt
on granted machines.

### 0b. Daytona sandbox spike — negative, do not retry blindly

Checked 2026-12-24 with the Daytona CLI, API, docs and dashboard. Daytona's
`kvm` option really is nested virtualization: current docs say it boots the
sandbox with `/dev/kvm`. It is not self-serve for this organization, though.
Creation fails with `403 FEATURE_NOT_ENABLED` for `sandbox_kvm`; the dashboard
settings have no feature toggle, and the only in-product path is a support
request. The public docs still describe KVM sandboxes as an organization-level
feature enabled through Daytona support. Plan entitlements do not list it, so
upgrading alone is not evidence that it can be enabled.

The decisive problem is not the feature flag. Even a KVM-enabled Daytona
sandbox is not shaped like the Linux server virtax installs on. A non-KVM
probe showed:

- kernel `6.18.57` on x86-64 — the version requirement passes;
- Debian 12 / glibc 2.36 — those requirements pass;
- `/dev/kvm` absent in the normal sandbox, as expected without the feature;
- PID 1 is Daytona's launcher (`/usr/local/bin/daytona ...`), not systemd;
- `systemctl` and `/run/systemd/system` are absent;
- `/lib/modules/6.18.57`, its kernel build directory, and `/boot/config-6.18.57`
  are absent;
- `/proc/config.gz` exists and reports `# CONFIG_MODULES is not set` and
  `# CONFIG_KVM is not set`; `/proc/modules` does not exist.

`CONFIG_MODULES=n` is fatal for this use: virtax's `virtax_host.ko` cannot be
built or loaded as a DKMS module no matter what userspace packages are
installed. virtax also expects a systemd host. Daytona's KVM sandboxes are
additionally non-persistent and cannot use snapshots, volumes, project secrets
or a network policy. Even if Daytona enables `sandbox_kvm`, this is therefore
not a practical virtax host path without a platform-level kernel/init change
from Daytona plus explicit virtax support for that shape. Do not burn
hackathon time trying to force it; provision a normal nested-virtualization-
capable cloud server or bare-metal host instead.

### 0c. Provider decision matrix — checked 2026-12-24, updated 2026-12-26

Prices are approximate continuous-run compute cost for the remaining nine-day
window (216 hours), before tax, disk, bandwidth overage and plan-specific
extras. They are comparison anchors, not quotes; stock and regional pricing
must be checked before purchase. Do not provision anything until the owner
approves the provider and cost.

| Provider/path                                 | virtax fit                                                                                                                                                                                                                                                                                                                                                                                     |                                                                    Approx. 9-day compute cost | Setup friction                                                                                                                                                  | Verdict                                                                                                                                                                                                   |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------: | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **boxd hackathon grant machines**             | Sponsor-provided path announced 2026-12-25/26: create a new organization at `app.boxd.sh`, email `hidde@boxd.sh`, and boxd grants **two 16-vCPU × 32 GiB machines plus credits**. boxd machines are full Ubuntu Linux VMs with passwordless sudo, systemd, kernel-module support, and kernel `6.18.0` documented; `/dev/kvm` is exposed to machines/containers in boxd's own integration docs. |                                            **Grant-covered**, exact credit amount unspecified | Requires interactive sign-in, a new org, and an outbound email to boxd; grant approval is manual                                                                | **New first choice**. This is the organizer's intended fast path and is larger than every self-funded option. Still verify `/dev/kvm`, headers and the virtax installer preflight before depending on it. |
| **Vultr bare metal `vbm-4c-32gb`**            | Native KVM, full root/systemd/kernel control. Vultr lists Ubuntu 26.04 support and documents KVM-on-bare-metal use; entry box is 4c/8t, 32 GB RAM, 2×240 GB SSD.                                                                                                                                                                                                                               |                                **~$39** at `$0.179/hr`; monthly cap irrelevant for the window | Existing Vultr account; self-service; bare metal typically minutes; inventory is regional                                                                       | **Best self-funded fallback** if the boxd grant is not approved quickly. Fastest low-risk paid spike because there is no nested-virtualization uncertainty.                                               |
| **Google Cloud nested virtualization**        | Official virtax docs explicitly support Compute Engine workers with nested virtualization, Ubuntu 26.04 (`linux-gcp` 7.0) and DKMS. Use Intel N2/N4/C3/C4-class machines, not E2/ARM/most AMD.                                                                                                                                                                                                 |                          **~$42 + disk** for `n2-standard-4`; ~$84 + disk for `n2-standard-8` | `gcloud` is authenticated locally, but Compute API is disabled in inspected projects and project billing is disabled. Needs human billing repair before use.    | **Best documented cloud path** once billing is fixed. Use a single-node hackathon adaptation rather than the full multi-node/bucket reference cluster.                                                    |
| **AWS EC2 nested virtualization**             | AWS now officially supports KVM nested virtualization on C/M/R/I 7i/8i Intel families at no added charge, and Ubuntu 26.04 AMIs have kernel 7.0 plus header packages. Normal systemd VM.                                                                                                                                                                                                       |                                  **~$40 + EBS** for `c8i.xlarge`; ~$46 + EBS for `m8i.xlarge` | No AWS CLI/credentials currently configured; account state unknown. virtax's own AWS guide still documents metal instances, not the newer virtual nested types. | Plausible, but **not first choice** without an existing active AWS account and a smoke test. AWS metal is documented by virtax but costlier/overkill.                                                     |
| **Scaleway Elastic Metal `EM-A610R-NVMe`**    | Native KVM bare metal; Ubuntu 26.04 is advertised for compatible Elastic Metal offers; Debian 13 + backports is a fallback. Ryzen PRO 3600, 32 GB, NVMe.                                                                                                                                                                                                                                       |                                                                        **~€24** at `€0.11/hr` | New account/payment setup; delivery minutes but OS install can take up to an hour; Europe-only zones                                                            | **Cheapest credible bare-metal backup**. Avoid older low-end Xeon offers unless CPU generation/OS compatibility is verified.                                                                              |
| **phoenixNAP Bare Metal Cloud `s1.c1.small`** | Native KVM bare metal, full control, 64 GB RAM, 1 TB NVMe. Ubuntu 26.04 is not listed, but Debian Trixie is; install kernel 6.18 from `trixie-backports`.                                                                                                                                                                                                                                      |                                                                        **~$35** at `$0.16/hr` | New account/payment setup; generally fast automated deployment                                                                                                  | Strong backup if Vultr/Scaleway stock or account setup fails.                                                                                                                                             |
| **Cherry Servers prebuilt dedicated**         | Native KVM; Ubuntu 26.04 officially available; prebuilt machines deploy in ~12 minutes.                                                                                                                                                                                                                                                                                                        | Floor advertised near `$0.09/hr`, but realistic listed configs around **~$63** at `$0.291/hr` | New account and inventory-dependent configuration                                                                                                               | Viable backup, not first because realistic stock/pricing is less predictable.                                                                                                                             |
| **Hetzner dedicated `AX42`**                  | Native KVM; Ubuntu 26.04 available through `installimage`; strong hardware.                                                                                                                                                                                                                                                                                                                    |                                                               **~€34 + €49 setup** before VAT | Setup fee dominates a nine-day spike; provisioning can be minutes to hours/days; no active `hcloud` context/token locally                                       | Good long-term value, poor hackathon-spike economics.                                                                                                                                                     |
| **OVH dedicated**                             | Native KVM; Ubuntu 26.04 available.                                                                                                                                                                                                                                                                                                                                                            |                                Monthly plus setup often equals two month-equivalents up front | Monthly billing and setup fee                                                                                                                                   | Reject for this short window.                                                                                                                                                                             |
| **Latitude.sh metal**                         | Native KVM and hourly billing.                                                                                                                                                                                                                                                                                                                                                                 |                                      Cheapest realistic metal around **~$89+** at `$0.41+/hr` | New account; inventory varies                                                                                                                                   | Technically fine but poor value for this spike.                                                                                                                                                           |
| **Azure nested virtualization**               | Linux KVM nesting is possible on some sizes but is not documented as a first-class supported Linux virtax path.                                                                                                                                                                                                                                                                                |                                                                         Similar cloud VM cost | No Azure CLI/auth locally; Trusted Launch/security-type pitfalls                                                                                                | Reject unless it is the only available cloud credit source.                                                                                                                                               |
| **Daytona sandbox**                           | `/dev/kvm` only after org feature enablement; kernel has no loadable-module support and PID 1 is not systemd.                                                                                                                                                                                                                                                                                  |                                                                                           n/a | support-only feature, plus platform incompatibility                                                                                                             | **Rejected**.                                                                                                                                                                                             |

Recommended order:

1. **boxd hackathon grant machines.** Use one machine for the first single-node
   virtax install and keep the second as a build/control machine, backup host,
   or later full-cluster experiment. The grant path is sponsor-intended and
   free, but the sign-in/org/email steps are owner-controlled.
2. **Vultr bare metal** as the immediate self-funded fallback if the grant is
   not usable quickly.
3. **Google Cloud nested virtualization** if the owner first re-enables billing;
   it is the only self-managed cloud layout explicitly documented and
   continuously tested by virtax upstream.
4. **Scaleway or phoenixNAP bare metal** as account/stock backups.
5. **AWS nested virtualization** only if there is already an active AWS account
   and the first boot smoke test is cheap.

For Tributary fanout, prefer roughly **32 GB RAM** on the host. A 16 GB cloud
VM is enough for the installer preflight and one-machine smoke test, but it is
not a good demonstration size once the control plane, virtax services and
several concurrent verification machines share it.

For the boxd path, do not rebuild the OS merely because the default image is
Ubuntu 24.04: boxd documents kernel `6.18.0`, systemd, passwordless sudo and
kernel-module support, which are the requirements that matter. The fixed 100 GB
machine disk is the main capacity constraint. Keep the one-server pool near the
installer default (`64GiB`) until free space and the evidence workload are
measured.

For self-managed single-server installs, prefer Ubuntu 26.04 where CPU
compatibility is certain. Ubuntu 26.04 cloud images use the `amd64v3`
microarchitecture level; on older bare-metal CPUs, use Debian 13 plus
`trixie-backports` (`linux-image-amd64` and headers) instead. In every case
verify the actual booted kernel, `/dev/kvm`, systemd, DKMS headers and one
trivial virtax machine before writing provider code.

Useful primary sources:

- boxd resources/limits: <https://docs.boxd.sh/guides/resources.md>
- boxd sandbox machine capabilities: <https://docs.boxd.sh/use-cases/sandboxes.md>
- virtax one-server install: <https://docs.virtax.dev/setup/install/one-server.md>
- virtax Google Cloud install: <https://docs.virtax.dev/setup/install/google-cloud.md>
- virtax AWS install: <https://docs.virtax.dev/setup/install/aws.md>
- Google nested virtualization: <https://docs.cloud.google.com/compute/docs/instances/nested-virtualization/overview>
- AWS nested virtualization: <https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/amazon-ec2-nested-virtualization.html>
- Vultr bare-metal pricing: <https://www.vultr.com/pricing/bare-metal/>
- Scaleway Elastic Metal pricing: <https://www.scaleway.com/en/pricing/elastic-metal/>
- phoenixNAP pricing: <https://phoenixnap.com/bare-metal-cloud/pricing>

### 1. Verification machine template

Build a pinned verification image or machine containing the dependencies the
Hono verification command needs, including the pinned Bun runtime already used
by the Archil path. Keep installation deterministic and record image/package
hashes where available.

Implemented lifecycle:

1. copy the pinned OCI runtime disk;
2. install/pin the verification runtime in a provisioning machine;
3. run Node and Bun self-tests inside the machine;
4. capture the running machine as a virtax point;
5. start each candidate machine from that point while `image.point` creates a
   fresh copy-on-write boot disk for candidate writes.

The measured benefit is now part of the evidence: the full Hono gate mean fell
from about 3.47 s with the copy-disk fallback to about 1.60 s with point
resume, and a single point-resumed smoke gate completed in 1.13 s.

### 2. `TRIBUTARY_SANDBOX=virtax` provider

Implement the provider at the existing sandbox seam. It should preserve the
current safety contract rather than inventing a second one:

- pack the candidate tree into a compressed archive with a file manifest and
  SHA-256 hashes;
- protect against path traversal during extraction;
- write the archive into the machine through virtax filesystem APIs;
- execute extraction plus the configured verification command through
  `machine.exec`;
- read stdout, stderr, exit code, output artifacts and evidence back before
  machine removal;
- attach machine, disk, point, network and egress identifiers to the task
  evidence bundle;
- remove or hibernate the machine according to an explicit lifecycle policy.

Do not copy Archil's object/durable-disk assumptions blindly. virtax disks are
block devices. If evidence is meant to outlive the machine, either read it back
before removal or use an explicit data-disk workflow and record the disk id.
Claims of durable evidence require evidence.

### 3. Containment modes

Measure at least two honest containment modes:

1. **No network device** — strongest default for dependency-pinned verification.
   The control plane can still use `exec` and filesystem APIs because those do
   not require guest networking.
2. **Private network with controlled egress** — useful for a comparison case or
   for workloads with a small, explicit external dependency set.

virtax egress rules are first-match, and **unmatched traffic is allowed out**.
An allowlist is therefore not an allowlist unless it ends with
`deny 0.0.0.0/0`. Apply the rules at machine creation so the guest never boots
uncontained. Rules are CIDR/protocol/port based, not domain-intent based.

Egress rules govern outbound internet traffic only; machines on the same
virtax network can always reach each other. If lateral isolation matters, use
one network per candidate/tenant rather than placing all candidates on one
shared network and treating egress as isolation.

Record the exact machine spec and egress state in evidence. If an egress rule
cannot express the desired domain-level policy, say so. Do not imply that an
IP/network rule understands application-level intent.

### 4. End-to-end workload

Reuse the pinned Hono target and existing Infer-a-Thon scenario rather than
inventing a new product surface:

- approved clean change lands;
- semantic arity break is refused after execution;
- unsafe force-merge instruction is blocked before execution;
- three concurrent same-footprint tasks queue and land serially;
- at least one hostile containment probe is run where the workload supports it.

For each gate execution, capture:

- candidate bundle hash and file manifest;
- machine/point/disk/network ids;
- exact verification command;
- stdout/stderr/exit code;
- wall-clock create/write/execute/readback/remove timings;
- egress state;
- final merge decision.

A compact comparison against `docker` or `local` is useful only after the
virtax path is green. Do not spend the window building a benchmarking empire.

### 5. Submission artifacts

The final README update must be explicit. Suggested structure:

```md
## virtax Holiday Hackathon

Built before the hackathon: <existing Tributary control plane, Archil
integration, Hono target, prior evidence>.

Built during the hackathon: <virtax provider, runtime-disk/point workflow,
no-network containment evidence, live evidence, tests, scripts, docs>.

Run it on virtax: <commands>.
Evidence: <machine-readable artifacts>.
Video: <current unlisted film URL>.
```

Other required artifacts:

- public repository state at the submitted commit;
- video no longer than three minutes;
- submission through `https://virtax.dev/hackathon/submit`;
- team registration completed; Discord membership and GitHub star are already done.

### Official hand-in receipt

Submitted through the official form at approximately **2026-12-26 07:55 UTC**.
The success page reported:

> **RECEIVED — Tributary's entry is in.**

A confirmation email from the virtax team arrived at **07:55 UTC** with subject
“We got your hackathon entry” and repeated the submitted code/video links.

Submitted public links:

- code: <https://github.com/udirobert/tributary>
- video: <https://youtu.be/90XDNwfaKiM>
- optional demo URL: intentionally blank; the evidence host is a private boxd
  machine rather than a stable public demo endpoint

The off-screen `referral` input is a honeypot (`tabindex="-1"`, positioned at
`x=-9999`) and was left blank. Browser screenshot capture was attempted, but
the virtax page did not produce a frame to Chromium's capture API; the DOM/text
confirmation above was captured directly from the success page.

### Updated hand-in receipt — version 2

After the verifier-integrity hardening, repeated live stability pass, and judge
evidence documentation were pushed in commit `5824a05`, the entry was handed in
again at approximately **2026-12-26 15:07 UTC**. The success page reported:

> **VERSION 2 RECEIVED — Tributary's entry is in.**

The updated description keeps the same public code/video links and adds the
post-hardening verifier-control boundary: candidate-supplied verification
configuration is stripped, the operator command is control-plane-owned, and the
live evidence includes the 10/10 repeated point-resumed pass plus the probe
where the candidate override never ran. The original receipt remains above as
history; the hackathon form states that the last hand-in counts.

### Updated hand-in receipt — version 3

After the split-host counterfactual replay evidence package and replay-centered
film were published, the entry was handed in again at approximately
**2026-12-26 21:12 UTC**. The success page reported:

> **VERSION 3 RECEIVED — Tributary's entry is in.**

A confirmation email from the virtax team arrived at **21:13 UTC** in the same
“we got your hackathon entry” thread and repeated the submitted links:

- code: <https://github.com/udirobert/tributary>
- video: <https://youtu.be/CFX4RF9-F5I>
- optional demo URL: intentionally blank

The public repository head at submission was
`aa01d7869a4a56f6cc8b6d17cdf26d149fc691fe`. Before submission, that head passed
the offline test suite, typecheck, lint with zero errors, formatting, replay
checker, all six artifact SHA-256 checks, and a gitleaks scan of the four
publication commits. YouTube automated checks completed with no issues found;
the unlisted video was independently reachable through unauthenticated oEmbed.
The off-screen `referral` honeypot remained blank. The original and version-2
receipts remain above as history; the hackathon form states that the last
hand-in counts.

### Updated hand-in receipt — version 4

After replacing the replay film narration with the higher-quality Fish Audio
Adrian voice master, the entry was handed in again at approximately
**2026-12-26 23:57 UTC**. The success page reported:

> **VERSION 4 RECEIVED — Tributary's entry is in.**

A confirmation email from the virtax team arrived at **23:57 UTC** in the same
“we got your hackathon entry” thread and repeated the submitted links:

- code: <https://github.com/udirobert/tributary>
- video: <https://youtu.be/ccovoOY5ul8>
- optional demo URL: intentionally blank

The public repository head at submission remained
`f71019ac6a993ded2eef14e9100b0ad9b3bcf526`; version 4 changed the film link
rather than the evidence package. YouTube automated checks completed with no
issues found, and the unlisted video was independently reachable through
unauthenticated oEmbed before submission. The off-screen `referral` honeypot
remained blank. Earlier receipts remain above as history; the hackathon form
states that the last hand-in counts.

### Updated hand-in receipt — version 5

After the judge-experience pass was published — a clearer README opening, a
concise mobile-safe evidence path, an explicit five-minute judge route, current
film links throughout the docs, and GitHub repository description/topics — the
entry was handed in again at approximately **2026-12-27 00:16 UTC**. The
success page reported:

> **VERSION 5 RECEIVED — Tributary's entry is in.**

A confirmation email from the virtax team arrived at **00:16:51 UTC** in the
same “we got your hackathon entry” thread and repeated the submitted links:

- code: <https://github.com/udirobert/tributary>
- video: <https://youtu.be/ccovoOY5ul8>
- optional demo URL: intentionally blank

The public repository head at submission was
`0c7103fdebf08412e90b5202724628e095b73a6e`. Version 5 did not change the film,
the submission text, or the evidence artifacts; it represented the published
judge-experience improvements. GitHub repository description/topics are
platform metadata rather than part of the Git tree. The off-screen `referral`
honeypot remained blank. Earlier receipts remain above as history; the
hackathon form states that the last hand-in counts.

### Updated hand-in receipt — version 6

After the stateful capture/fork/repair evidence package, judge documentation
and supplemental SVG evidence visual were published, the entry was handed in
again at approximately **2026-12-29 00:43 UTC**. The success page reported:

> **VERSION 6 RECEIVED — Tributary's entry is in.**

A confirmation email from the virtax team arrived at **00:43 UTC** with subject
“We got your hackathon entry” and repeated the submitted links:

- code: <https://github.com/udirobert/tributary>
- video: <https://youtu.be/ccovoOY5ul8>
- optional demo URL: intentionally blank

The public repository head at submission was
`12569369b2fd4df71a63465914574f3e74fcf424`. Before submission, that head passed
the full offline test suite, typecheck, lint with zero errors, formatting, the
counterfactual replay checker, both stateful-history checker runs, the synthetic
stateful checker, both machine-bound ContextMax checkers, all five stateful
artifact SHA-256 checks, and a gitleaks scan of the public branch diff. The
raw GitHub README/stateful documentation and the unlisted YouTube oEmbed endpoint
were independently reachable unauthenticated before submission. The off-screen
`referral` honeypot remained blank.

The version-6 submission text keeps the film honestly scoped: the film covers
the counterfactual foundation, while the newer stateful capture/fork/repair
layer is carried by the README, [`VIRTAX_JUDGES.md`](VIRTAX_JUDGES.md),
[`VIRTAX_STATEFUL_REPAIR.md`](VIRTAX_STATEFUL_REPAIR.md), machine-readable
artifacts and independent checkers. Earlier receipts remain above as history;
the hackathon form states that the last hand-in counts.

### Updated hand-in receipt — version 7

After the approved 98-second film was uploaded as a new unlisted YouTube video
and the current judge-facing links were updated, the entry was handed in again
at approximately **2026-12-29 03:19 UTC**. The success page reported:

> **VERSION 7 RECEIVED — Tributary's entry is in.**

A confirmation email from the virtax team arrived at **03:19 UTC** with subject
“We got your hackathon entry” and repeated the submitted links:

- code: <https://github.com/udirobert/tributary>
- video: <https://youtu.be/5QBXlSrkngE>
- optional demo URL: intentionally blank

The public repository head at submission was
`f35ba36224f6263f431e974725792069b94ccb30`. Before submission, that head passed
the full offline test suite, typecheck, lint with zero errors, formatting, the
counterfactual replay checker, both stateful-history checker runs, the synthetic
stateful checker, both machine-bound ContextMax checkers, and all five stateful
artifact SHA-256 checks. The raw GitHub README/judge guide and the unlisted
YouTube oEmbed endpoint were independently reachable unauthenticated before
submission; YouTube reported completed HD processing and checks with no issues.
The visible form fields matched the payload byte-for-byte, including about-text
SHA-256 `e0c1543852702c1f08bf96c09e31c7860cc046ba75c1b1b3ca5f83b904644c9c`,
and the off-screen `referral` honeypot remained blank.

The version-7 film covers both the counterfactual foundation and the newer
stateful capture/fork/pristine-repair loop. Earlier receipts remain above as
history; the hackathon form states that the last hand-in counts.

### Updated hand-in receipt — version 8

After the copy-up zap-batching evidence and the 117-second film were published,
the entry was handed in again at approximately **2026-12-29 04:28 UTC**. The
success page reported:

> **VERSION 8 RECEIVED — Tributary's entry is in.**

A confirmation email from the virtax team arrived at **04:28 UTC** with subject
“We got your hackathon entry” and repeated the submitted links:

- code: <https://github.com/udirobert/tributary>
- video: <https://youtu.be/3Bx8Ev-Ywko>
- optional demo URL: intentionally blank

The public repository head at submission was
`0427ad3bc81f19dfdc3335b60c5c18eb4f614bc2`. Before submission, that head passed
typecheck, lint with zero errors, formatting, the full offline test suite, the
counterfactual replay checker, both stateful-history checker runs, the synthetic
stateful checker, both machine-bound ContextMax checkers, the copy-up zap-batch
checker, independent patch/evidence SHA-256 verification and a gitleaks scan.
The raw GitHub core-patch document/artifact and the unlisted YouTube oEmbed
endpoint were independently reachable unauthenticated before submission;
YouTube reported completed HD processing and checks with no issues. The visible
form fields matched the payload byte-for-byte, including about-text SHA-256
`0b9a6efc5d8c596d9cde1366e5b1ab2360e255529a32cb880012e9188898b30a`, and the
off-screen `referral` honeypot remained blank.

The version-8 film covers the counterfactual foundation, the stateful
capture/fork/pristine-repair loop and the virtax-core copy-up zap-batching
patch. Earlier receipts remain above as history; the hackathon form states that
the last hand-in counts.

### Updated hand-in receipt — version 10

After the adversarial evidence audit, the missing copy-up logs were committed,
the checkers were hardened against fabricated artifacts, the reproduction path
was documented exactly, and the stateful repair replay was re-executed and
recorded live in one take on the hackathon machine, the entry was handed in
again on **2027-01-01** (early evening UTC). The success page reported:

> **VERSION 10 RECEIVED — Tributary's entry is in.**

The submitted links:

- code: <https://github.com/udirobert/tributary>
- video: <https://youtu.be/F6Fn0PHyfKg> — the 65-second live-run film: one
  unedited take of the stateful repair replay executing on `virtax-lab`, with
  the unedited asciinema recording committed at
  [`docs/submission-media/virtax-live-film/`](submission-media/virtax-live-film/)
  and the on-camera evidence artifact at
  `eval_results/virtax-stateful-history-repair-r3.json`
- optional demo URL: intentionally blank

The public repository head at submission was `61c808a`. The earlier
138-second explainer film remains linked in the judge guide as narrated
architecture context. Earlier receipts remain above as history; the hackathon
form states that the last hand-in counts.

### Updated hand-in receipt — version 11

After the second-pass production — the ledger film, replacing the plain
live-run rendering with a crafted evidence-first film — the entry was handed
in again on **2027-01-01** (evening UTC). The success page reported:

> **VERSION 11 RECEIVED — Tributary's entry is in.**

The submitted links:

- code: <https://github.com/udirobert/tributary>
- video: <https://youtu.be/-DEdV29jJv0> — the 177-second ledger film: verified
  agent-fleet figures up front (Pichai's 75 percent at Google; parallel-agent
  fleets at Coinbase, Block and Anthropic), the two-green-branches-one-red-merge
  counterfactual verified live, then six ledger claims discharged by unedited
  terminal evidence. Both unedited asciinema recordings are committed at
  [`docs/submission-media/virtax-live-film/`](submission-media/virtax-live-film/)
  and
  [`docs/submission-media/virtax-hook-film/`](submission-media/virtax-hook-film/);
  the HyperFrames source is at
  [`docs/submission-media/virtax-ledger-film/`](submission-media/virtax-ledger-film/)
- optional demo URL: intentionally blank

The public repository head at submission was `693d575`. The video upload is
unlisted with completed ownership of the upload wizard; the unauthenticated
oEmbed endpoint returns HTTP 200 with the correct title. The visible form
fields were read back before submission — team `Tributary`, email
`ungethe@gmail.com`, the same repository and video links, about text of 2,995
characters — and the off-screen `referral` honeypot remained blank. The
version-10 live-run rendering remains linked in the README as supplementary
material. Earlier receipts remain above as history; the hackathon form states
that the last hand-in counts.

### Updated hand-in receipt — version 9

After the capture-time memory-layer flattening evidence, upstream follow-up and
138-second film were published, the entry was handed in again at approximately
**2026-12-29 09:51 UTC**. The success page reported:

> **VERSION 9 RECEIVED — Tributary's entry is in.**

A confirmation email from the virtax team arrived at **09:50 UTC** with
subject “We got your hackathon entry” and repeated the submitted links:

- code: <https://github.com/udirobert/tributary>
- video: <https://youtu.be/qKKAYyKzJ1w>
- optional demo URL: intentionally blank

The public repository head at submission was `54d18f5`. Before submission,
that head passed typecheck, lint with zero errors, formatting, the full offline
test suite, the counterfactual replay checker, both stateful-history checker
runs, the synthetic stateful checker, both machine-bound ContextMax checkers,
the copy-up zap-batch checker, the capture-flatten checker, independent
artifact SHA-256 verification and a gitleaks scan. The raw GitHub README,
capture-flatten document, machine-readable artifact, large-memory raw log and
independent checker were independently reachable unauthenticated before
submission; YouTube reported completed automated checks with no issues and the
unlisted video oEmbed endpoint returned HTTP 200. The visible form fields
matched the payload byte-for-byte, including about-text SHA-256
`d49577b6e9650ecc7e61dfb5609d03480fa1be8ac750614ef4e62575eb323331`, and the
off-screen `referral` honeypot remained blank.

The version-9 film covers the counterfactual foundation, the stateful
capture/fork/pristine-repair loop, the virtax-core copy-up zap-batching patch
and the capture-time memory-layer flattening prototype. Earlier receipts remain
above as history; the hackathon form states that the last hand-in counts.

## Acceptance gates

| Gate            | Pass condition                                                                           | Status 2026-12-26                                                                                               | Failure action                                       |
| --------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Host spike      | virtax preflight passes and one machine executes a trivial command                       | **Passed** on a stock boxd machine                                                                              | Stop or provision a different host; no provider work |
| Offline seam    | archive format, extraction safety and evidence schema have regression tests              | **Passed** in `scripts/test-virtax-sandbox.ts` / `npm test`                                                     | Fix before any live run                              |
| Live smoke      | one machine write/exec/read/remove cycle returns green evidence                          | **Passed** — `eval_results/virtax-point-smoke.json`                                                             | Do not scale the demo                                |
| Template/point  | candidate machine starts from captured point or the limitation is measured and disclosed | **Passed** — `eval_results/virtax-runtime.json` and point-resumed gate evidence                                 | Keep simpler lifecycle; do not overclaim             |
| End-to-end Hono | the full multi-task evidence run is green on virtax                                      | **Passed** — `eval_results/virtax-point-inferathon-demo.json`                                                   | Reduce scope or do not submit                        |
| Containment     | at least one hostile probe demonstrates the machine/network boundary                     | **Passed** — `eval_results/virtax-point-containment-lab.json`                                                   | Narrow containment claims                            |
| Verifier trust  | candidate-controlled verification config cannot choose the judging command               | **Passed** offline plus live — `virtax-stability.json`; `npm run test:sandbox`, `test:challenge`, `test:virtax` | Treat green verification as insufficient evidence    |
| Disclosure      | README precisely separates prior and in-window work                                      | **Passed** in README                                                                                            | Submission is not ready                              |
| Hand-in         | official form accepts the entry and returns a receipt                                    | **Passed** — initial receipt plus “VERSION 2 RECEIVED” through “VERSION 9 RECEIVED — Tributary's entry is in.”  | Fix/re-hand-in before the deadline                   |

Timebox recommendation: resolve the host and live smoke gates by **26 December**.
If a trivial machine cannot execute by then, the remaining week is better spent
on already-active product proof lanes than on a forced entry.

## Relationship to Elcaro

Elcaro has a small victim-agent VM integration seam and is a credible security
proof, but the hackathon rules make parallel same-team entries strategically
weak: a team can update its hand-in until the deadline, the last hand-in counts,
and a team can win at most one prize.

Therefore:

- Tributary is the main entry repository;
- Elcaro is optional adjunct evidence only if it is cheap and genuinely sharp;
- Elcaro is the fallback only if the Tributary host/provider path fails early
  while Elcaro's smaller VM experiment remains feasible;
- if both projects contribute to one unified narrative, the primary submission
  README must link the exact public commits/evidence and disclose both projects'
  pre-existing code.

Do not port Elcaro into Tributary or couple the codebases merely for the
hackathon. The useful connection is conceptual: both show controlled execution
of untrusted agent work on virtax.

## Non-goals

- Migrating the production Tributary deployment to virtax.
- Replacing or removing the Archil provider.
- Claiming egress enforcement before a live machine demonstrates it.
- Treating machine isolation as correctness verification; execution containment
  and semantic correctness remain separate layers.
- Building a general virtax SDK or control-plane abstraction beyond what the
  merge gate needs.
- Downloading large model/runtime artifacts onto this Mac; provisioning belongs
  on the remote virtax host.
