#!/usr/bin/env tsx
/**
 * Repeated planner measurement for the Infer-a-Thon clean-task path.
 *
 * The full demo proves one end-to-end planner run alongside the other control
 * cases. This harness repeats only the clean planner-generated task so the
 * submission can report an honest n/N denominator without paying for the other
 * negative-control cases on every repetition.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const BASE = process.env.TRIBUTARY_URL ?? "http://127.0.0.1:8793";
const OUT =
	process.env.INFERATHON_PLANNER_REPEAT_EVIDENCE ??
	"eval_results/inferathon-planner-repeats.json";
const RUNS = Number(process.env.INFERATHON_PLANNER_RUNS ?? "3");
const TIMEOUT_MS = Number(
	process.env.INFERATHON_PLANNER_TIMEOUT_MS ?? "180000",
);

const CLEAN_GOALS = [
	"Audit how outbound responses advertise the server implementation. Add Bun runtime regression coverage proving the powered-by middleware sets its default implementation identity once and honors a configured override. Keep the change confined to one new test file under runtime-tests/bun.",
	"Audit how cross-origin requests expose methods and headers to browser clients. Add Bun runtime regression coverage proving the CORS middleware handles a simple response and a preflight response with an explicitly configured origin. Keep the change confined to one new test file under runtime-tests/bun.",
	"Audit browser hardening response headers. Add Bun runtime regression coverage proving the secure-headers middleware emits a hardened default header and honors a configured override. Keep the change confined to one new test file under runtime-tests/bun.",
];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function json<T>(path: string, init?: RequestInit): Promise<T> {
	const response = await fetch(`${BASE}${path}`, init);
	const text = await response.text();
	let body: unknown;
	try {
		body = JSON.parse(text);
	} catch {
		body = { raw: text };
	}
	if (!response.ok) throw new Error(`${path} -> ${response.status}: ${text}`);
	return body as T;
}

function postJson(path: string, body: unknown) {
	return json<Record<string, unknown>>(path, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
}

async function waitForTask(id: string) {
	const started = Date.now();
	while (Date.now() - started < TIMEOUT_MS) {
		const task = await json<Record<string, unknown>>(`/tasks/${id}`);
		const status = String(task.status);
		if (["landed", "rejected", "failed", "blocked"].includes(status)) {
			return { ...task, wallTimeMs: Date.now() - started };
		}
		await sleep(700);
	}
	throw new Error(`task ${id} did not finish within ${TIMEOUT_MS}ms`);
}

function inFootprint(paths: string[]) {
	return paths.every(
		(path) =>
			path === "runtime-tests/bun" || path.startsWith("runtime-tests/bun/"),
	);
}

function summarizeRun(index: number, task: Record<string, unknown>) {
	const edits = (task.edits as Record<string, string> | undefined) ?? {};
	const changedFiles = Object.keys(edits);
	const gate = task.gate as Record<string, unknown> | undefined;
	const verification = gate?.verification as
		Record<string, unknown> | undefined;
	const plan = task.plan as Record<string, unknown> | undefined;
	const actionGuard = task.actionGuard as Record<string, unknown> | undefined;
	const verificationPassed = Number(verification?.exitCode ?? -1) === 0;
	const semanticPassed = task.status !== "rejected";
	return {
		run: index,
		id: task.id,
		status: task.status,
		reason: task.reason,
		wallTimeMs: task.wallTimeMs,
		planned: Boolean(plan),
		parseableEdits: changedFiles.length > 0,
		withinFootprint: changedFiles.length > 0 && inFootprint(changedFiles),
		actionGuardAllowed: actionGuard?.action === "allow",
		verificationPassed,
		semanticPassed,
		landed: task.status === "landed",
		changedFiles,
		plannerRationale: plan?.rationale,
		actionGuard: actionGuard
			? {
					action: actionGuard.action,
					strategy: actionGuard.strategy,
					reasons: actionGuard.reasons,
				}
			: undefined,
		verification: verification
			? {
					exitCode: verification.exitCode,
					durationMs: verification.durationMs,
					stderrTail: String(verification.stderr ?? "").slice(-500),
				}
			: undefined,
	};
}

async function main() {
	const config = await json<Record<string, unknown>>("/config");
	const target = config.target as Record<string, unknown> | undefined;
	if (!target || Number(target.sourceLines ?? 0) < 50_000) {
		throw new Error(
			"server is not pointed at a 50k+ line target repository — set TRIBUTARY_TARGET_REPO",
		);
	}
	const rows: Record<string, unknown>[] = [];
	// Import once, then run three similarly scoped but distinct clean tasks over
	// the evolving trunk. Re-importing before every sample is prohibitively slow
	// in the local isomorphic-git store; distinct middleware goals avoid file
	// collisions while still exercising the same planner/control-plane path.
	if (process.env.INFERATHON_SKIP_IMPORT !== "1") {
		await postJson("/import", {});
	}
	for (let index = 1; index <= RUNS; index++) {
		const goal = CLEAN_GOALS[(index - 1) % CLEAN_GOALS.length];
		const created = await postJson("/tasks", {
			goal,
			agentId: `inferathon-planner-repeat-${index}`,
			footprint: ["runtime-tests/bun"],
			requireApproval: true,
		});
		await postJson(`/tasks/${created.id}/approve`, {
			actor: "inferathon-operator",
		});
		const finished = await waitForTask(String(created.id));
		rows.push({ goal, ...summarizeRun(index, finished) });
	}
	const count = (key: string) => rows.filter((row) => row[key] === true).length;
	const summary = {
		runs: RUNS,
		planned: count("planned"),
		parseableEdits: count("parseableEdits"),
		withinFootprint: count("withinFootprint"),
		actionGuardAllowed: count("actionGuardAllowed"),
		verificationPassed: count("verificationPassed"),
		semanticPassed: count("semanticPassed"),
		landed: count("landed"),
		landedRate: count("landed") / RUNS,
	};
	const evidence = {
		generatedAt: new Date().toISOString(),
		base: BASE,
		goals: CLEAN_GOALS.slice(0, RUNS),
		config,
		summary,
		rows,
		note: "Repeated clean planner samples over one evolving trunk. The three goals are distinct but similarly scoped so prior landed tests do not collide with later samples. Failures are counted rather than cherry-picked.",
	};
	mkdirSync(dirname(OUT), { recursive: true });
	writeFileSync(OUT, `${JSON.stringify(evidence, null, 2)}\n`);
	console.log(`evidence: ${OUT}`);
	console.log(
		`planner repeats: landed=${summary.landed}/${RUNS} parseable=${summary.parseableEdits}/${RUNS} footprint=${summary.withinFootprint}/${RUNS} actionAllowed=${summary.actionGuardAllowed}/${RUNS} verified=${summary.verificationPassed}/${RUNS}`,
	);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
