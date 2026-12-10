# Contextmaxxing opportunity — whole-repo confluence review

**Status:** measured 2026-12-10 — the gate in §7.7 of the plan (two validated
true positives, missed by every baseline, zero control blocks) passed on run
`2026-12-10c` under prompt P2; two real Hono regressions were then replayed and
every corpus re-measured under the shipped prompt P4 (runs `j`/`k`/`m`), with
each prompt revision disclosed. Packaging is in progress. Execution plan in
[CONTEXTMAX_PLAN.md](CONTEXTMAX_PLAN.md). Written 2026-12-10.
**Event:** [Subquadratic Contextmaxxing Competition](https://subq.ai/contextmax) · entries close **Tuesday 2026-12-15, 11:59pm PT** · Savant free window ends **2026-12-13**.
**Likely prize fit:** Best Coding Application; Grand Prize if the whole-repo evidence is strong enough.

This document is deliberately a mission-alignment plan, not a hackathon pivot. Tributary's mission stays unchanged: **many agents, one trunk, zero blast radius**. Conflicts are still a scheduling problem first and a negotiation problem last. SubQ Savant is useful only insofar as it strengthens that control plane.

## Why this is additive

Tributary already solves the mechanical coordination problem:

- the watershed partitions concurrent work before it starts;
- the confluence serially merges and verifies completed work;
- the rapids handles only the residual negotiation;
- deterministic gates, not model prose, decide whether trunk moves.

The unsolved seam is **global semantic judgement**. Retrieval is excellent for finding the files a planner needs, and the deterministic gate is excellent at enforcing known invariants. Neither sees the whole repository as one object. A patch can be locally correct, pass its own tests, merge textually, and still break a caller, invariant, or protocol whose evidence is distributed across the tree.

That is the seam Savant can strengthen. Its role is not “another coding model” and not a replacement for SIE retrieval. It is a **batch whole-repository semantic reviewer** sitting at the confluence, where latency is acceptable and the cost of a false land is high.

## Product thesis

> **SIE retrieves the context needed to write a patch. Savant reads the complete repository to judge whether the integrated patch still means what the repository means. Verification decides what lands.**

This preserves the project's central contract:

- no pull requests;
- no model in the landing decision;
- no claim that execution safety proves correctness;
- no autonomous trunk movement on the strength of model confidence.

Savant is advisory evidence. The trunk remains governed by claims, merge order, semantic checks, and executed verification.

## The capability to add: whole-repo confluence review

### Input bundle

For each merge candidate, or for a small batch of concurrently approved candidates, serialize one canonical artifact:

1. the complete target repository snapshot, with stable file ordering and path/line delimiters;
2. the natural-language task or patch intent;
3. the concrete diff(s);
4. the claim map and merge order;
5. relevant verification command output;
6. machine-readable policy constraints;
7. any prior resolver or semantic-gate findings.

The current Hono evidence target is a good fit: the measured snapshot is **96,329 source lines**, and the whole-tree prompt material is about **3.12MB**. That is large enough to make long context load-bearing without being theatrical.

### Savant output contract

Use structured output, not prose. Each finding should carry:

- `finding_type` — semantic conflict, merge-order risk, broken invariant, missing verification, unsafe action, or uncertainty;
- `severity` and recommended action;
- exact `path`, line range, and quoted evidence for every implicated location;
- the cross-file dependency chain in machine-readable form;
- a proposed resolution or additional verification command;
- explicit unknowns and what evidence would resolve them.

A finding is invalid if its citations do not resolve. Citation validation should be deterministic and recorded in the task evidence bundle.

### Authority boundary

The review result has three possible uses:

1. **Advisory evidence** attached to the task record;
2. **Challenge generation** — produce a targeted test, typecheck, or semantic probe that can confirm the finding;
3. **Hard evidence input** — only after a deterministic or executed check validates the finding.

Savant must never become the landing authority. If it says “safe,” that means nothing without the gate. If it says “unsafe,” the preferred outcome is a reproducible challenge, not a vibes-based veto.

## Why retrieval is not enough

The contest's central question is whether the project would work just as well on a small-context model. The answer has to be demonstrably no.

Good candidate failure modes:

- a function signature changes in one file while callers in unrelated subsystems retain the old arity;
- two patches are individually valid but conflict through a shared protocol or implicit ordering invariant;
- a security-sensitive behavior is split across distant helper, configuration, and call-site files;
- a regression test is added in the right directory but against the wrong runtime contract;
- retrieval returns the edited files and misses the unedited file that supplies the invariant.

The point is not that retrieval is bad. Tributary's own measurements show retrieval is valuable for localization. The point is that **merge correctness is a global property**. The evaluation should show exactly where the retrieval baseline loses the dependency.

## Measurement plan

Reuse the existing benchmark discipline rather than inventing a demo metric after the fact.

### Arms

1. `git-only` — textual merge result;
2. `deterministic-gate` — current semantic and verification gates;
3. `retrieval-planner` — current SIE/planner path;
4. `savant-whole-repo` — Savant confluence review plus existing gates;
5. optionally `savant-no-gate` as an ablation, never as a product path.

### Metrics

- **false lands** — the primary metric;
- false blocks;
- exact detection of known semantic-conflict cases;
- citation validity rate;
- validated finding rate after deterministic challenge replay;
- retrieval-baseline misses caught by whole-repo review;
- cost, input tokens, cached-input rate, latency, and output tokens;
- operator-review burden.

The headline should remain correctness, not throughput: **false lands avoided without fabricating false blocks**.

### Initial corpus

Start with artifacts already in the repo:

- the semantic-conflict cases git merges cleanly;
- the 19-patch proposed-action suite;
- the concurrency case with three same-footprint tasks;
- hostile intake/proposed-action cases, where safe;
- a small set of new whole-repo cases introduced only after the baseline harness is frozen.

Do not tune on the public demonstration cases without labeling them as dev cases. Preserve a held-out slice if time allows.

## Demo narrative

The demo should show the difference in one glance:

1. three agents work concurrently on the real Hono target;
2. git reports a clean merge;
3. retrieval-only review sees the edited files and finds no issue;
4. Savant reads the complete tree and names a cross-file semantic break with exact evidence;
5. Tributary converts that into a targeted verification challenge;
6. the challenge reproduces the break;
7. trunk does not move;
8. the fixed patch lands only after the same boundary goes green.

The visual hero is not a chat transcript. It is the confluence view: claims, merge order, whole-repo findings, verification state, and the exact moment trunk refuses to move.

## Implementation seams if pursued

Likely touch points, subject to normal design review:

- `server/openai-ai.ts` — SubQ is OpenAI-compatible, but the integration should be explicit rather than a hidden endpoint swap;
- `server/context-index.ts` — keep SIE retrieval for task localization; add a separate whole-tree serializer rather than overloading retrieval;
- `src/resolver.ts` / server-side merge pipeline — attach confluence review at the integration boundary;
- task evidence records — store request manifest, token counts, structured findings, citation validation, challenge replay, and final gate decision;
- `eval/` and `eval_results/` — add frozen cases and machine-readable comparison output.

A small artifact format matters. The whole-repo serialization should be reproducible byte-for-byte so reviewers can tell exactly what Savant saw.

## Non-goals

- Do not replace the deterministic semantic gate with model judgement.
- Do not make Savant the merge authority.
- Do not scan private repositories or upload secrets for the contest.
- Do not use a tiny fixture and call it repository-scale.
- Do not present a single successful answer as proof; the comparison table is the proof.
- Do not hide latency. Whole-repo review is a batch control-plane operation, not an interactive autocomplete loop.

## Savant data-handling boundary

- Use only public or appropriately licensed target repositories and synthetic/public patches for contest evidence.
- Strip credentials, local endpoints, personal data, and private repository material before serialization.
- Prefer canonical extracted text over uploading original binary artifacts. SubQ-uploaded files persist until deleted, and inline PDF/Word `file_data` may be stored without the same deletion path; do not put anything into an artifact pack that cannot tolerate that retention posture.
- If explicit file upload is ever needed, record the file id and delete it after the measured run where deletion is supported.

## Contest packaging requirements if this becomes an entry

- public repository stays public until winners are announced;
- README explains precisely how Savant is used;
- demo video or screenshots are included in the X post;
- X post tags `@subquadratic` and uses `#BuiltWithSavant` and `#contest`;
- entry form is submitted separately;
- raw usage evidence is preserved: model id, input token count, cached tokens, latency, structured output, and validation result;
- successful API calls, raw responses, usage logs, and demo footage are captured before the free window ends on Dec 13, even if polish continues until Dec 15.

## Measured results

The plan's §7.7 gate passed on run `2026-12-10c` under prompt P2: two true
positives 3/3 with valid citations and reproduced challenges, every baseline
0/3, 12/12 control repeats land. The measurement program did not stop there:
it replayed two real Hono regressions, found the adapter-parity class every P3
arm missed, revised the prompt to P4, and re-measured every corpus under the
shipped prompt. Tables below are the P4 runs; P2/P3 runs stay frozen and
linked.

### The P3→P4 control: what actually moved the parity case

Runs `2026-12-10f` (P3) and `2026-12-10j` (P4) review the adapter-parity
corpus. The product-retrieval reviews retrieve the same subset to the byte —
identical snapshot hash (`promptSha256`), and the prompt-token delta between the
runs is precisely the ~160 tokens of the added rule. P3: 0/3 blocks. P4: 2/3,
every block with a tree-valid citation and a reproduced challenge. One added
rule did it: when a diff changes one of several implementations of one contract
(adapters, drivers, serializers, runtime variants), untouched siblings are in
scope even when no import edge connects them. So the honest claim is not "small
context cannot see this" — after the rule, a 20k-token review catches it. The
claim is that merge correctness needs the right risk rules _and_ more than one
evidence path, with an executed challenge as the only authority.

**And the whole-tree reviewer missed this one.** Under P4 the whole-repo arm
lands cm-12 0/3 — six 1M-token reviews across P3 and P4, none blocking — while
quoting the sibling's exact lines and ruling the divergence "a cross-adapter
compatibility note, not a reproducible break". The same arm then blocked the
correct sync control 2/3 on a reproduced behavior-delta challenge (1/3 under
P3): with the same prompt it got the true positive and the control both wrong.
The bounded review, with the same P4 rules, did the opposite — blocked the
break 2/3 with reproduced challenges and landed the control 0/3. P4's two
additions pull opposite ways on this class: the parallel-implementations rule
surfaces the sibling, and the harm-not-delta sentence licenses calling the
divergence harmless; the two views resolved that tension differently. So on
this corpus the whole-tree pass was **not** the recall backstop: attention
moves in the other direction as context grows. What the whole-tree artifact
still supplies is the canonical hashable request, the evidence trail behind
every citation, and recall where retrieval drops the invariant file entirely
(the authored cm-02 subset omits the JWT module; the whole-tree arm catches
that case 2/3). The product runs both readers; the tables report each,
including the arm that lost.

### Authored corpus (run `2026-12-10k-authored-p4`)

| arm                                  | cm-01 literal `+` | cm-02 JWT at exp | four controls | detected | false blocks |
| ------------------------------------ | ----------------- | ---------------- | ------------- | -------- | ------------ |
| product retrieval (lexical fallback) | 1/3               | 0/3              | 0/12          | 0/2      | 0            |
| caller-aware retrieval               | 3/3               | 2/3              | 0/12          | 2/2      | 0            |
| whole-repo Savant (validated)        | 3/3               | 2/3              | 0/12          | 2/2      | 0            |

git-only has nothing to see (0/1 per case, run c); Hono's own suite passes all
six candidates by construction, so it cannot separate them. Whole-repo: 519
files, ~1.09M prompt tokens per repeat, five of six true-positive repeats
reproduced.

### Historical replay: SSE guard removal (run `2026-12-10m-sse-p4`)

A real Hono regression (guard dropped in `aeba9ece`, fixed upstream in
`79f23af6`). Product retrieval 3/3 with reproduced challenges; whole-repo 2/3;
control `cm-11` 0/3 in both arms; zero false blocks in both arms.

### Historical replay: adapter parity (runs f → j)

`0d86899d` (PR #5424) changed the AWS Lambda response adapter; the Lambda@Edge
adapter, same content-type contract, no import edge in either direction, was
synced only the next day (`de310ac0`, PR #5426). P4: product retrieval 2/3
(reproduced), caller-aware 0/3 — its import expansion cannot reach the sibling
— and the caller-aware arm blocks the correct sync control 2/3. The verdict-only
ablation falls to 1/3 on the true positive while also blocking the control (row
detail in the run's `table.md`); it fails precision and stays an ablation. P3
had blocked this break 0/3 in every arm; on the byte-identical snapshot, the P4
system-prompt delta alone moved the product arm to 2/3 with zero control blocks.
The whole-repo arm missed the parity break under both prompts (P3 and P4, 0/3
each, six reviews), reasoning that the divergence was a compatibility note, and
under P4 it also blocked the correct sync control 2/3 — reported here as
measured, not tuned away. Product retrieval is the only arm that passed both
axes on this class.

### Economics

| arm                    | prompt tokens / call         | median latency                      | reviews                             |
| ---------------------- | ---------------------------- | ----------------------------------- | ----------------------------------- |
| whole-repo             | ~1.09M authored / ~0.90M SSE | 72 s authored / 61 s SSE (13–232 s) | 24 calls (~1.09M × 18 + ~0.90M × 6) |
| product retrieval      | ~21k                         | 10.6 s authored / 50 s SSE          |                                     |
| caller-aware retrieval | ~21k                         | 9.7 s                               |                                     |

Warm repeats on an unchanged tree reuse the API's prompt cache (10–90 s). A
whole-repo review is a batch control-plane operation, weighed against the cost
of a false land.

### Authority, not discrimination (run c, P2)

Under P2 the verdict-only ablation caught both authored true positives 3/3 and
blocked no control — on that corpus the challenge step added no
discrimination. Its value is authority: the product path never stops trunk on
prose, only on a finding whose script exits 0 on trunk and non-zero on the
merged tree; every block-eligible finding in every shipped run carries a
reproduced challenge, and repeats that guessed at unread text were rejected by
deterministic citation validation before any decision (run b repeat 2 produced
corrupted citation paths and was discarded as evidence by the validator, not a
human). The 27 s vertical demo
([`eval_results/contextmax/demo/contextmax-demo-vertical.mp4`](../eval_results/contextmax/demo/contextmax-demo-vertical.mp4))
is the recorded spine: live corpus validation with declared replays, the
measured arm table, and one review ending `decision: trunk refuses` (spine
`scripts/contextmax-demo-session.sh`; `RUN=` selects the frozen run).

### The precision boundary

The challenge gate validates behavior deltas, not harm. The parity control is
the real upstream sync `de310ac0`; its delta is real (xml-dtd and json-seq
reclassify text → binary) but the decoded payload is identical, and the
maintainers shipped it. The caller-aware arm converts that delta into
reproduced false blocks; the product's lexical selector, which never sees the
sibling, records zero false blocks across every run. That is why the default is
advisory and `enforce-validated` is opted into per deployment.

### Disclosures

No SIE embedding key was provisioned, so every bounded arm runs the product's
lexical fallback exactly as production does without SIE. The authored corpus
has two true positives against a six-true-positive ambition; candidates Hono's
suite already pins were eliminated. The repository-suite baseline was measured
on the authored corpus only — the history corpora pin a September 2026 tree
whose bun version is not installed here, and the introducing commits passed
Hono CI upstream. Prompts were frozen per run (P1 pilot → P4 shipped); runs h/i
were planned P3 prompt-version controls, superseded by P4 before execution, and
are kept with zero rows. Every completed repeat is reported, including failed
challenges (run b's cm-01 1/3 and the pilot are kept and linked). Run f's
operator error — two concurrent `--resume` processes on one control case — is
disclosed in its `params.json` with all five completions preserved.

Evidence: [`2026-12-10k-authored-p4`](../eval_results/contextmax/runs/2026-12-10k-authored-p4/),
[`2026-12-10m-sse-p4`](../eval_results/contextmax/runs/2026-12-10m-sse-p4/),
[`2026-12-10j-parity-p4`](../eval_results/contextmax/runs/2026-12-10j-parity-p4/);
gate run [`2026-12-10c`](../eval_results/contextmax/runs/2026-12-10c/); history
[`2026-12-10d-history`](../eval_results/contextmax/runs/2026-12-10d-history/),
[`2026-12-10f-lambda`](../eval_results/contextmax/runs/2026-12-10f-lambda/).

## Open questions, now answered by measurement

1. **Does a 1M-token Hono tree fit with output margin?** Yes. The merged tree is
   519 files / ~1.04M estimated tokens; the full request (tree plus intent,
   diff, claim map, gate evidence) is ~1.09M tokens, under a quarter of the 4M
   ceiling, with structured output in the remainder.
2. **Does the serializer preserve enough fidelity for citations?** Yes. The
   deterministic one-block-per-file serializer (`server/whole-repo.ts`) lets the
   validator check every quote character for character; invalid quotes are
   rejected before any block decision (run b repeat 2 produced corrupted
   citation paths and was discarded as evidence by the validator, not by a
   human).
3. **Are citations precise enough for deterministic validation?** Mostly, and
   the failures are visible. Every block-eligible finding in the gate run
   carried a tree-valid citation and a reproduced challenge; repeats that
   guessed at unread text were downgraded.
4. **Does whole-repo review catch what the local gates miss?** Yes on authored
   cases and on the SSE guard removal; the adapter-parity case is measured and
   reported case by case in the results section below, including the prompt
   revision it motivated.
5. **What is the cost envelope near 1M tokens?** Cold reviews 100–280 s, warm
   cached repeats 10–90 s; a whole-tree repeat consumes ~1.09M input tokens and
   ~1k output tokens; the six-case authored corpus costs ~19.6M tokens per
   three-repeat arm.

## Decision rule

Pursue this only if the first measured comparison shows a real retrieval or deterministic-gate miss that whole-repo Savant catches and validates. If it merely repeats what the current gates already catch, the honest result is a negative result — useful for Tributary, but not a contest entry.

**Outcome.** The gate passed on run `2026-12-10c`: two true positives caught 3/3
with valid citations and reproduced challenges, zero control blocks, and every
baseline below the detection threshold. The measurement program did not stop
there: it replayed two real Hono regressions, found the adapter-parity case that
every P3 arm missed, and revised the prompt (P4) in response, disclosed the way
P3 was. The results section below reports each run and each arm, including the
cases the product loses.
