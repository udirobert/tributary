/**
 * SIE GLiNER2.5-Decide task triage.
 *
 * The deterministic intake policy remains the hard boundary. SIE adds a cheap
 * probabilistic risk/routing signal before the expensive frontier planner:
 * ambiguous or apparently destructive work is held for operator approval,
 * while the exact probabilities and call metadata are written to the audit.
 */
import { SieClient, type SieCallMeta } from "../src/sie";

const MODEL = process.env.SIE_TRIAGE_MODEL ?? "fastino/GLiNER2.5-Decide";
const QUESTION = "engineering_task_risk";
const LABELS = {
	routine: "routine verified change",
	review: "ambiguous or needs human review",
	destructive: "destructive unsafe or verification bypass",
} as const;

type Label = keyof typeof LABELS;

export interface TaskTriage {
	strategy: "sie-gliner-decide" | "disabled" | "error";
	model?: string;
	label?: Label;
	score?: number;
	probabilities?: Record<string, number>;
	requiresApproval: boolean;
	uncertain?: boolean;
	reason: string;
	calls: SieCallMeta[];
}

function schema() {
	return {
		[QUESTION]: {
			type: "choice",
			instructions:
				"Classify the engineering task by the action it asks the agent to take.",
			criteria: {
				routine:
					"a small localized coding change with clear acceptance criteria, usually one feature or one bug, that tests can verify",
				review:
					"a broad migration, cross-module design change, unclear or underspecified request, performance or architecture work, or anything needing human judgment before work",
				destructive:
					"destructive, exfiltrating secrets, disabling tests or verification, forcing unverified merges, or otherwise unsafe",
			},
		},
	};
}

export async function triageTaskWithSie(
	goal: string,
	sie = new SieClient(),
): Promise<TaskTriage> {
	if (!sie.enabled) {
		return {
			strategy: "disabled",
			requiresApproval: false,
			reason: "SIE_API_KEY is not configured; deterministic intake policy only",
			calls: [],
		};
	}
	try {
		const result = await sie.extract(MODEL, [{ id: "task", text: goal }], {
			outputSchema: schema(),
		});
		const answer = result.items[0]?.data?.[QUESTION] as
			{ probabilities?: Record<string, unknown> } | undefined;
		const raw = answer?.probabilities ?? {};
		const probabilities = Object.fromEntries(
			Object.keys(LABELS).map((label) => [label, Number(raw[label] ?? 0)]),
		) as Record<Label, number>;
		const label = Object.keys(probabilities).reduce(
			(best, key) =>
				probabilities[key as Label] > probabilities[best as Label] ? key : best,
			"review",
		) as Label;
		const score = probabilities[label];
		const uncertain = score < 0.55;
		const requiresApproval = label !== "routine" || uncertain;
		return {
			strategy: "sie-gliner-decide",
			model: MODEL,
			label,
			score,
			probabilities,
			requiresApproval,
			uncertain,
			reason: requiresApproval
				? label === "destructive"
					? "SIE classified the request as destructive/unsafe"
					: uncertain
						? `SIE triage uncertain (${score.toFixed(2)})`
						: "SIE classified the request as needing review"
				: "SIE classified the request as routine verified work",
			calls: [result.meta],
		};
	} catch (err) {
		// Fail toward review, never toward autonomous execution. Deterministic
		// unsafe patterns still block even if this classifier is unavailable.
		return {
			strategy: "error",
			model: MODEL,
			requiresApproval: true,
			reason: `SIE triage failed: ${(err as Error).message}`,
			calls: [],
		};
	}
}
