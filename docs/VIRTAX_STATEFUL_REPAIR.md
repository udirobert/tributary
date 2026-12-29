# Stateful repair replay: capture the failing machine, not just its files

**One sentence:** Tributary blocks a real historical Hono adapter regression, captures the exact failing virtax machine before teardown, resumes that machine state in a repair fork, reproduces the failure there, extracts the corrected file, and only trusts a second verification run in a pristine no-network machine.

This is the second layer of the virtax evidence. The first layer,
[`VIRTAX_MERGE_REPLAY.md`](VIRTAX_MERGE_REPLAY.md), shows that two green branches can produce a red merge and that the actual merged tree must be verified before trunk moves. This layer asks the next question: when the merged tree fails, what exactly can the coordination layer preserve and safely use?

The answer is not “rerun the tests in the same dirty machine and believe them.” It is a narrower, verifiable loop:

```text
base passes
  → merged regression fails in a zero-NIC machine
  → capture that exact machine as a virtax point
  → resume a fork from the captured point
  → prove process/memory continuity
  → attach controlled egress only after the networkless fork boots
  → hibernate and wake the fork
  → reproduce the same semantic failure
  → apply the repair inside the dirty fork as a diagnostic
  → extract the exact repaired file bytes
  → commit them on the rejected branch line
  → verify the repaired tree again in a pristine zero-NIC machine
  → only then advance trunk
```

## What the live run proves

Canonical artifact:
[`../eval_results/virtax-stateful-history-repair.json`](../eval_results/virtax-stateful-history-repair.json).
A second independent repetition is
[`../eval_results/virtax-stateful-history-repair-r2.json`](../eval_results/virtax-stateful-history-repair-r2.json).

The target is the real Hono parent commit
`52febbcc30bc509d5e4987577e63906fe08fc471`. The regression replays the behavior of Hono commit `0d86899d` / PR #5424: `aws-lambda` began treating Apple installer XML and Mozilla XUL XML media types as binary while the sibling `lambda-edge` implementation still treated them as text. Hono synchronized the sibling behavior the next day in `de310ac0` / PR #5426. This is historical replay/backtesting against a real regression shape; it is **not** a claim about what Hono's CI did or did not do at the time.

The run used a fresh virtax 0.1.25 single-worker lab with runtime point
`pnt_4734b3763ed18a643fd4` / runtime base disk `dsk_1c3964d990fd6272851c`,
driven through the project-pinned 0.1.21 TypeScript client. Key rows from the
canonical first run:

| stage                   | machine / point            | result                                              |
| ----------------------- | -------------------------- | --------------------------------------------------- |
| base gate               | `mch_f9ff7c7b5c4741e4ca52` | exit 0 in 1486 ms end-to-end, zero NICs             |
| regression gate         | `mch_79d2d7df0911ec3a61f1` | exit 1 in 2449 ms end-to-end, zero NICs             |
| failure capture         | `pnt_bd05e1d99a52d9711991` | ready capture of the regression machine, zero NICs  |
| repair fork             | `mch_93504fbdf72d88736790` | zero NICs at boot; one controlled NIC after hotplug |
| fork reproduction       | same fork                  | exit 1 in 434 ms, same three mismatch types         |
| dirty repair diagnostic | same fork                  | exit 0 in 155 ms, not trusted for trunk             |
| pristine repair gate    | `mch_520801d2fd0036a8980d` | exit 0 in 1380 ms end-to-end, zero NICs             |

In the live artifact:

1. The base tree passes the adapter-parity challenge in a fresh zero-NIC virtax machine.
2. The merged regression tree fails in a distinct fresh zero-NIC machine with exactly three semantic mismatches:
   - `application/vnd.apple.installer+xml`
   - `application/vnd.apple.installer+xml; charset=UTF-8`
   - `application/vnd.mozilla.xul+xml`
3. Before that failing machine is torn down, Tributary captures it as a ready virtax point. The capture shape has zero network devices.
4. A fork resumes from the capture. It also boots with zero network devices; controlled egress is attached only after boot and is measured explicitly.
5. A memory-only continuity probe keeps the same pid, memory nonce and start timestamp across capture, clone resume and hibernate/wake. Its counter advances monotonically rather than restarting.
6. The fork reproduces the same three mismatches. This is semantic reproduction, not merely “a test failed.”
7. The historically correct `lambda-edge` repair is written inside the dirty fork. The fork then passes, but the artifact explicitly treats that as diagnostic-only evidence.
8. The exact repaired file bytes are extracted and committed as a child of the rejected regression commit. The branch is not ahistorically rebased away from the failure.
9. Tributary retries that rejected branch line. The repaired merged tree is verified in a separate pristine zero-NIC machine and passes.
10. Only that pristine pass advances trunk. The rejected regression leaves the trunk head and tree hash exactly unchanged.
11. The original failing machine/disk, repair fork/disk, capture point and controlled-egress network are all removed and read back as gone. The reusable runtime point and its base disk intentionally remain ready.

