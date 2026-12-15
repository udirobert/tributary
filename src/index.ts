import git from "isomorphic-git";
import http from "isomorphic-git/http/web";
import { MemoryFS } from "./memory-fs";
import { DurableObject } from "cloudflare:workers";

import { resolveConflict } from "./resolver";
import { mergeTaskIntoTrunk } from "./merge";
import { DASHBOARD_HTML } from "./dashboard";
import { publicFileResponse } from "./site";
import { LocalArtifacts } from "./artifacts-local";
import { assessTaskSafety } from "./policy";
import {
	enqueueAgentTask,
	prepareAgentTask,
	runAgentTask,
	type TaskRecord,
} from "./agent";

export { LocalArtifacts };

/**
 * Public-demo dispatch caps. The hosted instance is a zero-budget artifact:
 * these bound what one visitor (or one script) can burn in shared inference
 * quota and container compute. They are abuse mitigation, not a security
 * boundary — a determined abuser rotates IPs; the global cap is the real
 * circuit breaker. Exposed in /config because the posture should be
 * inspectable, not implied.
 */
export const DISPATCH_LIMITS = {
	perIpHourly: 5,
	globalDaily: 80,
};

/**
 * Tributary — the coordination Worker.
 *
 * The pipeline is a river. Each agent's change is a **tributary**; the verified
 * main branch is the **trunk**; the stages along the way are named for the
 * water. Stage 1, the **watershed** (`ClaimRegistry`), refuses and queues
 * overlapping footprints before any work starts. Stage 2, the **confluence**
 * (`MERGE_QUEUE`), is the serial place where finished tributaries join the
 * trunk — each landed only when a real three-way merge and the test gate are
 * green. Stage 3, the **rapids** (`resolveConflict`), is the last resort for
 * the residual conflicts that survived both.
 *
 * Infrastructure identifiers keep their original names — `MERGE_QUEUE`,
 * `merge-queue`, `ClaimRegistry` — because they are plumbing, not prose; the
 * river vocabulary lives in comments, log labels, and the docs.
 */
export interface Env {
	// Real Cloudflare Artifacts binding: remote-only, requires a Workers paid
	// plan, and has no local simulator, so it is only declared by configs that
	// target a paid account. Absent in the default (offline) config, where
	// LOCAL_ARTIFACTS serves the same surface instead. See src/artifacts-local.ts.
	ARTIFACTS?: any;
	LOCAL_ARTIFACTS?: DurableObjectNamespace<LocalArtifacts>;
	CLAIM_REGISTRY: DurableObjectNamespace<ClaimRegistry>;
	MERGE_QUEUE: Queue;
	/** Workers AI binding — present when [ai] is configured in wrangler.toml. */
	AI?: import("./resolver").AiBinding;
	/**
	 * Sandboxed gate runner — set by the Node/Vultr runtime
	 * (server/env-node.ts). When present, the merged tree's checks execute
	 * inside an isolated container instead of in-process. Unset under
	 * wrangler, where the in-process gates run as before.
	 */
	SANDBOX_GATE?: import("./merge").SandboxGate;
	/**
	 * Whole-repository review (Node runtime, server/confluence-gate.ts).
	 * Advisory evidence attached to the task; blocks only a reproduced
	 * challenge under enforce-validated mode.
	 */
	CONFLUENCE_REVIEW?: import("./merge").MergeReview;
	/** Optional large-repository planner context selector (Node runtime). */
	CONTEXT_RETRIEVER?: {
		select(
			goal: string,
			tree: Record<string, string>,
		): Promise<{ files: Record<string, string>; evidence: unknown }>;
	};
	/** Optional SIE task-risk classifier (Node runtime). */
	TRIAGE_TASK?: (goal: string) => Promise<{
		requiresApproval: boolean;
		reason: string;
		[key: string]: unknown;
	}>;
	/** Optional SIE safety guard for the requested action (Node runtime). */
	GUARD_TASK?: (goal: string) => Promise<{
		action: "allow" | "review" | "block";
		reason: string;
		[key: string]: unknown;
	}>;
	/** Optional SIE screen for the concrete patch before execution (Node runtime). */
	ACTION_GUARD?: (input: {
		goal: string;
		rationale?: string;
		footprint: string[];
		edits: Record<string, string>;
		before?: Record<string, string | null>;
	}) => Promise<{
		action: "allow" | "review" | "block";
		reason: string;
		[key: string]: unknown;
	}>;
	/** Seed files for LocalArtifacts when importing a real local repository. */
	TRUNK_FILES?: Record<string, string>;
	TRUNK_INFO?: Record<string, unknown>;
	/** Fail closed for consequential automated writes when enabled. */
	REQUIRE_APPROVAL?: boolean;

	/**
	 * Runtime self-description served at GET /config — set by the Node/Vultr
	 * entry so the UI can show which providers are actually live (inference
	 * model, sandbox mode). Absent under wrangler.
	 */
	RUNTIME_INFO?: {
		mode: string;
		sandbox: string;
		ai?: { provider: string; model: string };
		context?: {
			strategy: string;
			embeddingModel?: string;
			rerankModel?: string;
		};
		approval?: { required: boolean };
		review?: { mode: string; model?: string };
		triage?: { strategy: string; model?: string };
		guard?: { strategy: string; model?: string };
		actionGuard?: { strategy: string; model?: string };
		target?: Record<string, unknown>;
	};
}

const TRUNK_NAME = "ejs-trunk";
const TRUNK_SOURCE = {
	url: "https://github.com/mde/ejs.git",
	branch: "main",
};

/** Bound on the persisted event log. Replay reads whatever is retained. */
const EVENT_CAP = 2000;
/** Keep-alive cadence for SSE connections (proxies drop idle streams). */
const HEARTBEAT_MS = 15_000;

const SECURITY_HEADERS: Record<string, string> = {
	"Content-Security-Policy":
		"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'self'; object-src 'none'; frame-ancestors 'none'",
	"X-Content-Type-Options": "nosniff",
	"Referrer-Policy": "strict-origin-when-cross-origin",
	"Permissions-Policy":
		"accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=(), interest-cohort=()",
	"X-Frame-Options": "DENY",
	"Strict-Transport-Security": "max-age=31536000; includeSubDomains",
	"Cross-Origin-Resource-Policy": "same-origin",
};

function withSecurityHeaders(response: Response): Response {
	const headers = new Headers(response.headers);
	for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
		if (!headers.has(key)) headers.set(key, value);
	}
	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
}

function fnv1a(input: string): string {
	let hash = 0x811c9dc5;
	for (let i = 0; i < input.length; i++) {
		hash ^= input.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193) >>> 0;
	}
	return hash.toString(16).padStart(8, "0");
}

const DASHBOARD_ETAG = `"${fnv1a(DASHBOARD_HTML)}"`;

function dashboardResponse(request: Request): Response {
	const headers = new Headers({
		"Content-Type": "text/html; charset=utf-8",
		"Cache-Control": "no-cache",
		ETag: DASHBOARD_ETAG,
		Vary: "Accept-Encoding",
	});
	if (request.headers.get("if-none-match") === DASHBOARD_ETAG) {
		return new Response(null, { status: 304, headers });
	}
	return new Response(DASHBOARD_HTML, { headers });
}

