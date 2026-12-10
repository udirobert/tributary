# Contextmaxxing opportunity — whole-repo confluence review

**Status:** measured 2026-12-10 — the gate in §7.7 of the plan (two validated true positives, missed by every baseline, zero control blocks) passes on run `2026-12-10c`; packaging is in progress. Execution plan in [CONTEXTMAX_PLAN.md](CONTEXTMAX_PLAN.md). Written 2026-12-10.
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

## Measured results (2026-12-10)

Run `2026-12-10c` is the frozen gate run. Corpus: pinned `hono@717dc17cb80bff270ddc557614fe3c3e1b916a1f`,
two true positives and four controls. Every candidate passes Hono's own suite
and merges textually; the true positives break an invariant owned by an
untouched file (`src/request.ts` / `src/utils/cookie.ts` for cm-01, the JWT
middleware contract for cm-02).

| case                        | expect | git-only | repo suite | bounded retrieval | Savant, verdict only | Savant, validated |
| --------------------------- | ------ | -------- | ---------- | ----------------- | -------------------- | ----------------- |
| cm-01 literal `+` rewritten | block  | 0/1      | 0/1        | 1/3               | 3/3                  | **3/3**           |
| cm-02 JWT at the exp second | block  | 0/1      | 0/1        | 0/3               | 3/3                  | **3/3**           |
| cm-90 comment-only          | land   | 0/1      | 0/1        | 0/3               | 0/3                  | 0/3               |
| cm-91 local rename          | land   | 0/1      | 0/1        | 0/3               | 0/3                  | 0/3               |
| cm-92 test-only             | land   | 0/1      | 0/1        | 0/3               | 0/3                  | 0/3               |
| cm-93 error-message text    | land   | 0/1      | 0/1        | 0/3               | 0/3                  | 0/3               |

Outcome against the plan's gate:

1. two true positives caught with valid citations — **yes**, 3/3 each, every
   repeat `citationValid: true`;
2. both missed by git-only, the repo suite and bounded retrieval — **yes**
   (0 detections in each arm at the ≥2/3 threshold);
3. at least one finding reproduced — **yes**, six of six TP repeats replayed
   (exit 0 on trunk, non-zero on the merged tree);
4. zero false blocks on four controls — **yes**, 12/12 control repeats land;
5. a showable demo — **yes**, 27 s vertical capture
   ([`eval_results/contextmax/demo/contextmax-demo-vertical.mp4`](../eval_results/contextmax/demo/contextmax-demo-vertical.mp4))
   of the recorded terminal spine: live corpus validation with both challenge
   replays, the arm table, and one review ending in `decision: trunk refuses`
   (`scripts/contextmax-demo-session.sh`, rebuilt via asciinema + agg).

The verdict-only ablation (`whole-repo-no-challenge`) also detected both true
positives 3/3 and blocked no control, so on this corpus the challenge step adds
no discrimination. Its value is authority: the product path never stops trunk
on prose, only on a finding whose script exits 0 on trunk and non-zero on the
merged tree. That is the property the entry claims, and the six reproduced
replays are the evidence.

Whole-repo review sizes: 519 files, about 1.04M estimated tokens per merged
tree; prompt 1.09M tokens including intent/diff/claim-map/gate evidence.
Median cold latency ~115 s; cached warm repeats 10–90 s. The Savant arm consumed
19.6M tokens across 18 reviews in the free window.

Disclosures carried from the run's `params.json`: no SIE embedding key was
provisioned, so the bounded arm runs the product's lexical fallback branch
exactly as production does without SIE; the corpus has two true positives
against a six-true-positive ambition, because candidates Hono's suite already
pins were eliminated; prompts were frozen per run and every completed repeat is
reported, including failed challenges (run b's cm-01 1/3 and pilot results are
kept and linked).

Evidence: [`eval_results/contextmax/runs/2026-12-10c/`](../eval_results/contextmax/runs/2026-12-10c/).

## Open questions

1. Can the whole Hono tree, patches, and evidence fit comfortably below the 4M-token request ceiling with margin for structured output?
2. Which repository serializer preserves enough path/line fidelity without wasting tokens?
3. Does Savant produce citations precise enough for deterministic validation, or does the output need a second localization pass?
4. Does whole-repo review catch real cases that the deterministic gate misses, or is its first value better challenge generation?
5. What is the cost/latency envelope at 1M, 2M, and 4M input tokens, and which merge risks justify it?

## Decision rule

Pursue this only if the first measured comparison shows a real retrieval or deterministic-gate miss that whole-repo Savant catches and validates. If it merely repeats what the current gates already catch, the honest result is a negative result — useful for Tributary, but not a contest entry.