## Machine and trust boundary

| stage                | machine role                     | network posture                                     | trust consequence                                      |
| -------------------- | -------------------------------- | --------------------------------------------------- | ------------------------------------------------------ |
| base gate            | fresh point-resumed machine      | zero NICs                                           | establishes the invariant passes before the regression |
| regression gate      | fresh point-resumed machine      | zero NICs                                           | establishes the real regression fails before capture   |
| captured point       | exact failing machine state      | captured with zero NICs                             | preserves the failure scene before teardown            |
| repair fork          | clone resumed from failure point | zero NICs at boot, controlled egress attached later | can reproduce and repair with limited outbound access  |
| pristine repair gate | fresh point-resumed machine      | zero NICs                                           | only this pass is trusted for trunk advancement        |

Controlled egress on the repair fork is narrow: UDP/TCP 53 and TCP 443 are allowed; other egress is denied. In the artifact TCP 443 is independently probed open and TCP 80 is closed or filtered both before and after hibernate/wake. The evidence records the declared policy and the control-plane readback, plus the fact that the fork had no NIC at boot before the controlled device was hotplugged.

## Why machine state is load-bearing

A file-only checkpoint can say which bytes failed. It cannot preserve the scene of the failure. The stateful proof uses virtax for something stronger:

- capture the exact failing machine, including memory and process state;
- resume a clone from that machine point;
- prove that the memory probe did not restart;
- hibernate and wake the clone without losing the process or egress posture;
- reproduce the same semantic failure inside the clone;
- separate the dirty repair environment from the pristine environment that is allowed to move trunk.

This is not a claim that agents should trust work performed inside a dirty debugging machine. The opposite is the point: the dirty fork is useful for reproduction and extraction, but trunk advancement still requires a fresh no-network verification machine.

## Companion synthetic interaction proof

[`../eval_results/virtax-stateful-repair.json`](../eval_results/virtax-stateful-repair.json)
applies the same capture/fork/repair/pristine-verify loop to the synthetic pagination interaction from the merge replay: A raises the default page size, B lowers the cap, both pass independently, and only the combined tree fails. That fixture is deliberately constructed and is not a Hono vulnerability. It remains useful because it connects the stateful proof directly to the counterfactual-merge scenario.

## Independent machine-bound corpus validation

The ContextMax runner also validated the historical corpus directly in virtax machines:

- [`../eval_results/contextmax/virtax-lambda/cm-12-adapter-parity/validation.json`](../eval_results/contextmax/virtax-lambda/cm-12-adapter-parity/validation.json) — trunk passes; the real `0d86899d`-style merged tree fails in a distinct zero-NIC machine;
- [`../eval_results/contextmax/virtax-lambda/cm-13-adapter-parity-sync/validation.json`](../eval_results/contextmax/virtax-lambda/cm-13-adapter-parity-sync/validation.json) — the corrected synchronized control passes.

The control's runner status is `unvalidated` because there is no failure to reproduce on the corrected tree. For a control expected to land, that is the desired outcome; the checker accepts it only when the corrected merged tree exits zero.

## Verify the artifacts

```sh
npm run check:virtax-stateful-history -- eval_results/virtax-stateful-history-repair.json
npm run check:virtax-stateful-history -- eval_results/virtax-stateful-history-repair-r2.json
npm run check:virtax-stateful -- eval_results/virtax-stateful-repair.json
npm run check:virtax-contextmax -- eval_results/contextmax/virtax-lambda/cm-12-adapter-parity/validation.json
npm run check:virtax-contextmax -- eval_results/contextmax/virtax-lambda/cm-13-adapter-parity-sync/validation.json
```

The checkers are consistency checks, not cryptographic attestations. They validate schema shape, exact mismatch types, machine/disk/point relationships, distinct machines, zero-NIC verification rows, memory-counter continuity, hibernate/wake phases, declared versus read-back egress, networkless boot before controlled hotplug, branch ancestry, tree hashes, pristine repair success and cleanup readback. Offline tamper tests are part of `npm test`.

## Honest boundaries

- This is historical replay/backtesting using real Hono changes, not a claim about upstream CI behavior.
- The repair bytes replay the historically correct sibling-adapter fix; the proof is about stateful isolation and trust separation, not about inventing a repair autonomously.
- Machine IDs and cleanup facts are control-plane observations recorded in evidence. They are not cryptographic attestations.
- The dirty fork pass is diagnostic only. It is never sufficient to advance trunk.
- No throughput or scale claim is made from these small single-worker timings.