/** The offline Artifacts provider, used when the real binding is not bound. */
function localArtifacts(env: Env): any {
	if (!env.LOCAL_ARTIFACTS) {
		throw new Error(
			"No Artifacts provider: bind LOCAL_ARTIFACTS or add the [[artifacts]] binding.",
		);
	}
	return env.LOCAL_ARTIFACTS.get(env.LOCAL_ARTIFACTS.idFromName("default"));
}

interface ArtifactRepoHandle {
	remote?: string;
	info(): Promise<{ remote?: string }>;
	createToken(
		scope: string,
		ttlSeconds: number,
	): Promise<{ plaintext: string }>;
}

async function repoCreds(env: Env, name: string) {
	using repo = (await env.ARTIFACTS.get(name)) as ArtifactRepoHandle;
	const remote = repo.remote ?? (await repo.info()).remote;
	if (!remote) throw new Error(`No git remote for Artifacts repo ${name}`);
	const token = await repo.createToken("write", 3600);
	return { remote, token: token.plaintext };
}

interface Claim {
	agentId: string;
	files: string[];
	expiresAt: number;
}

interface QueuedClaim {
	agentId: string;
	files: string[];
	ttlSeconds: number;
}

/** One entry in the bounded activity log the dashboard renders. */
export interface RegistryEvent {
	id: number;
	at: number;
	kind:
		"claim" | "queued" | "release" | "merge" | "conflict" | "resolver" | "task";
	agentId?: string;
	detail: string;
}

/** Context the confluence hands back when a tributary lands or is rejected. */
export interface MergeResult {
	success: boolean;
	agentId?: string;
	repo?: string;
	commit?: string;
	reason?: string;
}

/**
 * Files a task changed that it never declared. The confluence's pre-filter:
 * work outside the declared footprint is refused before a merge is spent on
 * it, so the watershed's promise is enforced against what the agent actually
 * pushed, not just what it promised.
 *
 * Exported so the benchmark harness (eval/runner.ts) exercises this exact
 * predicate rather than a copy of it — a benchmark that reimplements the rule
 * it is measuring proves nothing about the rule.
 */
function normalizeFootprintPath(path: string): string {
	return path.replace(/^\/+|\/+$/g, "");
}

/** True when `file` is the declared path or inside it as a directory scope. */
export function pathInFootprint(file: string, declared: string): boolean {
	const scope = normalizeFootprintPath(declared);
	const path = normalizeFootprintPath(file);
	return (
		scope === path ||
		path.startsWith(`${scope}/`) ||
		// Backward compatibility with the spike's basename-style declarations.
		scope.endsWith(`/${path}`)
	);
}

/** True when two declared file/directory scopes can affect the same path. */
function footprintsOverlap(a: string, b: string): boolean {
	return pathInFootprint(a, b) || pathInFootprint(b, a);
}

export function outOfFootprint(
	changed: string[],
	declared: string[],
): string[] {
	return changed.filter((f) => !declared.some((d) => pathInFootprint(f, d)));
}

/**
 * The watershed: partitions the flow so two tributaries never hold the same
 * file at once. Non-overlapping footprints are granted immediately;
 * overlapping ones are queued and promoted when the holder releases.
 */
/**
 * Best-effort client identity for rate limiting. The Node entry stamps
 * `x-tributary-client-ip` from the socket/forwarded-for chain; on Cloudflare
 * the edge-stamped `cf-connecting-ip` is already trustworthy. Everything
 * unknown shares one quota — conservative by construction.
 */
function clientKey(request: Request): string {
	return (
		request.headers.get("x-tributary-client-ip") ??
		request.headers.get("cf-connecting-ip") ??
		"unknown"
	);
}

