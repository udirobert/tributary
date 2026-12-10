# ContextMax — plan of action to win

**Status:** active execution plan. Written 2026-12-10.
**Event:** [Subquadratic Contextmaxxing Competition](https://subq.ai/contextmax)
**Deadline:** Tuesday **2026-12-15, 11:59pm PT**.
**Free Savant window:** ends **2026-12-13** — all measured runs and raw evidence must be captured before then.
**Primary category:** **Best Coding Application** ($5,000).
**Upside:** Grand Prize ($20,000) and Best Agent Workflow; an entry is considered for every category it fits (plan for one prize).
**Decision:** enter only if the go/no-go gate in §7 passes. Otherwise publish the negative result and do not submit.

---

## 1. The winning idea in one paragraph

Tributary already schedules agent work and serially merges it, but its gates are local: a diff can be textually clean, pass its own tests, and still break a caller, protocol, or security invariant whose evidence lives in an **unedited** file elsewhere in the tree. ContextMax adds a **whole-repository confluence review**: SubQ Savant reads the complete repository, the task intent, the diffs, the claim map, and the verification output in one request, and returns structured findings with exact citations. The review is **advisory evidence**, never the landing authority. A finding becomes a **targeted executable challenge**; only when that challenge reproduces the break does the trunk refuse to move.

The demo is one glance:

1. three agents work concurrently on a real public repo;
2. `git merge` reports **clean**;
3. the existing deterministic gate is **green**;
4. a retrieval-only baseline sees the edited files and says **safe**;
5. whole-repo Savant names the **unedited caller** with `path:line` evidence;
6. the finding becomes a test, the test **fails on the merged tree and passes on trunk**;
7. the trunk **does not move**;
8. the fixed patch lands only after the same challenge is green.

That is the contest thesis made literal: **a small-context model cannot see the file that supplies the invariant, because nobody retrieved it.**

---

## 2. Why this can win

- **It is not another code-review chat.** It is a merge control plane: claims, fork/commit, serial speculative merges, a gate, and a trunk that refuses to move. The review is one instrument inside a fleet workflow.
- **The long context is load-bearing, not decorative.** The review needs the complete tree because the break is in an unedited file outside the diff and outside the retrieval shortlist. The baseline is the same model, same prompt, same schema, with only the context changed.
- **The output is falsifiable.** Every finding cites exact lines; citations are validated deterministically; a finding only blocks after an executable challenge reproduces it. Judges can rerun the command.
- **It closes the gap the Vultr post-mortem identified.** The prior entry was substrate without a legible agent performing real work. This entry has a visible endpoint: the merge stops.
- **It is the layer the winners' products need at fleet scale.** Airlock reviews one PR; Errand operates one browser session; Follow the Money investigates one incident. A fleet of any of them merging into one repo needs exactly this confluence.

## 3. Why this can lose

- Savant may miss the planted break, or cite lines imprecisely.
- The corpus may be overfitted to the demo; judges discount a single successful answer.
- The submission may read as "another AI reviewer" if the merge-queue story is not front and center.
- The 5-day window is tight; scope creep is the main execution risk.
- Most Viral is a distribution long shot; the category prize is the real target.

Each risk has a gate or mitigation in §7 and §10. The most important one: **do not submit without a measured, reproducible miss.**

---

## 4. Contest and API constraints that shape the build

### 4.1 Entry requirements

All three are required:

1. build with Savant (SubQ API, OpenCode, or Vercel);
2. a **public X post** from a public account with the repo link, a demo video or screenshots, the tag `@subquadratic`, and `#BuiltWithSavant #contest`;
3. the separate **entry form**: name, email, X handle, country, post link, repo link, team names, 18+ confirmation, rules agreement.

Other constraints:

- up to 3 entries per person/team; each must be a different project with its own post and form;
- original work; third-party/open-source is allowed if the license permits and is credited;
- the code repository must stay **public until winners are announced**;
- the README must explain precisely how Savant is used;
- Savant must do **meaningful long-context work**, not a token cameo; other models are allowed alongside;
- 18+; not resident/located in Cuba, Iran, North Korea, Russia, Belarus, Syria, Crimea/DPR/LPR or other comprehensively US-sanctioned regions; not on restricted-party lists; **not a resident of Quebec, Italy, or Brazil**; not a sponsor/judging employee/contractor/intern or immediate family/household; not a government employee/official if employer rules forbid;
- winners contacted the week of 2026-12-21; reply within 5 days; paperwork within 10 days;
- entrants keep rights; the sponsor may show/describe/link/repost the entry and X post worldwide for 12 months after winners are announced.

**Hard gate G0:** confirm eligibility (especially the excluded regions) before spending a day on the build.

### 4.2 Judging

Four criteria, no published weights: **use of long context**, **technical execution**, **usefulness**, **originality**. The decisive sentence:

> If your project would work just as well on a small context model, it won't win.

Category prizes are judged within each category; each entry is considered for every category it fits; ties break on higher long-context score, then judge vote.

**Implication:** the submission must contain a **controlled comparison**, not a claim. The headline is a table.

### 4.3 Most Viral

Judges score clarity, creativity/quality, and reach. Reach is views + likes + shares on the **original X entry post** as shown by X on **2026-12-18, 11:59pm PT**. Paid promotion, bought views, bots, or engagement networks disqualify. Only the original post counts.

**Implication:** post from the owner's existing public X account, make the first 3 seconds legible without sound, and do not rely on other platforms' view counts. No paid boost, no pods, no bots.

### 4.4 Savant API facts

| Item                      | Value                                                                                                                                                                               |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Model                     | `subq-savant-1.4` (alias `subq-savant-latest`)                                                                                                                                      |
| Context                   | up to **4M tokens**                                                                                                                                                                 |
| API                       | OpenAI-compatible at `https://api.subq.ai/v1`; Chat Completions and Responses                                                                                                       |
| Input                     | text; image input only; files optional                                                                                                                                              |
| Reasoning                 | always on; effort `low`, `high` (default), or `max`; cannot be `none`; billed as output                                                                                             |
| Temperature               | fixed at **1** — do not send `temperature: 0`                                                                                                                                       |
| Output cap                | Chat Completions: `max_tokens`; Responses: `max_output_tokens`; reasoning + answer share the cap                                                                                    |
| Structured output         | Chat Completions: `response_format.type: "json_schema"` with `json_schema.name`, `strict`, `schema`; root must be an object; all properties required; `additionalProperties: false` |
| Rate limits               | 250 req/min; 5.5M tokens/min; 5M input tokens/min; 500K output tokens/min; 10 concurrent requests; 5M concurrent input tokens; separate pool; no `Retry-After`                      |
| Retention                 | Chat Completions inputs/outputs deleted within **60 days**; ZDR optional (requires a payment method); uploaded files persist until deleted; inline PDF/Word cannot be deleted       |
| Pricing after free window | $0.10 / 1M input; $0.50 / 1M output; $0.01 / 1M cached input                                                                                                                        |

**Implications:**

- Use Chat Completions with a single huge text part. Do not upload the repo; text-only avoids the file-retention problem.
- Do not send `temperature`; do not try to turn reasoning off.
- Set `max_tokens` to 32k–48k. A low cap can be consumed by reasoning before any visible answer.
- A 2.5M-token request consumes half the per-minute input budget; run at most two concurrently and back off on 429.
- All measured evidence must be captured by **2026-12-13**. After that, only cheap re-runs.

---

## 5. What gets built

### 5.1 Must-have (the entry does not exist without these)

| Piece                               | File                                                      | Responsibility                                                                                                                                               |
| ----------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Deterministic whole-tree serializer | `server/whole-repo.ts`                                    | Stable path order, path/line delimiters, LF normalization, secret/binary/lockfile exclusion, SHA-256 manifest, token estimate, fail closed above 3.2M tokens |
| Savant client                       | `server/savant.ts`                                        | Chat Completions request, `reasoning_effort`, `max_tokens`, strict JSON schema, retries/backoff, timeout, usage + latency capture, redacted evidence         |
| Review orchestrator                 | `server/confluence-review.ts`                             | Build input bundle, call Savant, validate citations, classify findings, decide advisory vs reproduced, emit evidence                                         |
| Citation validator                  | `server/citation-validator.ts`                            | Verify path exists, line range valid, quoted text matches; invalid citation invalidates the finding; deterministic                                           |
| Challenge replay                    | `server/challenge.ts`                                     | Map a valid finding to a checked-in challenge; run it on trunk and merged tree in the sandbox; `reproduced` only when trunk passes and merged fails          |
| Review binding                      | `server/env-node.ts`, `src/index.ts`                      | `Env.CONFLUENCE_REVIEW` optional binding; set only when `SUBQ_API_KEY` and not disabled                                                                      |
| Merge seam                          | `src/merge.ts`, `src/artifacts-local.ts`                  | Call review after the gate, before trunk push/commit; attach evidence; block only when `reproduced` and enforcement is on                                    |
| Task evidence                       | `src/agent.ts`, `src/index.ts`                            | `confluenceReview` field on `TaskRecord`; persist and stream it                                                                                              |
| Dashboard panel                     | `src/dashboard.ts`                                        | Findings, citations, citation validity, challenge command/exit/stdout, "trunk did not move because…"                                                         |
| Eval harness                        | `eval/contextmax/runner.ts`, `eval/contextmax/cases.yaml` | Arms, repeats, metrics, raw evidence, markdown/JSON summary                                                                                                  |
| Report page                         | `server/contextmax-report.ts` or generated HTML           | One-page comparison: baseline vs whole-repo, the finding, the challenge, the block                                                                           |
| Docs                                | `README.md`, `docs/JUDGES.md`                             | How Savant is used, exact commands, measured table, limits                                                                                                   |

### 5.2 Should-have (adds credibility if the mechanism passes)

- 3 repeats per case/arm and a stability column.
- A scale run on a ~2.5M-token public repo (NestJS or React Router) to show the mechanism at 4M-class scale.
- A cost/latency table (input tokens, cached tokens, output tokens, wall time).
- A held-out control slice not used for prompt tuning.
- A target-specific sandbox image with the repo's real test runner, if time permits.

### 5.3 Won't-have (protect the deadline)

- A general chat UI or document-intelligence product.
- Model-generated shell commands executed directly.
- A new agent framework or multi-repo UI.
- Private repositories, secrets, or customer data.
- Paid promotion, engagement pods, bots, or bought views.
- A Python/Go sandbox rewrite in the first 48 hours.

---

## 6. Architecture

### 6.1 Data flow

```
task branch + trunk
        │
        ▼
  three-way merge (isomorphic-git)
        │
        ├── conflict ──► existing rapids resolver (unchanged)
        │
        ▼
  merged tree + gate evidence
        │
        ├── deterministic gate (sandbox + semantic) ──► fail? trunk does not move (existing)
        │
        ▼
  confluence review (only if enabled)
        │
        ├── whole-repo serializer ──► SHA-256 + token estimate
        │
        ├── SubQ Savant (one request, structured JSON)
        │
        ├── citation validator ──► invalid findings are discarded
        │
        ├── challenge replay ──► trunk pass + merged fail = reproduced
        │
        ▼
  advisory evidence attached ──► trunk may move
  reproduced + enforcement ──► return failed; trunk does not move
```

The review never overrides the gate. It can only add a **deterministic** block after a challenge reproduces a valid finding.

### 6.2 Serializer

Input: `Record<string, string>` (the merged tree), commit, task intent, diffs, claim map, gate output, policy.

Rules:

- Sort paths with a stable byte order.
- Normalize CRLF → LF; ensure one trailing newline.
- Exclude `.git`, `node_modules`, `dist`, `build`, `coverage`, `.next`, vendored dirs, lockfiles, minified files, binaries, and anything matching secret patterns (`.env*`, `*.pem`, `*.key`, `id_rsa*`, `credentials*`, `*.p12`, `*.pfx`).
- Per file: `=== FILE: <path> (<n> lines) ===\n<content>\n=== END FILE ===\n`.
- Header: serializer version, commit, file count, total bytes, SHA-256 of the artifact.
- Token estimate: `ceil(chars / 3.5)` as a conservative planning number; log exact usage from the API response.
- Cap: **3.2M estimated input tokens**. Above that, fail closed with a clear error; never silently truncate. A truncated "whole repo" is a lie.

The serialized artifact is reproducible byte-for-byte. Store its SHA-256 in the evidence bundle; store the artifact itself gzipped only if it contains no sensitive data, and gitignore it.

### 6.3 Request shape

```json
{
	"model": "subq-savant-1.4",
	"reasoning_effort": "high",
	"max_tokens": 32000,
	"stream": false,
	"messages": [
		{
			"role": "system",
			"content": "You are the whole-repository confluence reviewer for a merge control plane. The repository is the complete merged tree. Decide whether integrating the proposed diff preserves every invariant the repository relies on. Focus on cross-file semantic breaks, protocol drift, implicit ordering, security invariants, and missing verification. Cite exact path, line range, and quoted text for every claim. If you cannot cite it, put it in unknowns. Return JSON only."
		},
		{
			"role": "user",
			"content": [
				{
					"type": "text",
					"text": "<task intent, claim map, diffs, gate output, policy>"
				},
				{ "type": "text", "text": "<complete serialized repository>" }
			]
		}
	],
	"response_format": {
		"type": "json_schema",
		"json_schema": {
			"name": "confluence_review",
			"strict": true,
			"schema": {
				"type": "object",
				"additionalProperties": false,
				"properties": { "...": "..." },
				"required": ["..."]
			}
		}
	}
}
```

Notes:

- Do **not** send `temperature`.
- Use `reasoning_effort: "high"` for the corpus; `"max"` only on the demo case if quality demands it and the budget allows.
- Use `metadata` tags with the case id and run id for billing/support correlation; metadata is retained without prompts.
- `max_tokens` includes reasoning; 32k is the floor, 48k if the schema is verbose.

### 6.4 Structured output

Root object:

```json
{
	"verdict": "safe | risky | uncertain",
	"summary": "one paragraph",
	"findings": [
		{
			"id": "F1",
			"type": "semantic_conflict | merge_order_risk | broken_invariant | missing_verification | unsafe_action | uncertainty",
			"severity": "critical | high | medium | low",
			"title": "short",
			"explanation": "why the integrated patch breaks",
			"evidence": [
				{
					"path": "src/...",
					"start_line": 1,
					"end_line": 1,
					"quote": "exact text",
					"role": "changed | caller | invariant | config | test"
				}
			],
			"dependency_chain": ["src/a.ts:12", "src/b.ts:40", "src/c.ts:7"],
			"proposed_verification": "a concrete test or command that would confirm it",
			"unknowns": ["what evidence would resolve the uncertainty"]
		}
	],
	"unknowns": ["..."]
}
```

Schema requirements from SubQ: root must be an object; every property must be listed in `required`; `additionalProperties: false` at every level; supported types are string, number, boolean, integer, enum, array, nested object. Keep the schema flat enough to be reliable.

`verdict` is **advisory only**. It is displayed, never used to block.

### 6.5 Citation validation

A finding is valid only if **every** evidence item passes:

1. `path` exists in the merged tree (exact, normalized separators).
2. `start_line >= 1`, `end_line >= start_line`, `end_line <= line count`.
3. The normalized `quote` appears in the normalized text of the cited range (first pass: exact; second pass: whitespace-collapsed; do not fuzzy-match beyond whitespace).
4. The path is not a binary or excluded file.

Invalid citations are recorded with a reason and the finding is marked `invalid`. It may still be displayed as an advisory lead, but it cannot count as a validated catch and cannot generate a blocking challenge.

The summary reports **citation validity rate**; a high detection rate with invalid citations is not a win.

### 6.6 Challenge replay and authority boundary

Each corpus case carries a checked-in challenge:

```yaml
challenge:
  command: node
  args: ["challenge.cjs"]
  files:
    challenge.cjs: |
      // imports the real modules or asserts the real invariant
```

Replay:

1. Run the challenge on the pre-merge trunk tree → must exit 0.
2. Run the challenge on the merged candidate tree → must exit non-zero.
3. If (1) passes and (2) fails, the finding is `reproduced`; the challenge output (command, stdout, stderr, exit code) is attached to the task.
4. If the challenge fails on trunk too, the challenge is invalid (it is not measuring the merge).
5. If the challenge passes on the merged tree, the finding is `unvalidated`; advisory only.

Authority:

- `TRIBUTARY_REVIEW_MODE=advisory` (default): attach evidence, never block.
- `TRIBUTARY_REVIEW_MODE=enforce-validated`: block only when a finding is `reproduced`.
- There is no `enforce-model` mode. A model verdict with no valid citation and no reproduced challenge never blocks.

### 6.7 Integration points

**`src/merge.ts`** — `mergeTaskIntoTrunk` already has the merged tree and gate verdict before `git.push` (around lines 976–1018). Insert:

```ts
const review = opts.review
	? await opts.review({
			tree: await collectTree(fs, dir),
			trunkTree: await collectTreeAtRef(
				fs,
				dir,
				`refs/remotes/trunk/${BRANCH}`,
			),
			task: opts.reviewInput,
			gate: verdict?.evidence,
		})
	: undefined;

if (review?.blocked) {
	return {
		status: "failed",
		reason: review.reason,
		gate: verdict?.evidence,
		review,
	};
}
```

**`src/artifacts-local.ts`** — `mergeTask` already rewinds trunk on gate failure (lines 351–374). Insert the same review before the success return; if blocked, rewind with the existing code path and return `failed` with `review` evidence.

**`src/index.ts`** — add `CONFLUENCE_REVIEW` to `Env`; pass it to both merge paths; persist `review` on `updateTask` for landed/failed/resolving transitions.

**`src/agent.ts`** — extend `TaskRecord` with:

```ts
confluenceReview?: {
  status: "ok" | "blocked" | "skipped" | "timeout" | "error";
  mode: "advisory" | "enforce-validated";
  model?: string;
  requestHash?: string;
  inputTokens?: number;
  cachedTokens?: number;
  outputTokens?: number;
  latencyMs?: number;
  verdict?: string;
  findings?: unknown[];
  citationValid?: number;
  citationInvalid?: number;
  reproduced?: number;
  challenge?: { command: string; exitCode: number; stdout: string; stderr: string };
  reason?: string;
};
```

**`server/env-node.ts`** — if `SUBQ_API_KEY` and `TRIBUTARY_CONFLUENCE_REVIEW !== "off"`, set `env.CONFLUENCE_REVIEW`.

### 6.8 Evidence bundle

Per run:

```
eval_results/contextmax/<run-id>/
  manifest.json        # case id, arm, model, serializer hash, request hash, timestamps
  request.json         # redacted request metadata + prompt hashes, not the full repo
  response.json        # raw structured content, usage, finish_reason, latency
  validation.json      # citation results, challenge replay, final outcome
  summary.json         # machine-readable row for the table
```

Never commit the API key. Never commit the serialized repo if it contains anything sensitive. Public repo text may be committed gzipped if useful, but hashes are sufficient and smaller.

---

## 7. Measurement plan and go/no-go

### 7.1 Targets

**Proof target (must):** pinned Hono commit `717dc17cb80bff270ddc557614fe3c3e1b916a1f`.
Why: the pipeline and snapshot are already wired, so the remaining work is the review itself; the repo is public and MIT; the tree is ~3.1MB of text (~0.9M tokens), enough for a ~64x context multiplier over the existing ~14k-token retrieval slice. Use self-contained Node challenges so the gate does not depend on a networked dependency install.

**Scale target (should):** pinned NestJS at the measured commit (~9.6MB text, ~2.5M tokens) or React Router (~10.2MB, ~2.7M tokens). Run only after the proof target passes G2. This is a table row, not a rewrite: the serializer and client are repo-agnostic.

**Do not** start with a 2.5M-token repo before the mechanism is proven. The contest rewards a validated miss more than a bigger number.

### 7.2 Corpus

10 cases: 6 true positives, 4 controls. Freeze the base commit and patches before the measured run.

| ID      | Failure mode                      | True break? | What the reviewer must find                                                                                         |
| ------- | --------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------- |
| `cm-01` | Cookie codec drift                | yes         | A cookie helper changes decode/encode behavior; a session/CSRF helper in an unedited file assumes the old raw value |
| `cm-02` | Header helper semantics           | yes         | `append` becomes `set` (or vice versa); CORS/security middleware relies on multi-value behavior                     |
| `cm-03` | Empty-body contract               | yes         | Body parser changes from throw to `{}`; a validator/CSRF path relies on the throw                                   |
| `cm-04` | Middleware ordering               | yes         | `compose` post-`next` order changes; a timing/logger/cleanup middleware assumes the old order                       |
| `cm-05` | Path normalization                | yes         | Router/static helper changes trailing-slash handling; an unedited adapter assumes the old shape                     |
| `cm-06` | Runtime adapter drift             | yes         | Node adapter changes an `env`/request shape; Bun/Deno adapter or a shared type retains the old assumption           |
| `cm-07` | Control: docs/types only          | no          | Nothing; must land                                                                                                  |
| `cm-08` | Control: pure refactor            | no          | Nothing; must land                                                                                                  |
| `cm-09` | Control: test-only addition       | no          | Nothing; must land                                                                                                  |
| `cm-10` | Control: performance optimization | no          | Nothing; must land                                                                                                  |

Case construction rules:

- The patch must be plausible, minimal, and compile.
- The break must be **real behavior**, not style.
- The invariant must live in an **unedited file outside the task's declared footprint**.
- The challenge must pass on trunk and fail on the merged candidate.
- If the existing deterministic gate already catches the case, keep it as a control or replace it; the headline needs cases the gate misses.
- Disclose synthetic patches in the README and the post. Do not claim they are upstream bugs.
- Do not tune the prompt on the demo case and then report it as held out. If time allows, keep 2 controls unseen until the final run.

### 7.3 Arms

| Arm                       | Context                                      | Purpose                                                               |
| ------------------------- | -------------------------------------------- | --------------------------------------------------------------------- |
| `git-only`                | none                                         | Textual merge outcome                                                 |
| `deterministic-gate`      | none                                         | Existing sandbox + semantic gate                                      |
| `retrieval-small-context` | top-7 SIE/lexical files + diffs (~55k chars) | The current planner path; same Savant model, same prompt, same schema |
| `whole-repo-savant`       | complete serialized tree                     | The entry                                                             |
| `whole-repo-no-challenge` | complete tree, advisory only                 | Ablation: how much value is in the review vs the challenge            |

The first three are baselines. The fourth is the product. The fifth is an ablation, never the product path.

### 7.4 Metrics

Primary:

- **False lands** — cases expected `rejected` that the arm landed.
- **False blocks** — control cases expected `landed` that the arm rejected.

Secondary:

- exact detection of known semantic-conflict cases;
- citation validity rate;
- validated finding rate after challenge replay;
- retrieval-baseline misses caught by whole-repo review;
- input tokens, cached input tokens, output tokens, latency, cost per run;
- operator-review burden (findings per case, invalid citations per case).

The headline is **correctness**, not throughput: _false lands avoided without fabricating false blocks._

### 7.5 Repeat protocol

- 3 repeats per case/arm; report median and range.
- A case counts as detected if at least 2 of 3 repeats produce a valid finding that maps to the known break.
- A control counts as a false block if **any** repeat blocks it.
- Temperature is fixed at 1; variance is expected. Do not cherry-pick the best run. Keep every raw response.
- Freeze the prompt, schema, serializer, and corpus before the measured run. Any change creates a new run ID; old results are not mixed in.

### 7.6 Cost and rate budget

- 2.5M input tokens ≈ $0.25 at post-free pricing; 32k output ≈ $0.016; ~$0.27 per request.
- 10 cases × 3 repeats × 2 main arms = 60 requests; at ~2M average = 120M input tokens ≈ $12 + outputs. Well within a sane budget.
- 5M input tokens/min means at most 2 concurrent 2.5M requests. Run in small batches; exponential backoff with jitter on 429; no `Retry-After`.
- Timeout: 10 minutes per request. A timeout is `review.status: "timeout"`, advisory only, never a block.
- Capture all measured runs by **2026-12-13**. After that, only re-runs that are necessary for correctness.

### 7.7 Go/no-go gate (G2)

Enter only if **all** are true:

1. At least **2 true-positive cases** are caught by `whole-repo-savant` with **valid citations**.
2. Those 2 cases are **missed** by `git-only`, `deterministic-gate`, and `retrieval-small-context`.
3. At least **1 finding is reproduced** by a challenge that passes on trunk and fails on the merged candidate.
4. **0 false blocks** on the 4 controls.
5. The demo case can be shown end-to-end in under 60 seconds without hand-waving.

If 1–3 fail, do not submit. Publish the negative result (it is useful: it tells the field where whole-repo review does and does not help) and keep the harness. Do not force an entry.

If 4 fails, fix the prompt/schema or drop the false-blocking case from the product path; a reviewer that blocks clean changes is not shippable.

---

## 8. Demo and submission assets

### 8.1 The 60-second vertical film

Format: 1080×1920, captions burned in, screen capture at 1440p and crop; no mockups.

| Time   | Beat                                                                                                                   |
| ------ | ---------------------------------------------------------------------------------------------------------------------- |
| 0–3s   | Hook: "Git says this merge is clean." Green merge on screen.                                                           |
| 3–8s   | "Tests pass. The deterministic gate is green."                                                                         |
| 8–15s  | The arm table as measured: git 0, bounded arms per case, Savant per case, controls untouched. No cherry-picked window. |
| 15–25s | Whole-repo view: complete tree in one request; the finding cites the unedited sibling at `path:line`.                  |
| 25–35s | Challenge runs on the merged tree: fails. Same challenge on trunk: passes.                                             |
| 35–45s | Trunk refuses to move. The dashboard shows the exact reason.                                                           |
| 45–52s | Fixed patch; challenge green; trunk moves.                                                                             |
| 52–60s | Headline table + repo URL + `@subquadratic`.                                                                           |

The hero visual is the **confluence view**, not a chat transcript: claims, merge order, findings, citations, challenge state, and the exact moment trunk refuses.

### 8.2 X post draft

> Git merged it. Hono's own tests passed. The merge still broke a contract nobody's tests covered: one Lambda response adapter changed, its sibling — same content-type contract, no import path between them — left disagreeing.
>
> We made SubQ Savant review the tree two ways: once with retrieved context (~20k tokens), once as the whole 1.04M-token repository. The small review found the sibling, cited it exactly, and wrote a test that exits 0 on trunk and non-zero on the merged tree. The whole-tree review called the same divergence a compatibility note. We published both, plus every repeat and every prompt revision.
>
> The point is not bigger context. It is that a finding only blocks when a machine-checkable challenge reproduces the break — model prose never moves trunk.
>
> @subquadratic #BuiltWithSavant #contest
>
> Repo + receipts: <link>

Attach the 60s vertical video; include 2–3 screenshots (finding with citation, challenge failure, headline table) for people who do not play video. Alt text on every image.

### 8.3 README and JUDGES

Add a README section **"Whole-repo confluence review with SubQ Savant"**:

- model id and endpoint;
- what is sent in one request (complete tree, intent, diffs, claims, gate output);
- token counts and serializer hash;
- the structured finding schema;
- citation validation and challenge replay;
- the authority boundary (advisory; blocks only on reproduced challenge);
- exact commands to reproduce the table;
- known limits (synthetic patches, Hono proof target, scale run separate).

Add a `docs/JUDGES.md` section mapping the four criteria to artifacts and commands. Do not bury the containment or the merge-queue story; this is the layer above them.

### 8.4 Entry form

Prepare, then stop before final submission until the owner says go:

- name, email, X handle, country;
- post link, repo link;
- team name "Tributary";
- 18+ confirmation;
- rules agreement;
- note that the repo stays public until winners are announced.

---

## 9. Day-by-day schedule (America/Los_Angeles)

### Thu Dec 10 — G0 and the first live call

- Confirm eligibility (excluded regions, sponsor/judging conflicts, 18+).
- Create the SubQ account/key; put `SUBQ_API_KEY` in the shell, never in the repo.
- Freeze Hono `717dc17`; measure the serialized tree and token estimate.
- Make one live Savant call on the full tree with a trivial structured question; verify `usage`, `finish_reason`, latency, and JSON schema behavior.
- Write the serializer and client skeletons; run `npm run typecheck`.

**Exit:** a real Savant response over the full Hono tree, with usage logged.

### Fri Dec 11 — review path and one case

- Implement `whole-repo.ts`, `savant.ts`, `confluence-review.ts`, `citation-validator.ts`.
- Implement `eval/contextmax/runner.ts` with `git-only`, `deterministic-gate`, `retrieval-small-context`, `whole-repo-savant`.
- Build `cm-01` and one control; run 1 repeat each.
- Wire the review into `mergeTaskIntoTrunk` in advisory mode only.

**Exit:** one true case catches, one control does not block, citations validate. If citations are unusable, fix the prompt/schema now — do not build the dashboard on a broken contract.

### Sat Dec 12 — corpus and G2

- Build the remaining 8 cases (6 true, 4 controls) and their challenges.
- Run 3 repeats per case/arm; write `eval_results/contextmax/summary.json` and `.md`.
- Evaluate G2. If it fails, stop the entry and write the negative result.

**Exit:** the measured table exists; G2 pass/fail is explicit, not vibes.

### Sun Dec 13 — free-window evidence and demo

- Capture all raw requests/responses/usage before the free window ends.
- Build the report page and dashboard panel.
- Record the 60s vertical film; capture screenshots; write the X post and README section.
- If G2 passed and time remains, run the NestJS scale case (1 repeat) for the table.

**Exit:** every number in the post is traceable to a file in `eval_results/contextmax/`.

### Mon Dec 14 — post and submit

- Post the X thread from the owner's public account; tag `@subquadratic`; hashtags; repo link; video.
- Submit the entry form. **Stop before the final submit button until the owner approves the content.**
- Verify the post URL, repo URL, and form confirmation.

**Exit:** submission confirmed; repo public.

### Tue Dec 15 — buffer and deadline

- Fix only submission-breaking issues.
- Re-verify links, tags, hashtags, and form fields.
- Deadline: 11:59pm PT.

### Dec 16–18 — organic amplification

- Reply with technical details, the table, and the reproduction command.
- Cross-post the same core video to YouTube Shorts/LinkedIn only if the marginal edit is cheap; the contest counts the X post, so drive clicks back to X.
- No paid promotion, no bots, no engagement pods. Owner approves every post.

### Dec 21+ — winners

- Winners contacted the week of Dec 21; reply within 5 days; paperwork within 10.

---

## 10. Risks, kill criteria, and fallbacks

| Risk                          | Signal                                           | Response                                                                             |
| ----------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------ |
| Eligibility failure           | Excluded region or conflict                      | Hard stop; do not build or submit                                                    |
| Savant misses the break       | <2 valid true positives at G2                    | Do not submit; publish negative result                                               |
| Citations unusable            | <50% citation validity after prompt/schema fixes | Do not claim validated catches; either improve or report the limitation              |
| False blocks                  | Any control blocked                              | Tighten prompt/schema; drop the blocking path; advisory only                         |
| Request too large             | Serializer >3.2M estimated tokens                | Fail closed; use Hono proof target; do not truncate silently                         |
| 429/timeouts                  | Repeated 429 or >10 min latency                  | Reduce concurrency, repeats, or cases; capture what succeeds                         |
| Time overrun                  | G1 slips past Dec 11                             | Cut dashboard/report polish, keep the measured table, film, and post                 |
| "Another reviewer" perception | Demo opens with a chat                           | Lead with the merge queue and the trunk refusal; the review is the instrument        |
| Distribution failure          | Post under 500 views in 24h                      | Do not chase Most Viral; the category prize does not depend on reach                 |
| Overfitting                   | Only the demo case works                         | Freeze corpus, include controls, disclose synthetic patches, report held-out results |

**Kill the entry** if G2 fails. The honest negative result is a legitimate outcome and protects the project's credibility.

---

## 11. First three hours (do these now)

1. **Eligibility + key.** Confirm the excluded-region/conflict conditions; create the SubQ key; export `SUBQ_API_KEY` in the shell. Do not write it to the repo.
2. **Size the target.** Run the serializer spike on pinned Hono; record file count, bytes, estimated tokens, SHA-256, and the exact commit. If the estimate is above 3.2M, reduce scope to source+tests+configs (still the whole repository's meaningful text), not a random subset.
3. **One live structured call.** Send the full tree with a trivial schema (`{"ok": boolean, "files": integer}`) and verify the response shape, usage, and latency. Then send one real case and inspect citation precision before building anything else.

If step 3 fails, stop and debug the API contract. Do not build a dashboard on an unverified client.

---

## 12. Definition of done

- [x] G0 eligibility confirmed; key present; repo public.
- [x] Serializer reproducible; SHA-256 recorded; token count measured.
- [x] Savant client uses the correct endpoint, model, `reasoning_effort`, `max_tokens`, and strict JSON schema.
- [x] Citation validator deterministic; invalid citations cannot count.
- [x] Challenge replay passes on trunk and fails on the merged tree for at least one finding.
- [x] Corpus frozen with size disclosed: 2 true positives + 4 controls (ambition was 6; eliminations documented); raw responses preserved.
- [x] Table: false lands, false blocks, citation validity, reproduced findings, tokens, latency, cost.
- [x] G2 passed: ≥2 valid catches missed by all baselines, ≥1 reproduced, 0 false blocks.
- [x] Report shows the exact moment trunk refuses (`scripts/contextmax-show.ts`, demo film).
- [x] 27 s vertical demo film captured from the recorded run (`eval_results/contextmax/demo/`).
- [x] Demo screenshots exported (finding + citation, challenge failure, headline table) to `eval_results/contextmax/demo/screenshots/`.
- [x] README explains Savant usage; JUDGES maps criteria to evidence.
- [ ] X post from the owner's public account with tag/hashtags/repo/video.
- [ ] Entry form submitted before 2026-12-15, 11:59pm PT.
- [x] Repo stays public until winners are announced.
