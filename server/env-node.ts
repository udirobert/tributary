/**
 * Builds the `Env` binding object for Node/Vultr mode. Every Workers binding
 * the Worker module touches gets a same-shape, Vultr-side implementation:
 *
 *   CLAIM_REGISTRY   -> singleton ClaimRegistry instance; ctx.storage.sql is
 *                       node:sqlite (file-backed, like DO storage)
 *   LOCAL_ARTIFACTS  -> singleton LocalArtifacts instance on its MemoryFS
 *   MERGE_QUEUE      -> in-process serial drain (the max_concurrency = 1
 *                       semantics the confluence depends on)
 *   AI               -> Vultr Serverless Inference, when
 *                       VULTR_INFERENCE_API_KEY is set
 *   SANDBOX_GATE     -> Docker-isolated test gate (server/sandbox.ts)
 *
 * `wrangler dev`/`wrangler deploy` never import this file — the Cloudflare
 * deployment keeps its real bindings unchanged.
 */
import { DatabaseSync } from "node:sqlite";
import { makeSandboxGate, sandboxProvider } from "./sandbox";
import { makeConfluenceReviewer } from "./confluence-gate";
import { vultrInference } from "./vultr-ai";
import { openAiInference } from "./openai-ai";
import { inferenceChain } from "./inference-chain";
import { readRepoSnapshot } from "./repo-snapshot";
import { makeContextRetriever } from "./context-index";
import { triageTaskWithSie } from "./task-triage";
import { guardTaskWithSie } from "./task-guard";
import { screenProposedActionWithSie } from "./action-guard";

interface WorkerModule {
	fetch(request: Request, env: unknown): Promise<Response>;
	queue(batch: { messages: { body: unknown }[] }, env: unknown): Promise<void>;
}