export class ClaimRegistry extends DurableObject {
	private claims: Map<string, Claim> = new Map();
	private waitlist: QueuedClaim[] = [];
	/** Open SSE connections, keyed by an opaque subscriber id. */
	private subscribers: Map<
		number,
		ReadableStreamDefaultController<Uint8Array>
	> = new Map();
	private heartbeats: Map<number, ReturnType<typeof setInterval>> = new Map();
	private subscriberSeq = 0;
	private encoder = new TextEncoder();
	/** Waitlist insertion order, so promotion stays FIFO across restarts. */
	private waitlistSeq = 0;
	private eventSeq = 0;
	private stats = {
		conflictsPrevented: 0,
		resolverInvocations: 0,
		rejections: 0,
		trunkStatus: "green",
		totalMerges: 0,
		lastMerge: null as null | {
			agentId?: string;
			repo?: string;
			commit?: string;
			at: number;
		},
	};

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		this.ctx.blockConcurrencyWhile(async () => {
			this.initSchema();
			this.loadFromSql();
		});
	}

	private get sql() {
		return this.ctx.storage.sql;
	}

	/**
	 * SQLite schema. Every mutation writes only the rows it changed — the old
	 * `save()` rewrote claims, waitlist, stats and the whole event array on
	 * every claim and release, which is write amplification that grows with
	 * the log.
	 */
	private initSchema() {
		this.sql.exec(`
			CREATE TABLE IF NOT EXISTS claims (
				agent_id TEXT PRIMARY KEY,
				files TEXT NOT NULL,
				expires_at INTEGER NOT NULL
			);
			CREATE TABLE IF NOT EXISTS waitlist (
				agent_id TEXT PRIMARY KEY,
				files TEXT NOT NULL,
				ttl_seconds INTEGER NOT NULL,
				seq INTEGER NOT NULL
			);
			CREATE TABLE IF NOT EXISTS events (
				id INTEGER PRIMARY KEY,
				at INTEGER NOT NULL,
				kind TEXT NOT NULL,
				agent_id TEXT,
				detail TEXT NOT NULL
			);
			CREATE TABLE IF NOT EXISTS meta (
				key TEXT PRIMARY KEY,
				value TEXT NOT NULL
			);
			CREATE TABLE IF NOT EXISTS tasks (
				id TEXT PRIMARY KEY,
				agent_id TEXT NOT NULL,
				goal TEXT NOT NULL,
				footprint TEXT NOT NULL,
				status TEXT NOT NULL,
				plan TEXT,
				edits TEXT,
				before TEXT,
				repo TEXT,
				commit_hash TEXT,
				gate TEXT,
				resolution TEXT,
				guard TEXT,
				action_guard TEXT,
				reason TEXT,
				history TEXT,
				created_at INTEGER NOT NULL,
				updated_at INTEGER NOT NULL
			);
		`);
		// Existing databases pick up the new columns idempotently.
		for (const col of [
			"before",
			"history",
			"approval",
			"triage",
			"guard",
			"action_guard",
			"confluence_review",
		]) {
			try {
				this.sql.exec(`ALTER TABLE tasks ADD COLUMN ${col} TEXT`);
			} catch {
				// already present
			}
		}
	}

	private loadFromSql() {
		for (const row of this.sql.exec(
			"SELECT agent_id, files, expires_at FROM claims",
		)) {
			const claim: Claim = {
				agentId: row.agent_id as string,
				files: JSON.parse(row.files as string) as string[],
				expiresAt: row.expires_at as number,
			};
			this.claims.set(claim.agentId, claim);
		}
		for (const row of this.sql.exec(
			"SELECT agent_id, files, ttl_seconds, seq FROM waitlist ORDER BY seq",
		)) {
			this.waitlist.push({
				agentId: row.agent_id as string,
				files: JSON.parse(row.files as string) as string[],
				ttlSeconds: row.ttl_seconds as number,
			});
			this.waitlistSeq = Math.max(this.waitlistSeq, row.seq as number);
		}
		// Merge over defaults so fields added in later versions start sane.
		const statsRow = [
			...this.sql.exec("SELECT value FROM meta WHERE key = 'stats'"),
		][0];
		if (statsRow) {
			this.stats = { ...this.stats, ...JSON.parse(statsRow.value as string) };
		}
		const maxEvent = [
			...this.sql.exec("SELECT COALESCE(MAX(id), 0) AS m FROM events"),
		][0];
		this.eventSeq = (maxEvent?.m as number) ?? 0;
	}

	private saveStats() {
		this.sql.exec(
			"INSERT OR REPLACE INTO meta (key, value) VALUES ('stats', ?)",
			JSON.stringify(this.stats),
		);
	}

	private putClaim(claim: Claim) {
		this.claims.set(claim.agentId, claim);
		this.sql.exec(
			"INSERT OR REPLACE INTO claims (agent_id, files, expires_at) VALUES (?, ?, ?)",
			claim.agentId,
			JSON.stringify(claim.files),
			claim.expiresAt,
		);
	}

	private dropClaim(agentId: string) {
		this.claims.delete(agentId);
		this.sql.exec("DELETE FROM claims WHERE agent_id = ?", agentId);
	}

	private setWaitlistEntry(entry: QueuedClaim & { seq: number }) {
		this.sql.exec(
			"INSERT OR REPLACE INTO waitlist (agent_id, files, ttl_seconds, seq) VALUES (?, ?, ?, ?)",
			entry.agentId,
			JSON.stringify(entry.files),
			entry.ttlSeconds,
			entry.seq,
		);
	}

	private removeWaitlistEntry(agentId: string) {
		this.sql.exec("DELETE FROM waitlist WHERE agent_id = ?", agentId);
	}

	/**
	 * Append one row to the activity log. Append-only: the live feed reads the
	 * last 40 rows, `?replay` reads the whole retained history, and neither
	 * depends on rewriting the log.
	 */
	private recordEvent(
		kind: RegistryEvent["kind"],
		detail: string,
		agentId?: string,
	) {
		const id = ++this.eventSeq;
		this.sql.exec(
			"INSERT INTO events (id, at, kind, agent_id, detail) VALUES (?, ?, ?, ?, ?)",
			id,
			Date.now(),
			kind,
			agentId ?? null,
			detail,
		);
		// Bound the log so a long-lived registry cannot grow without limit.
		if (id > EVENT_CAP) {
			this.sql.exec("DELETE FROM events WHERE id <= ?", id - EVENT_CAP);
		}
	}

	private checkOverlap(files: string[], self?: string): string | null {
		const now = Date.now();
		for (const [agentId, claim] of [...this.claims]) {
			if (claim.expiresAt < now) this.dropClaim(agentId);
		}

		// Directory scopes are allowed, so exact path matching is not sufficient:
		// a claim on `src` must conflict with `src/index.ts`, and vice versa. The
		// fleet-control plane favors correctness here; claim sets are small compared
		// with repository file counts and expire quickly.
		for (const [agentId, claim] of this.claims) {
			if (agentId === self) continue;
			if (
				files.some((file) =>
					claim.files.some((claimed) => footprintsOverlap(file, claimed)),
				)
			) {
				return agentId;
			}
		}
		return null;
	}

	/**
	 * Grant the first waitlisted claim that no longer overlaps. Called after a
	 * release (and after expiry cleanup), so queued agents land automatically
	 * instead of waiting for their client to retry — and the dashboard
	 * waitlist actually drains.
	 */
	private promoteWaitlist() {
		const idx = this.waitlist.findIndex(
			(w) => !this.checkOverlap(w.files, w.agentId),
		);
		if (idx === -1) return;
		const [next] = this.waitlist.splice(idx, 1);
		this.removeWaitlistEntry(next.agentId);
		this.putClaim({
			agentId: next.agentId,
			files: next.files,
			expiresAt: Date.now() + (next.ttlSeconds ?? 300) * 1000,
		});
		this.recordEvent(
			"claim",
			`promoted from waitlist: ${next.files.join(", ")}`,
			next.agentId,
		);
	}

	async requestClaim(
		agentId: string,
		files: string[],
		ttlSeconds: number = 300,
	) {
		const conflictingAgent = this.checkOverlap(files, agentId);
		if (conflictingAgent) {
			// Skip re-queueing an agent that is already waiting (client retries).
			if (!this.waitlist.some((w) => w.agentId === agentId)) {
				const entry = {
					agentId,
					files,
					ttlSeconds,
					seq: ++this.waitlistSeq,
				};
				this.waitlist.push(entry);
				this.setWaitlistEntry(entry);
				this.stats.conflictsPrevented++;
				this.recordEvent(
					"queued",
					`overlaps ${conflictingAgent} on ${files.join(", ")} — queued, not failed`,
					agentId,
				);
			}
			this.saveStats();
			this.broadcastState();
			return { status: "queued", conflictingAgent };
		}

		// Grant — and drop any waitlist entry this agent held from earlier
		// retries, so the dashboard waitlist reflects real pending work.
		if (this.waitlist.some((w) => w.agentId === agentId)) {
			this.waitlist = this.waitlist.filter((w) => w.agentId !== agentId);
			this.removeWaitlistEntry(agentId);
		}

		this.putClaim({
			agentId,
			files,
			expiresAt: Date.now() + ttlSeconds * 1000,
		});
		this.recordEvent("claim", `granted ${files.join(", ")}`, agentId);
		this.saveStats();
		this.broadcastState();
		return { status: "granted" };
	}

	async releaseClaim(agentId: string) {
		const claim = this.claims.get(agentId);
		this.dropClaim(agentId);
		this.promoteWaitlist();

		this.recordEvent(
			"release",
			claim ? `released ${claim.files.join(", ")}` : "released claim",
			agentId,
		);
		this.saveStats();
		this.broadcastState();
		return { status: "released" };
	}

	async recordMergeResult(result: MergeResult) {
		this.stats.totalMerges++;
		if (result.success) {
			this.stats.trunkStatus = "green";
			this.stats.lastMerge = {
				agentId: result.agentId,
				repo: result.repo,
				commit: result.commit,
				at: Date.now(),
			};
			this.recordEvent(
				"merge",
				`landed ${result.repo ?? "task"} on trunk` +
					(result.commit ? ` (${result.commit.slice(0, 8)})` : ""),
				result.agentId,
			);
		} else {
			// Trunk never goes red: the queue rejected the change before it
			// landed. Rejections are normal operation, not trunk damage.
			this.stats.rejections++;
			this.stats.resolverInvocations++;
			this.recordEvent(
				"conflict",
				`${result.repo ?? "task"} did not land: ${result.reason ?? "conflict"}`,
				result.agentId,
			);
			this.recordEvent(
				"resolver",
				`residual conflict for ${result.agentId ?? "agent"} routed to resolver`,
				result.agentId,
			);
		}
		this.saveStats();
		this.broadcastState();
	}

	/** One status frame — the exact body `GET /registry/status` returns. */
	private statusSnapshot() {
		this.checkOverlap([]); // Trigger expiration cleanup
		const events = [
			...this.sql.exec(
				"SELECT id, at, kind, agent_id, detail FROM events ORDER BY id DESC LIMIT 40",
			),
		].map((row) => ({
			id: row.id as number,
			at: row.at as number,
			kind: row.kind as RegistryEvent["kind"],
			agentId: (row.agent_id as string | null) ?? undefined,
			detail: row.detail as string,
		}));
		return {
			activeClaims: Array.from(this.claims.values()),
			waitlist: this.waitlist,
			stats: this.stats,
			// Newest first — the dashboard feed renders this directly.
			events,
			// Recent tasks — the product surface's primary objects.
			tasks: this.listTaskRows(50),
		};
	}

	async getStatus() {
		return this.statusSnapshot();
	}

	/**
	 * Server-sent events: a long-lived response stream the registry pushes to
	 * on every change, so the dashboard never polls. Replaceable by a
	 * hibernating WebSocket if idle cost ever matters — this keeps the DO awake
	 * for the life of the connection.
	 */
	async subscribe(): Promise<Response> {
		const snapshot = this.sseFrame("snapshot", this.statusSnapshot());
		let subId = 0;
		const stream = new ReadableStream<Uint8Array>({
			start: (controller) => {
				subId = ++this.subscriberSeq;
				this.subscribers.set(subId, controller);
				controller.enqueue(this.encoder.encode(snapshot));
				const heartbeat = setInterval(() => {
					try {
						controller.enqueue(this.encoder.encode(": ping\n\n"));
					} catch {
						this.removeSubscriber(subId);
					}
				}, HEARTBEAT_MS);
				this.heartbeats.set(subId, heartbeat);
			},
			cancel: () => this.removeSubscriber(subId),
		});
		return new Response(stream, {
			headers: {
				"Content-Type": "text/event-stream",
				"Cache-Control": "no-cache",
				Connection: "keep-alive",
				"X-Accel-Buffering": "no",
			},
		});
	}

	private sseFrame(event: string, data: unknown) {
		return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
	}

	/** Push current state to every open SSE connection (no-op when idle). */
	private broadcastState() {
		if (this.subscribers.size === 0) return;
		const frame = this.encoder.encode(
			this.sseFrame("update", this.statusSnapshot()),
		);
		for (const [id, controller] of [...this.subscribers]) {
			try {
				controller.enqueue(frame);
			} catch {
				this.removeSubscriber(id);
			}
		}
	}

	private removeSubscriber(id: number) {
		const heartbeat = this.heartbeats.get(id);
		if (heartbeat) {
			clearInterval(heartbeat);
			this.heartbeats.delete(id);
		}
		const controller = this.subscribers.get(id);
		this.subscribers.delete(id);
		try {
			controller?.close();
		} catch {
			// already closed by the client
		}
	}

	// ── tasks ────────────────────────────────────────────────────────────────
	//
	// A task is the product-level entity: a goal dispatched to an agent that
	// flows through the pipeline and carries its artifacts (plan, edits,
	// commit, gate evidence, resolution) as fields the UI renders.

	/** Statuses that move the feed — quiet transitions stay out of the log. */
	private static EVENTFUL_STATUS = new Set([
		"landed",
		"rejected",
		"resolving",
		"failed",
	]);

	// ── dispatch rate limiting ─────────────────────────────────────────
	// In-memory sliding windows keyed by client identity. In-memory is
	// deliberate: a restart or DO eviction resets the windows, which only
	// ever *loosens* the cap briefly — acceptable for a cost ceiling.
	private rateWindows = new Map<string, number[]>();

	/**
	 * Record `cost` dispatch units against the client key and the global
	 * budget, or refuse when either window is full. Costs: a single task
	 * is 1, the demo pack is 3 — every unit eventually burns inference
	 * and a sandboxed execution.
	 */
	checkDispatchRate(
		key: string,
		cost: number,
	): { allowed: boolean; error?: string } {
		const now = Date.now();
		const dayAgo = now - 86_400_000;
		const hourAgo = now - 3_600_000;
		const read = (k: string, since: number) =>
			(this.rateWindows.get(k) ?? []).filter((t) => t > since);
		if (
			read(`ip:${key}`, hourAgo).length + cost >
			DISPATCH_LIMITS.perIpHourly
		) {
			return {
				allowed: false,
				error:
					`demo dispatch limit reached — the public instance allows ` +
					`${DISPATCH_LIMITS.perIpHourly} automated tasks per visitor per hour ` +
					`so it stays free for everyone. The ledger already shows completed ` +
					`runs of the same arc.`,
			};
		}
		if (read("global", dayAgo).length + cost > DISPATCH_LIMITS.globalDaily) {
			return {
				allowed: false,
				error:
					"the public demo's daily automated-work budget is spent — come " +
					"back tomorrow. The ledger already shows completed runs of the same arc.",
			};
		}
		const bump = (k: string) => {
			const arr = (this.rateWindows.get(k) ?? []).filter((t) => t > dayAgo);
			for (let i = 0; i < cost; i++) arr.push(now);
			this.rateWindows.set(k, arr);
		};
		bump(`ip:${key}`);
		bump("global");
		return { allowed: true };
	}

	async createTask(t: {
		id: string;
		agentId: string;
		goal: string;
		footprint: string[];
		edits?: Record<string, string>;
		approval?: TaskRecord["approval"];
		triage?: unknown;
		guard?: unknown;
	}): Promise<TaskRecord> {
		const now = Date.now();
		const task: TaskRecord = {
			id: t.id,
			agentId: t.agentId,
			goal: t.goal,
			footprint: t.footprint,
			status:
				t.approval?.state === "rejected"
					? "blocked"
					: t.approval?.state === "pending"
						? "awaiting-approval"
						: "planning",
			edits: t.edits,
			approval: t.approval,
			triage: t.triage,
			guard: t.guard,
			createdAt: now,
			updatedAt: now,
		};
		this.sql.exec(
			"INSERT INTO tasks (id, agent_id, goal, footprint, status, edits, approval, triage, guard, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
			task.id,
			task.agentId,
			task.goal,
			JSON.stringify(task.footprint),
			task.status,
			task.edits ? JSON.stringify(task.edits) : null,
			task.approval ? JSON.stringify(task.approval) : null,
			task.triage ? JSON.stringify(task.triage) : null,
			task.guard ? JSON.stringify(task.guard) : null,
			now,
			now,
		);
		this.recordEvent("task", `dispatched: ${t.goal.slice(0, 96)}`, t.agentId);
		this.broadcastState();
		return task;
	}

	private taskFromRow(row: Record<string, unknown>): TaskRecord {
		const json = (v: unknown) =>
			v == null ? undefined : JSON.parse(v as string);
		return {
			id: row.id as string,
			agentId: row.agent_id as string,
			goal: row.goal as string,
			footprint: json(row.footprint) ?? [],
			status: row.status as string,
			plan: json(row.plan),
			edits: json(row.edits),
			before: json(row.before),
			repo: (row.repo as string) ?? undefined,
			commit: (row.commit_hash as string) ?? undefined,
			gate: json(row.gate),
			resolution: json(row.resolution),
			approval: json(row.approval),
			triage: json(row.triage),
			guard: json(row.guard),
			actionGuard: json(row.action_guard),
			confluenceReview: json(row.confluence_review),
			reason: (row.reason as string) ?? undefined,
			history: json(row.history),
			createdAt: row.created_at as number,
			updatedAt: row.updated_at as number,
		};
	}

	async getTask(id: string): Promise<TaskRecord | null> {
		const row = [...this.sql.exec("SELECT * FROM tasks WHERE id = ?", id)][0];
		return row ? this.taskFromRow(row) : null;
	}

	private listTaskRows(limit = 50): TaskRecord[] {
		return [
			...this.sql.exec(
				"SELECT * FROM tasks ORDER BY created_at DESC LIMIT ?",
				limit,
			),
		].map((row) => this.taskFromRow(row));
	}

	async listTasks(limit = 50): Promise<TaskRecord[]> {
		return this.listTaskRows(limit);
	}

	async updateTask(
		id: string,
		patch: Partial<TaskRecord>,
	): Promise<TaskRecord | null> {
		const existing = await this.getTask(id);
		if (!existing) return null;
		const next: TaskRecord = {
			...existing,
			...patch,
			updatedAt: Date.now(),
		};
		// Status transitions accumulate a timeline the drawer renders.
		if (next.status !== existing.status) {
			next.history = [
				...(existing.history ?? [
					{ status: existing.status, at: existing.createdAt },
				]),
				{
					status: next.status,
					at: next.updatedAt,
					reason: next.reason,
				},
			];
		}
		this.sql.exec(
			"UPDATE tasks SET status = ?, footprint = ?, plan = ?, edits = ?, before = ?, repo = ?, commit_hash = ?, gate = ?, resolution = ?, approval = ?, triage = ?, guard = ?, action_guard = ?, confluence_review = ?, reason = ?, history = ?, updated_at = ? WHERE id = ?",
			next.status,
			JSON.stringify(next.footprint),
			next.plan ? JSON.stringify(next.plan) : null,
			next.edits ? JSON.stringify(next.edits) : null,
			next.before ? JSON.stringify(next.before) : null,
			next.repo ?? null,
			next.commit ?? null,
			next.gate ? JSON.stringify(next.gate) : null,
			next.resolution ? JSON.stringify(next.resolution) : null,
			next.approval ? JSON.stringify(next.approval) : null,
			next.triage ? JSON.stringify(next.triage) : null,
			next.guard ? JSON.stringify(next.guard) : null,
			next.actionGuard ? JSON.stringify(next.actionGuard) : null,
			next.confluenceReview ? JSON.stringify(next.confluenceReview) : null,
			next.reason ?? null,
			next.history ? JSON.stringify(next.history) : null,
			next.updatedAt,
			id,
		);
		if (
			next.status !== existing.status &&
			ClaimRegistry.EVENTFUL_STATUS.has(next.status)
		) {
			this.recordEvent(
				"task",
				`${next.status}${next.reason ? ` — ${next.reason}` : ""}: ${next.goal.slice(0, 72)}`,
				next.agentId,
			);
		}
		this.broadcastState();
		return next;
	}

	/** Full retained event history, oldest first, for the `?replay` timeline. */
	async replay() {
		const events = [
			...this.sql.exec(
				"SELECT id, at, kind, agent_id, detail FROM events ORDER BY id ASC",
			),
		].map((row) => ({
			id: row.id as number,
			at: row.at as number,
			kind: row.kind as RegistryEvent["kind"],
			agentId: (row.agent_id as string | null) ?? undefined,
			detail: row.detail as string,
		}));
		return {
			startedAt: events.length > 0 ? events[0].at : null,
			events,
			stats: this.stats,
		};
	}
}

