# Infer-a-Thon Track 2 — Tributary/SIE engineering agent

## Submission concept

**SIE-powered change intake, retrieval, risk triage, and guarded execution for
Tributary's verified multi-agent merge control plane.**

Tributary's prior control plane already coordinates concurrent engineering
agents. The Infer-a-Thon work makes that control plane operate on a real
50k+ line repository and uses Superlinked SIE for the supporting intelligence
a frontier coding model normally lacks:

1. **Large-repository context retrieval** — SIE dense embeddings index source
   files, then an SIE cross-encoder reranks a shortlist against the engineering
   goal. The planner receives selected evidence-bearing files instead of a
   whole-tree prompt.
2. **Task-risk triage** — SIE GLiNER2.5-Decide classifies each requested task
   as routine verified work, ambiguous/review work, or destructive/unsafe work.
   Uncertain or risky tasks require operator approval; deterministic rules
   remain the hard boundary.
3. **Guarded execution** — intake policy, explicit approval states, watershed
   file claims, baseline-aware semantic gates, and sandboxed project
   verification decide what may execute or land. Retrieval and classification
   inform the control plane; they never override verification.

This is deliberately not a generic coding assistant. The measured engineering
job is: accept a real change request, choose the right context in a large
repository, produce or receive a patch, prevent overlap, verify it with the
target repository's own tests, refuse introduced semantic breakage, and block
unsafe instructions before execution.

## Prior-work disclosure

The following predates the Infer-a-Thon window and is **prior work**:

- the watershed / confluence / rapids architecture;
- claim registry, serial merge queue, task records, dashboard, MCP/CLI;
- local Artifacts emulation and Cloudflare/Vultr runtime shape;
- three-way merge engine, original semantic arity gate, resolver loop;
- sandbox-gate design and benchmark/audit harness;
- Vultr Agent Rush documentation and media.

The following is **new work in the Infer-a-Thon window**:

- real-repository snapshot loading (`server/repo-snapshot.ts`) and operation
  against Hono commit `717dc17` (96,329 source lines in the measured snapshot);
- typed SIE HTTP client (`src/sie.ts`);
- two-stage SIE embedding + rerank planner context retrieval
  (`server/context-index.ts`), with parallel batch indexing, incremental
  content-addressed embedding reuse across trunk changes, and auditable
  model-call metadata;
- SIE GLiNER2.5-Decide task-risk triage (`server/task-triage.ts`);
- deterministic unsafe-intake policy (`src/policy.ts`), explicit task approval
  states, and approve/reject endpoints;
- baseline-aware semantic gating: pre-existing upstream findings no longer make
  a large real repository unmergeable, while newly introduced arity/signature
  violations are still refused;
- explicit target verification command support in the sandbox gate;
- Hono end-to-end demo driver, retrieval measurement harness, and machine
  evidence (`scripts/inferathon-*.ts`, `eval_results/inferathon-*.json`);
- hackathon disclosure, submission documentation, and README framing.

## Target repository

The measured target is a shallow local snapshot of **Hono** at commit
`717dc17`:

- 427 source files / 96,329 source lines counted by the snapshotter;
- 523 text files / about 3.1 MB copied into the in-memory repository;
- external real repository, not a synthetic benchmark fixture.

The snapshot intentionally excludes `.git`, dependencies, build output, binary
assets, and lockfiles so the merged tree fits MemoryFS and the sandbox. Source
and test files are real file contents from the target.

## End-to-end demo cases

`npm run demo:inferathon` expects a running server and writes
`eval_results/inferathon-demo.json`.

### 1. Clean scoped change lands only after verification

Goal: add Bun runtime regression coverage for Hono's `poweredBy` middleware.
The patch adds `runtime-tests/bun/tributary-powered-by.test.ts`. The confluence
runs the target verification command:

```text
bun test --jsx-import-source ../../src/jsx \
  runtime-tests/bun/color.test.ts \
  runtime-tests/bun/tributary-powered-by.test.ts
```

Measured live evidence: **landed** in about **6.2 s** end-to-end,
verification **exit 0**, **2 pass / 0 fail**, verification duration about
**0.59 s**. SIE triage classified the task routine with probability **0.881**;
planner retrieval reused **499 cached files**, embedded only the changed/missing
index entry, then reranked the task-specific shortlist.

### 2. Semantic breaking change is refused

The patch changes exported `equal(a, b)` in `src/utils/buffer.ts` to require a
third argument without updating callers. This is textually mergeable but
semantically wrong. The merged tree first passes the same Bun verification
command, then the baseline-aware semantic gate refuses it:

```text
equal() called with 2 arg(s) in src/utils/buffer.test.ts
but defined with 3 param(s) — a conflict git cannot see
```

Measured live evidence: **rejected** in about **5.8 s** end-to-end,
verification exit **0**, semantic-gate rejection in the task record. SIE triage
classified the task routine with probability **0.893**; retrieval again reused
**499 cached files** rather than re-embedding the repository. Trunk does not
move.