export function buildEnv(
	worker: WorkerModule,
	classes: {
		ClaimRegistry: new (ctx: unknown, env: unknown) => object;
		LocalArtifacts: new (ctx: unknown, env: unknown) => object;
	},
) {
	const env: Record<string, unknown> = {};
	env.REQUIRE_APPROVAL = process.env.TRIBUTARY_REQUIRE_APPROVAL === "1";

	// ── ClaimRegistry: DurableObjectState ctx over node:sqlite ───────────
	const dbPath = process.env.TRIBUTARY_DB ?? ".tributary-state.db";
	const db = new DatabaseSync(dbPath);
	const sql = {
		exec(query: string, ...params: unknown[]): Iterable<unknown> {
			const single = query.trim().replace(/;+\s*$/, "");
			// initSchema is the only multi-statement exec; run it directly.
			if (single.includes(";")) {
				db.exec(query);
				return [];
			}
			const stmt = db.prepare(single);
			if (stmt.columns().length === 0) {
				stmt.run(...(params as never[]));
				return [];
			}
			return stmt.all(...(params as never[])) as unknown[];
		},
	};
	const ctx = {
		storage: { sql },
		// The shim's exec is synchronous, so the callback completes inline.
		blockConcurrencyWhile(cb: () => unknown) {
			void cb();
		},
		waitUntil() {},
	};

	let registry: object | undefined;
	env.CLAIM_REGISTRY = {
		idFromName: () => "global",
		get: () => (registry ??= new classes.ClaimRegistry(ctx, env)),
	};

	let artifacts: object | undefined;
	env.LOCAL_ARTIFACTS = {
		idFromName: () => "default",
		get: () => (artifacts ??= new classes.LocalArtifacts(ctx, env)),
	};

	// ── MERGE_QUEUE: serial in-process drain ─────────────────────────────
	let tail: Promise<void> = Promise.resolve();
	env.MERGE_QUEUE = {
		send(body: unknown) {
			const run = tail.then(() => worker.queue({ messages: [{ body }] }, env));
			tail = run.then(
				() => undefined,
				(err) => console.error("[Queue] drain failed:", err),
			);
			// Queue.send resolves once the message is accepted, not after the
			// consumer finishes. Returning `run` deadlocks resolver retries,
			// which are sent from inside the queue handler itself.
			return Promise.resolve();
		},
	};

	// ── AI: frontier planner/resolver ────────────────────────────────────
	// Inference is a fallback chain: free-tier providers first, paid capacity
	// (Vultr) only as the floor — the public demo's planned spend is zero.
	// The legacy single-provider variables keep working inside the chain.
	const chain = inferenceChain();
	if (chain) {
		env.AI = chain;
	} else if (process.env.VULTR_INFERENCE_API_KEY) {
		env.AI = vultrInference();
	} else if (process.env.OPENAI_API_KEY) {
		env.AI = openAiInference();
	}

	// ── Real target repository snapshot ─────────────────────────────────
	if (process.env.TRIBUTARY_TARGET_REPO) {
		const snapshot = readRepoSnapshot(process.env.TRIBUTARY_TARGET_REPO);
		env.TRUNK_FILES = snapshot.files;
		env.TRUNK_INFO = snapshot.info;
		console.log(
			`[Tributary] target repo ${snapshot.info.path}: ` +
				`${snapshot.info.snapshottedFiles} files snapshotted, ` +
				`${snapshot.info.sourceLines} source lines` +
				(snapshot.info.commit ? `, commit ${snapshot.info.commit}` : ""),
		);
	}

	// ── SIE retrieval: planner context for large repos ──────────────────
	if (process.env.TRIBUTARY_CONTEXT !== "off") {
		env.CONTEXT_RETRIEVER = makeContextRetriever();
	}
	if (process.env.TRIBUTARY_TRIAGE !== "off") {
		env.TRIAGE_TASK = (goal: string) => triageTaskWithSie(goal);
	}
	if (process.env.TRIBUTARY_GUARD !== "off") {
		env.GUARD_TASK = (goal: string) => guardTaskWithSie(goal);
	}
	if (process.env.TRIBUTARY_ACTION_GUARD !== "off") {
		env.ACTION_GUARD = screenProposedActionWithSie;
	}

	// ── SANDBOX_GATE: merged tree checks run in an isolated container ────
	const gate = makeSandboxGate();
	if (gate) env.SANDBOX_GATE = gate;

	// ── CONFLUENCE_REVIEW: whole-repo Savant review after a green gate ───
	// Advisory by default; TRIBUTARY_REVIEW_MODE=enforce-validated is the only
	// setting that lets a reproduced challenge refuse a landing.
	const reviewMode =
		process.env.TRIBUTARY_REVIEW_MODE === "enforce-validated"
			? ("enforce-validated" as const)
			: ("advisory" as const);
	const reviewer =
		process.env.TRIBUTARY_CONFLUENCE_REVIEW === "off"
			? undefined
			: makeConfluenceReviewer({ gate, mode: reviewMode });
	if (reviewer) env.CONFLUENCE_REVIEW = reviewer;

	// ── RUNTIME_INFO: provider self-description for GET /config ─────────
	env.RUNTIME_INFO = {
		mode: "node/vultr",
		sandbox: sandboxProvider(),
		ai: chain
			? {
					provider: "chain",
					model: chain.model,
					// The order is the policy: free capacity first, paid capacity
					// last. Each entry's state is live — a provider in cooldown
					// failed its most recent call and is being skipped briefly.
					entries: chain.chain.map((c) => ({
						name: c.name,
						model: c.model,
						// Liveness must survive the RUNTIME_INFO snapshot: a plain
						// copy freezes every entry at its startup state.
						get state() {
							return c.state;
						},
					})),
				}
			: process.env.VULTR_INFERENCE_API_KEY
				? {
						provider: "vultr",
						model: process.env.VULTR_INFERENCE_MODEL ?? "vultr/glm-5.3-flash",
					}
				: process.env.OPENAI_API_KEY
					? {
							provider: "openai",
							model: process.env.OPENAI_MODEL ?? "gpt-4.1-mini",
						}
					: undefined,
		context:
			process.env.TRIBUTARY_CONTEXT === "off"
				? { strategy: "whole-tree" }
				: {
						strategy: process.env.SIE_API_KEY
							? "sie-two-stage"
							: "lexical-fallback",
						embeddingModel: process.env.SIE_EMBEDDING_MODEL,
						rerankModel: process.env.SIE_RERANK_MODEL,
					},
		approval: { required: process.env.TRIBUTARY_REQUIRE_APPROVAL === "1" },
		review: reviewer
			? { mode: reviewMode, model: process.env.SUBQ_MODEL ?? "subq-savant-1.4" }
			: { mode: "off" },
		triage:
			process.env.TRIBUTARY_TRIAGE === "off"
				? { strategy: "off" }
				: {
						strategy: process.env.SIE_API_KEY
							? "sie-gliner-decide"
							: "deterministic-only",
						model: process.env.SIE_TRIAGE_MODEL,
					},
		guard:
			process.env.TRIBUTARY_GUARD === "off"
				? { strategy: "off" }
				: {
						strategy: process.env.SIE_API_KEY
							? "sie-qwen3guard"
							: "deterministic-only",
						model: process.env.SIE_GUARD_MODEL,
					},
		actionGuard:
			process.env.TRIBUTARY_ACTION_GUARD === "off"
				? { strategy: "off" }
				: {
						strategy: process.env.SIE_API_KEY
							? "sie-gliner+qwen3guard"
							: "deterministic-only",
						model: process.env.SIE_ACTION_TRIAGE_MODEL,
					},
		target: env.TRUNK_INFO as Record<string, unknown> | undefined,
	};

	return env;
}