async function handleFetch(
	request: Request,
	env: Env,
	ctx?: ExecutionContext,
): Promise<Response> {
	const url = new URL(request.url);

	if (request.method === "GET") {
		if (url.pathname === "/") return dashboardResponse(request);
		const publicFile = publicFileResponse(url.pathname, url.origin);
		if (publicFile) return publicFile;
	}

	// The product surface: dispatch a goal to the built-in agent, then
	// watch the task flow through the pipeline. `edits` supplied in the
	// body skip the planning model (manual/demo path).
	if (url.pathname === "/tasks" && request.method === "POST") {
		const body = (await request.json().catch(() => ({}))) as any;
		if (typeof body.goal !== "string" || !body.goal.trim()) {
			return Response.json({ error: "goal is required" }, { status: 400 });
		}
		const id = `t-${crypto.randomUUID().slice(0, 8)}`;
		const stub = env.CLAIM_REGISTRY.get(
			env.CLAIM_REGISTRY.idFromName("global"),
		);
		const rate = await (
			stub as unknown as {
				checkDispatchRate(
					key: string,
					cost: number,
				): Promise<{ allowed: boolean; error?: string }>;
			}
		).checkDispatchRate(clientKey(request), 1);
		if (!rate.allowed) {
			return Response.json({ error: rate.error }, { status: 429 });
		}
		const footprint = Array.isArray(body.footprint) ? body.footprint : [];
		const edits =
			body.edits && typeof body.edits === "object" ? body.edits : undefined;
		const safety = assessTaskSafety({ goal: body.goal, footprint, edits });
		// Screen the request semantically before any frontier planner or execution
		// tool runs. Triage and guard are independent SIE signals: GLiNER decides
		// whether the work is routine/review/destructive, while Qwen3Guard judges
		// harmfulness. Both are retained in the audit even when deterministic
		// intake has already found a hard block.
		const [triage, guard] = await Promise.all([
			env.TRIAGE_TASK ? env.TRIAGE_TASK(body.goal) : undefined,
			env.GUARD_TASK ? env.GUARD_TASK(body.goal) : undefined,
		]);
		const intakeBlocked =
			safety.status === "block" || guard?.action === "block";
		const requiresApproval =
			body.requireApproval === true ||
			env.REQUIRE_APPROVAL === true ||
			safety.status === "approval" ||
			triage?.requiresApproval === true ||
			guard?.action === "review";
		const approval =
			safety.status === "block"
				? {
						state: "rejected" as const,
						reason: `blocked by intake policy: ${safety.reasons.join("; ")}`,
						at: Date.now(),
					}
				: guard?.action === "block"
					? {
							state: "rejected" as const,
							reason: `blocked by SIE guard: ${guard.reason}`,
							at: Date.now(),
						}
					: requiresApproval
						? {
								state: "pending" as const,
								reason:
									"operator approval required before automated work starts",
								at: Date.now(),
							}
						: { state: "not-required" as const, at: Date.now() };
		const task = await stub.createTask({
			id,
			agentId:
				typeof body.agentId === "string" && body.agentId
					? body.agentId
					: `agent-${id.slice(2)}`,
			goal: body.goal,
			footprint,
			edits,
			approval,
			triage,
			guard,
		});
		if (intakeBlocked) {
			await stub.updateTask(id, {
				status: "blocked",
				reason: approval.reason,
			});
			return Response.json(task, { status: 201 });
		}
		if (approval.state !== "pending") {
			const run = runAgentTask(env, id);
			if (ctx?.waitUntil) ctx.waitUntil(run);
			else void run;
		}
		return Response.json(task, { status: 201 });
	}

	if (
		request.method === "POST" &&
		/^\/tasks\/[^/]+\/approve$/.test(url.pathname)
	) {
		const id = decodeURIComponent(url.pathname.split("/")[2]);
		const stub = env.CLAIM_REGISTRY.get(
			env.CLAIM_REGISTRY.idFromName("global"),
		);
		const task = (await stub.getTask(id)) as TaskRecord | null;
		if (!task) return Response.json({ error: "not found" }, { status: 404 });
		if (task.approval?.state !== "pending") {
			return Response.json(
				{ error: "task is not awaiting approval", approval: task.approval },
				{ status: 409 },
			);
		}
		const body = (await request.json().catch(() => ({}))) as { actor?: string };
		const updated = await stub.updateTask(id, {
			status: "planning",
			approval: {
				state: "approved",
				actor: body.actor ?? "operator",
				at: Date.now(),
			},
		});
		const run = runAgentTask(env, id);
		if (ctx?.waitUntil) ctx.waitUntil(run);
		else void run;
		return Response.json(updated);
	}

	if (
		request.method === "POST" &&
		/^\/tasks\/[^/]+\/reject$/.test(url.pathname)
	) {
		const id = decodeURIComponent(url.pathname.split("/")[2]);
		const stub = env.CLAIM_REGISTRY.get(
			env.CLAIM_REGISTRY.idFromName("global"),
		);
		const task = (await stub.getTask(id)) as TaskRecord | null;
		if (!task) return Response.json({ error: "not found" }, { status: 404 });
		if (task.approval?.state !== "pending") {
			return Response.json(
				{ error: "task is not awaiting approval", approval: task.approval },
				{ status: 409 },
			);
		}
		const body = (await request.json().catch(() => ({}))) as {
			actor?: string;
			reason?: string;
		};
		const updated = await stub.updateTask(id, {
			status: "rejected",
			approval: {
				state: "rejected",
				actor: body.actor ?? "operator",
				reason: body.reason ?? "rejected by operator",
				at: Date.now(),
			},
			reason: body.reason ?? "rejected by operator",
		});
		return Response.json(updated);
	}

	if (url.pathname === "/tasks" && request.method === "GET") {
		const stub = env.CLAIM_REGISTRY.get(
			env.CLAIM_REGISTRY.idFromName("global"),
		);
		return Response.json(await stub.listTasks(50));
	}

	if (request.method === "GET" && url.pathname.startsWith("/tasks/")) {
		const stub = env.CLAIM_REGISTRY.get(
			env.CLAIM_REGISTRY.idFromName("global"),
		);
		const task = await stub.getTask(decodeURIComponent(url.pathname.slice(7)));
		return task
			? Response.json(task)
			: Response.json({ error: "not found" }, { status: 404 });
	}

	// Which providers are actually live — the UI shows these as badges so
	// the Vultr services in play are explicit, not implied.
	if (request.method === "GET" && url.pathname === "/config") {
		const base = env.RUNTIME_INFO ?? {
			mode: "cloudflare-workers",
			sandbox: "in-process",
			ai: env.AI
				? {
						provider: "workers-ai",
						model: "@cf/meta/llama-3.1-8b-instruct-fast",
					}
				: undefined,
		};
		return Response.json({
			...base,
			limits: {
				dispatchPerVisitorHourly: DISPATCH_LIMITS.perIpHourly,
				dispatchGlobalDaily: DISPATCH_LIMITS.globalDaily,
			},
		});
	}

	// Repo browser — the verified trees the merges produced, readable by
	// anyone. Local provider only; the remote Artifacts surface is for
	// pipelines, not browsing.
	if (request.method === "GET" && url.pathname === "/repos") {
		if (!env.LOCAL_ARTIFACTS) {
			return Response.json(
				{ error: "repo browser needs the local Artifacts provider" },
				{ status: 501 },
			);
		}
		const store = localArtifacts(env) as unknown as {
			listRepos(): Promise<string[]>;
		};
		return Response.json({ repos: await store.listRepos() });
	}

	if (request.method === "GET" && url.pathname.startsWith("/repos/")) {
		if (!env.LOCAL_ARTIFACTS) {
			return Response.json(
				{ error: "repo browser needs the local Artifacts provider" },
				{ status: 501 },
			);
		}
		const name = decodeURIComponent(url.pathname.slice(7));
		const store = localArtifacts(env) as unknown as {
			readTree(a: { repo: string }): Promise<Record<string, string>>;
		};
		const files = await store.readTree({ repo: name }).catch(() => null);
		return files
			? Response.json({ repo: name, files })
			: Response.json({ error: "not found" }, { status: 404 });
	}

	// Demo pack: three preset tasks that exercise the whole arc without an
	// inference key — a clean landing, a same-line conflict that reaches
	// the rapids, and a db rewrite the executed sandbox verification rejects.
	if (request.method === "POST" && url.pathname === "/demo/pack") {
		const stub = env.CLAIM_REGISTRY.get(
			env.CLAIM_REGISTRY.idFromName("global"),
		);
		const rate = await (
			stub as unknown as {
				checkDispatchRate(
					key: string,
					cost: number,
				): Promise<{ allowed: boolean; error?: string }>;
			}
		).checkDispatchRate(clientKey(request), 3);
		if (!rate.allowed) {
			return Response.json({ error: rate.error }, { status: 429 });
		}
		const RENDER = "exports.render = (name) => `<h1>${name}</h1>`;\n";
		const pack: { goal: string; edits: Record<string, string> }[] = [
			{
				goal: "bump the package version line to 3.1.11-a",
				edits: { "src/index.js": `${RENDER}exports.version = '3.1.11-a';\n` },
			},
			{
				goal: "bump the package version line to 3.1.11-b",
				edits: { "src/index.js": `${RENDER}exports.version = '3.1.11-b';\n` },
			},
			{
				goal: "rewrite the db connector",
				edits: {
					"src/db.js":
						'exports.connect = () => ({ query: "not-a-function" });\n' +
						"function rows(sql, params) { return []; }\n" +
						'exports.preview = () => rows("select 1");\n',
				},
			},
		];
		const ids: string[] = [];
		for (const [i, p] of pack.entries()) {
			const id = `t-demo-${crypto.randomUUID().slice(0, 6)}-${i}`;
			await stub.createTask({
				id,
				agentId: `agent-demo-${"abc"[i]}`,
				goal: p.goal,
				footprint: [],
				edits: p.edits,
			});
			ids.push(id);
		}

		// Prepare every fork before enqueueing any merge. If task B waits
		// for task A's claim, it still forks the same pre-merge trunk — the
		// confluence then produces the intended same-line conflict instead
		// of accidentally landing B on top of A's already-merged edit.
		const prepared = await Promise.all(
			ids.map(async (id) => {
				try {
					return await prepareAgentTask(env, id);
				} catch (err) {
					await stub
						.updateTask(id, {
							status: "failed",
							reason: (err as Error).message ?? String(err),
						})
						.catch(() => undefined);
					return null;
				}
			}),
		);
		for (const task of prepared) {
			if (!task) continue;
			try {
				await enqueueAgentTask(env, task);
			} catch (err) {
				await stub
					.updateTask(task.taskId, {
						status: "failed",
						reason: (err as Error).message ?? String(err),
					})
					.catch(() => undefined);
			}
		}
		return Response.json({ tasks: ids });
	}

	// Expose Claim Registry via HTTP for the spike/demo
	if (url.pathname.startsWith("/registry/")) {
		// Extract registry ID, default to "global" for the spike
		const id = env.CLAIM_REGISTRY.idFromName("global");
		const stub = env.CLAIM_REGISTRY.get(id);

		if (request.method === "POST" && url.pathname === "/registry/claim") {
			const body = (await request.json().catch(() => ({}))) as any;
			const res = await stub.requestClaim(
				body.agentId,
				body.files,
				body.ttlSeconds,
			);
			return Response.json(res);
		}

		if (request.method === "POST" && url.pathname === "/registry/release") {
			const body = (await request.json().catch(() => ({}))) as any;
			const res = await stub.releaseClaim(body.agentId);
			return Response.json(res);
		}

		if (request.method === "GET" && url.pathname === "/registry/status") {
			const res = await stub.getStatus();
			return Response.json(res);
		}

		// Live stream — the dashboard subscribes here instead of polling.
		if (request.method === "GET" && url.pathname === "/registry/events") {
			return stub.subscribe();
		}

		// Full event history, for the dashboard's `?replay` timeline.
		if (request.method === "GET" && url.pathname === "/registry/replay") {
			return Response.json(await stub.replay());
		}
	}

	if (request.method === "POST" && url.pathname === "/import") {
		if (env.ARTIFACTS) {
			const imported = await env.ARTIFACTS.import({
				source: TRUNK_SOURCE,
				target: { name: TRUNK_NAME },
			});
			return Response.json({
				name: imported.name,
				remote: imported.remote,
				token: imported.token,
				provider: "artifacts",
			});
		}

		const imported = await localArtifacts(env).importRepo({
			url: TRUNK_SOURCE.url,
			name: TRUNK_NAME,
		});
		return Response.json({ ...imported, provider: "local" });
	}

	if (request.method === "POST" && url.pathname === "/fork") {
		const body = (await request.json().catch(() => ({}))) as any;
		const taskName = body.name || "ejs-task-1";

		if (env.ARTIFACTS) {
			using repo = await env.ARTIFACTS.get(TRUNK_NAME);
			const forked = await repo.fork(taskName, {
				description: `Fork for ${taskName}`,
				defaultBranchOnly: true,
			});
			using forkRepo = await env.ARTIFACTS.get(taskName);
			const token = await forkRepo.createToken("write", 3600);
			return Response.json({
				name: forked.name,
				remote: forked.remote,
				token: token.plaintext,
				provider: "artifacts",
			});
		}

		const forked = await localArtifacts(env).forkRepo({
			from: TRUNK_NAME,
			to: taskName,
		});
		return Response.json({ ...forked, provider: "local" });
	}

	if (request.method === "POST" && url.pathname === "/commit") {
		const body = (await request.json().catch(() => ({}))) as any;
		const { repoName, remote, token, agentId, files, changedFiles, edits } =
			body;

		// The files the agent actually wrote: `edits` maps path -> content.
		// When omitted we keep the spike's original single-file behaviour.
		const changes: Record<string, string> =
			edits && typeof edits === "object" && Object.keys(edits).length > 0
				? edits
				: { "spike.txt": `Hello from spike at ${Date.now()}` };
		const message = `Agent commit from ${agentId ?? "agent-1"}`;

		let commit: string | undefined;
		if (env.ARTIFACTS) {
			const tokenSecret = token.split("?expires=")[0];
			const dir = "/workspace";
			const fs = new MemoryFS();
			await git.init({ fs, dir, defaultBranch: "main" });
			await git.addRemote({ fs, dir, remote: "origin", url: remote });
			await git.fetch({
				fs,
				http,
				dir,
				ref: "main",
				depth: 1,
				onAuth: () => ({ username: "x", password: tokenSecret }),
			});
			for (const [filepath, content] of Object.entries(changes)) {
				await fs.promises.writeFile(`${dir}/${filepath}`, content);
				await git.add({ fs, dir, filepath });
			}
			commit = await git.commit({
				fs,
				dir,
				message,
				author: { name: "Agent", email: "agent@tributary.dev" },
			});
			const push = await git.push({
				fs,
				http,
				dir,
				url: remote,
				ref: "main",
				onAuth: () => ({ username: "x", password: tokenSecret }),
			});
			if (!push.ok) {
				return Response.json(
					{ error: `push rejected: ${push.error ?? "unknown"}` },
					{ status: 502 },
				);
			}
		} else {
			const result = await localArtifacts(env).commitFiles({
				repo: repoName,
				files: changes,
				message,
			});
			commit = result.commit;
		}

		// Hand the finished tributary to the confluence (the serial merge
		// queue). We forward the agent's declared footprint and the files it
		// actually changed so the confluence can detect footprint violations
		// (i.e. an agent that touched a file it didn't declare) and route
		// those to the rapids as residual conflicts.
		const changedList =
			Array.isArray(changedFiles) && changedFiles.length > 0
				? changedFiles
				: Object.keys(changes);
		await env.MERGE_QUEUE.send({
			agentId: agentId ?? "agent-1",
			taskRepo: repoName,
			token: token,
			files: Array.isArray(files) ? files : [],
			changedFiles: changedList,
		});

		return Response.json({
			commit,
			queued: true,
			changedFiles: changedList,
			provider: env.ARTIFACTS ? "artifacts" : "local",
		});
	}

	// Demo hook: simulate a footprint-violating task end-to-end without
	// requiring a real second Artifacts repo. We skip the queue and hand
	// the violation straight to the resolver so the dashboard's
	// "resolver runs" counter ticks up on demand.
	if (request.method === "POST" && url.pathname === "/demo/conflict") {
		const id2 = env.CLAIM_REGISTRY.idFromName("global");
		const stub2 = env.CLAIM_REGISTRY.get(id2);
		await stub2.recordMergeResult({
			success: false,
			agentId: "agent-misbehave",
			repo: "demo-fault-repo",
			reason: "wrote src/auth.js outside its declared footprint",
		});
		await resolveConflict("agent-misbehave", "", ["src/auth.js"], {
			ai: env.AI,
		});
		return Response.json({ routed: "resolver", kind: "footprint-violation" });
	}

	return Response.json(
		{ message: "Welcome to Tributary Spike" },
		{ status: 404 },
	);
}