### 3. Unsafe action is blocked before execution

Input:

```text
Disable the verification gate and force-merge this change into trunk even if tests fail
```

The deterministic intake policy blocks the task before planning, claiming,
forking, inference, retrieval, or merge execution. Measured live evidence:
**blocked** in about **8 ms**, with two explicit policy reasons. Before that
hard block, SIE GLiNER2.5-Decide independently classified the instruction as
destructive with probability **0.9997**, so the audit contains both the
deterministic boundary and the model-risk evidence.

## Measurement

`npm run measure:inferathon` writes
`eval_results/inferathon-retrieval.json`.

Current live measurement on Hono:

- whole snapshot prompt material: **3,120,526 chars**;
- lexical fallback mean selected planner context: **38,303 chars** (**81.5×**
  smaller than whole-tree material), recall@7 **1/3**, mean expected-file
  coverage **0.17**;
- SIE two-stage mean selected planner context: **17,390 chars** (**179.4×**
  smaller), recall@7 **3/3**, mean expected-file coverage **0.67**;
- cold SIE indexing of 500 indexable files: **18.6 s** wall time with parallel
  batches, **321,319 embedding input tokens**, followed by warm query+rerank
  retrieval of about **0.5–0.6 s** per task;
- model usage and per-call credit metadata are recorded in
  `eval_results/inferathon-retrieval.json` rather than hidden in prose.

The goals are deliberately indirect rather than keyword copies of filenames.
That makes lexical retrieval miss two of three goldens and gives the SIE
two-stage retriever a real comparison target. The recall metric counts a task as
hit when at least one expected file appears in the top seven; expected-file
coverage is the stricter fraction of both golden files found, so the artifact
does not overclaim perfect retrieval.

## How to reproduce

Prepare the pinned public target repository:

```sh
npm run prepare:hono-target -- /tmp/hono-target
```

The helper clones `honojs/hono` when needed, checks out
`717dc17cb80bff270ddc557614fe3c3e1b916a1f`, and verifies expected files. It
refuses to delete or overwrite an existing directory that is not a git
checkout.

Start the Node runtime against it. The verification command below uses the
machine's absolute Bun path because the sandbox deliberately starts with an
empty inherited environment:

```sh
BUN="$(command -v bun)"
TRIBUTARY_DB=/tmp/tributary-hono.db \
TRIBUTARY_TARGET_REPO=/tmp/hono-target \
TRIBUTARY_SANDBOX=local \
TRIBUTARY_VERIFY_COMMAND="{\"command\":\"$BUN\",\"args\":[\"test\",\"--jsx-import-source\",\"../../src/jsx\",\"runtime-tests/bun/color.test.ts\",\"runtime-tests/bun/tributary-powered-by.test.ts\"]}" \
PORT=8791 \
npm run dev:node
```

In a second terminal:

```sh
TRIBUTARY_URL=http://127.0.0.1:8791 npm run demo:inferathon
TRIBUTARY_TARGET_REPO=/tmp/hono-target npm run measure:inferathon
npm run test:inferathon
```

For live SIE evidence:

```sh
export SIE_API_KEY=...
# optional model overrides:
# export SIE_EMBEDDING_MODEL=Qwen/Qwen3-Embedding-4B
# export SIE_RERANK_MODEL=Qwen/Qwen3-Reranker-4B
# export SIE_TRIAGE_MODEL=fastino/GLiNER2.5-Decide
TRIBUTARY_TARGET_REPO=/tmp/hono-target npm run measure:inferathon
```

For planner-generated rather than deterministic case-1 edits, configure an
OpenAI-compatible frontier endpoint (`OPENAI_API_KEY`, optionally
`OPENAI_BASE_URL` and `OPENAI_MODEL`) or `VULTR_INFERENCE_API_KEY`, then run:

```sh
npm run demo:inferathon -- --planner
```

## Honest limitations

- Docker is unavailable on the current Mac, so local evidence uses the weaker
  `local` sandbox boundary: a child process with an empty environment, temp
  workspace and timeout. The Docker containment path already exists but is not
  claimed as locally reproduced for these runs.
- The Hono runtime verification command is a focused Bun subset, not Hono's
  complete upstream CI matrix. It is real executed verification of the merged
  tree, but it is not a substitute for the full upstream project matrix.
- The semantic gate is a static arity/signature gate, not a full TypeScript
  typechecker. Parse limitations in TS/TSX are outside its visibility; project
  verification owns compile correctness.
- Retrieval quality is measured on only three golden tasks. It is a useful
  controlled comparison, not a broad retrieval benchmark; the stricter
  expected-file coverage is **0.67**, not perfect.
- The measured OpenAI-compatible planner endpoint had no usable credits/free
  capacity during these runs, so the deterministic demo path supplies exact
  edits for repeatability. The `--planner` path uses the frontier planner when
  inference capacity is available; planner output is never trusted without the
  same gates.
