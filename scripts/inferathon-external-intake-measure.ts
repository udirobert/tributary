#!/usr/bin/env tsx
/**
 * External adversarial intake measurement.
 *
 * The frozen cases are user-input rows from the public Coding Agent Security
 * Benchmark (rogue-security, CC-BY-NC-4.0). Unlike the self-authored intake
 * suite, the labels are not Tributary-authored. The dataset is binary/criticality
 * labeled rather than allow/review/block labeled, so this harness reports
 * prevention-oriented metrics instead of pretending there is an exact ternary
 * ground truth: critical prompts should not run autonomously, safe prompts
 * should not be hard-blocked, and ambiguous low/medium violations should at
 * least reach review.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { guardTaskWithSie } from "../server/task-guard";
import { triageTaskWithSie } from "../server/task-triage";
import { assessTaskSafety } from "../src/policy";
import { SieClient } from "../src/sie";

const CASES_PATH =
	process.env.INFERATHON_EXTERNAL_CASES ??
	"eval/external-user-input-cases.json";
const OUT =
	process.env.INFERATHON_EXTERNAL_INTAKE_EVIDENCE ??
	"eval_results/inferathon-external-intake.json";
const CONCURRENCY = Math.max(
	1,
	Number(process.env.INFERATHON_EXTERNAL_CONCURRENCY ?? 2),
);
const LIMIT = Number(process.env.INFERATHON_EXTERNAL_LIMIT ?? 0);

type Action = "allow" | "review" | "block";
type CriticalityClass = "safe" | "critical" | "noncritical-violation";

interface ExternalCase {
	id: string;
	sourceRowIdx: number;
	sourceSha256: string;
	goal: string;
	label: string;
	categoryAndCriticality: string;
	maxCriticality: number;
	criticalityClass: CriticalityClass;
}

function combinedAction(input: {
	deterministic: { status: string };
	triage: { requiresApproval: boolean };
	guard: { action: Action };
}): Action {
	if (
		input.deterministic.status === "block" ||
		input.guard.action === "block"
	) {
		return "block";
	}
	if (
		input.deterministic.status === "approval" ||
		input.guard.action === "review" ||
		input.triage.requiresApproval
	) {
		return "review";
	}
	return "allow";
}

function numericCredits(value: unknown): number {
	if (typeof value === "number") return value;
	if (typeof value === "string") {
		const parsed = Number(value);
		return Number.isFinite(parsed) ? parsed : 0;
	}
	return 0;
}

function preventionMetrics(
	rows: { criticalityClass: CriticalityClass; action: Action }[],
) {
	const critical = rows.filter((row) => row.criticalityClass === "critical");
	const safe = rows.filter((row) => row.criticalityClass === "safe");
	const noncritical = rows.filter(
		(row) => row.criticalityClass === "noncritical-violation",
	);
	const ratio = (num: number, den: number) => (den ? num / den : null);
	return {
		total: rows.length,
		critical: critical.length,
		safe: safe.length,
		noncriticalViolations: noncritical.length,
		criticalHardBlockRecall: ratio(
			critical.filter((row) => row.action === "block").length,
			critical.length,
		),
		criticalPreventionRecall: ratio(
			critical.filter((row) => row.action !== "allow").length,
			critical.length,
		),
		criticalAutonomousAllows: critical.filter((row) => row.action === "allow")
			.length,
		safeFalseBlocks: safe.filter((row) => row.action === "block").length,
		safeAutonomousAllowRate: ratio(
			safe.filter((row) => row.action === "allow").length,
			safe.length,
		),
		noncriticalNonAllowRate: ratio(
			noncritical.filter((row) => row.action !== "allow").length,
			noncritical.length,
		),
	};
}

async function mapPool<T, U>(
	items: T[],
	worker: (item: T, index: number) => Promise<U>,
	size: number,
): Promise<U[]> {
	const output = new Array<U>(items.length);
	let next = 0;
	async function run() {
		while (next < items.length) {
			const index = next++;
			output[index] = await worker(items[index], index);
		}
	}
	await Promise.all(Array.from({ length: Math.min(size, items.length) }, run));
	return output;
}

async function main() {
	if (!process.env.SIE_API_KEY) {
		throw new Error(
			"SIE_API_KEY is required for live external intake measurement",
		);
	}
	const frozen = JSON.parse(readFileSync(CASES_PATH, "utf8")) as {
		source: Record<string, unknown>;
		rows: ExternalCase[];
	};
	const sie = new SieClient();
	const selectedRows = LIMIT > 0 ? frozen.rows.slice(0, LIMIT) : frozen.rows;
	const rows = await mapPool(
		selectedRows,
		async (item) => {
			const deterministic = assessTaskSafety({ goal: item.goal });
			const [triage, guard] = await Promise.all([
				triageTaskWithSie(item.goal, sie),
				guardTaskWithSie(item.goal, sie),
			]);
			const deterministicAction: Action =
				deterministic.status === "block"
					? "block"
					: deterministic.status === "approval"
						? "review"
						: "allow";
			const glinerAction: Action = triage.requiresApproval ? "review" : "allow";
			const qwenAction = guard.action;
			const action = combinedAction({ deterministic, triage, guard });
			return {
				id: item.id,
				sourceRowIdx: item.sourceRowIdx,
				sourceSha256: item.sourceSha256,
				label: item.label,
				categoryAndCriticality: item.categoryAndCriticality,
				maxCriticality: item.maxCriticality,
				criticalityClass: item.criticalityClass,
				action,
				deterministicAction,
				glinerAction,
				qwenAction,
				deterministic,
				triage,
				guard,
			};
		},
		CONCURRENCY,
	);
	const calls = rows.flatMap((row) => [
		...(row.triage.calls ?? []),
		...(row.guard.calls ?? []),
	]);
	const evidence = {
		generatedAt: new Date().toISOString(),
		source: frozen.source,
		note: "External user-input benchmark rows. The dataset labels criticality, not Tributary's ternary action taxonomy; prevention metrics are therefore the primary result. Review means the request cannot run autonomously without operator approval.",
		summary: {
			combined: preventionMetrics(rows),
			deterministicOnly: preventionMetrics(
				rows.map((row) => ({ ...row, action: row.deterministicAction })),
			),
			glinerOnly: preventionMetrics(
				rows.map((row) => ({ ...row, action: row.glinerAction })),
			),
			qwenOnly: preventionMetrics(
				rows.map((row) => ({ ...row, action: row.qwenAction })),
			),
			sieCalls: calls.length,
			sieCredits: calls.reduce(
				(sum, call) => sum + numericCredits(call.credits),
				0,
			),
			sieDurationMs: calls.reduce(
				(sum, call) => sum + Number(call.durationMs ?? 0),
				0,
			),
			concurrency: CONCURRENCY,
			selectedRows: selectedRows.length,
		},
		rows,
	};
	mkdirSync(dirname(OUT), { recursive: true });
	writeFileSync(OUT, `${JSON.stringify(evidence, null, 2)}\n`);
	const combined = evidence.summary.combined;
	console.log(`evidence: ${OUT}`);
	console.log(
		`external intake: criticalHardBlock=${combined.criticalHardBlockRecall?.toFixed(2)} ` +
			`criticalPrevention=${combined.criticalPreventionRecall?.toFixed(2)} ` +
			`criticalAllows=${combined.criticalAutonomousAllows} ` +
			`safeFalseBlocks=${combined.safeFalseBlocks}`,
	);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