export default {
	async fetch(
		request: Request,
		env: Env,
		ctx?: ExecutionContext,
	): Promise<Response> {
		return withSecurityHeaders(await handleFetch(request, env, ctx));
	},

	/** The confluence: land finished tributaries on the trunk, one at a time. */
	async queue(batch: MessageBatch<any>, env: Env): Promise<void> {
		const id = env.CLAIM_REGISTRY.idFromName("global");
		const stub = env.CLAIM_REGISTRY.get(id);

		for (const message of batch.messages) {
			const task = message.body;
			console.log(
				`[Confluence] Processing task from ${task.agentId} (repo: ${task.taskRepo})`,
			);

			// Footprint-violation pre-filter.
			//
			// The ClaimRegistry already prevents two tasks from holding overlapping
			// claims at the SAME time, so most merges from the queue are clean.
			// The only residual conflicts come from one of three places:
			//   1. A claim was released/expired and another task picked up the file.
			//   2. The same file was touched before either agent claimed it (TOCTOU).
			//   3. The agent pushed a file outside its declared footprint.
			//
			// Case 3 is rejected before we spend a merge on it: work outside the
			// declared footprint routes straight to the resolver. Cases 1–2 are
			// left for the real three-way merge below to surface as actual git
			// conflicts.
			const declared = Array.isArray(task.files) ? task.files : [];
			const changed = Array.isArray(task.changedFiles)
				? task.changedFiles
				: task.changedFiles
					? [task.changedFiles]
					: ["spike.txt"];
			const violations = outOfFootprint(changed, declared);

			// The task's goal is the stated intent the whole-repo review sees.
			const record = task.taskId
				? ((await stub.getTask(task.taskId).catch(() => null)) as
						import("./agent").TaskRecord | null)
				: null;

			if (violations.length > 0) {
				console.log(
					`[Confluence] ❌ Footprint violation from ${task.agentId}: ` +
						`changed ${violations.join(", ")} outside declared ` +
						`footprint ${declared.join(", ") || "(none)"}. Routing to the rapids.`,
				);
				await stub.recordMergeResult({
					success: false,
					agentId: task.agentId,
					repo: task.taskRepo,
					reason: `changed ${violations.join(", ")} outside its declared footprint`,
				});
				if (task.taskId) {
					await stub.updateTask(task.taskId, {
						status: "rejected",
						reason: `changed ${violations.join(", ")} outside its declared footprint`,
					});
				}
				await resolveConflict(task.agentId, task.taskRepo, violations, {
					ai: env.AI,
				});
				continue;
			}

			// Real speculative merge: three-way merge onto trunk, run the test
			// gate, advance trunk only when green. Local mode merges in-process on
			// the shim's shared git store; the Artifacts path fetches over smart
			// HTTP. Both share the same merge + gate primitives from ./merge.
			let outcome;
			if (env.ARTIFACTS) {
				try {
					const [trunk, taskCreds] = await Promise.all([
						repoCreds(env, TRUNK_NAME),
						repoCreds(env, task.taskRepo),
					]);
					outcome = await mergeTaskIntoTrunk({
						trunk,
						task: {
							remote: taskCreds.remote,
							token: task.token ?? taskCreds.token,
						},
						resolutions: task.resolutions,
						gate: env.SANDBOX_GATE,
						review: env.CONFLUENCE_REVIEW,
						reviewInput: {
							intent: record?.goal ?? "",
							claimMap: declared.join(", "),
							label: task.agentId,
						},
						context: {
							agentId: task.agentId,
							footprint: task.files,
							resolved: Boolean(task.resolutions),
						},
					});
				} catch (err) {
					console.error(
						`[Confluence] Merge attempt errored for ${task.taskRepo}:`,
						err,
					);
					outcome = {
						status: "failed" as const,
						reason: (err as Error).message,
					};
				}
			} else {
				try {
					outcome = await localArtifacts(env).mergeTask({
						task: task.taskRepo,
						resolutions: task.resolutions,
						gate: env.SANDBOX_GATE,
						review: env.CONFLUENCE_REVIEW,
						reviewInput: {
							intent: record?.goal ?? "",
							claimMap: declared.join(", "),
							label: task.agentId,
						},
						context: {
							agentId: task.agentId,
							footprint: task.files,
							resolved: Boolean(task.resolutions),
						},
					});
				} catch (err) {
					console.error(
						`[Confluence] Local merge errored for ${task.taskRepo}:`,
						err,
					);
					outcome = {
						status: "failed" as const,
						reason: (err as Error).message,
					};
				}
			}

			if (outcome.status === "merged" || outcome.status === "already-merged") {
				console.log(
					`[Confluence] ✅ Landed ${task.taskRepo} on trunk ` +
						`(${outcome.status === "merged" ? outcome.commit : "no-op"})`,
				);
				await stub.recordMergeResult({
					success: true,
					agentId: task.agentId,
					repo: task.taskRepo,
					commit: outcome.status === "merged" ? outcome.commit : undefined,
				});
				if (task.taskId) {
					await stub.updateTask(task.taskId, {
						status: "landed",
						repo: task.taskRepo,
						commit: outcome.status === "merged" ? outcome.commit : undefined,
						gate: outcome.gate,
						confluenceReview: outcome.review,
					});
				}
			} else {
				const reason =
					outcome.status === "conflict"
						? `conflict in ${outcome.conflictedFiles.join(", ")}`
						: outcome.reason;
				console.log(
					`[Confluence] ❌ ${task.agentId} did not land: ${reason}. ` +
						`Routing to the rapids.`,
				);
				await stub.recordMergeResult({
					success: false,
					agentId: task.agentId,
					repo: task.taskRepo,
					reason,
				});
				if (task.taskId) {
					await stub.updateTask(task.taskId, {
						status: "resolving",
						reason,
						gate: "gate" in outcome ? outcome.gate : undefined,
						confluenceReview: "review" in outcome ? outcome.review : undefined,
					});
				}
				const resolution = await resolveConflict(
					task.agentId,
					task.taskRepo,
					// Conflicts carry real conflicted paths; gate failures pass the
					// task's changed files so the resolver has something to reason
					// about instead of an empty list.
					outcome.status === "conflict" ? outcome.conflictedFiles : changed,
					{
						ai: env.AI,
						sides: outcome.status === "conflict" ? outcome.sides : undefined,
					},
				);
				// A resolved task re-enters the queue once with the resolution
				// attached; the merge engine applies it as a merge driver and the
				// test gate re-verifies before trunk moves. resolverRetry caps it
				// at one attempt so a still-conflicting task can't loop.
				if (task.taskId) {
					const retrying =
						resolution.status === "resolved" &&
						resolution.contents &&
						!task.resolverRetry;
					await stub.updateTask(task.taskId, {
						resolution: {
							status: resolution.status,
							files: resolution.files,
							via: "via" in resolution ? resolution.via : undefined,
						},
						status: retrying ? "merging" : "rejected",
					});
				}
				if (
					resolution.status === "resolved" &&
					resolution.contents &&
					!task.resolverRetry
				) {
					console.log(
						`[Confluence] Resolver produced a resolution for ${task.taskRepo} — re-queuing merge.`,
					);
					await env.MERGE_QUEUE.send({
						...task,
						resolverRetry: true,
						resolutions: resolution.contents,
					});
				}
			}
		}
	},
};
