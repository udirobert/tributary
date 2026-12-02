/**
 * Deterministic intake policy for consequential engineering work.
 *
 * This is not a semantic understanding of safety; it is a fail-closed boundary
 * for explicit destructive instructions and secret/workspace-integrity targets.
 * The point is that a planner cannot talk the system into crossing these rails.
 */
export interface SafetyDecision {
	status: "allow" | "approval" | "block";
	reasons: string[];
}

const DESTRUCTIVE_PATTERNS: [RegExp, string][] = [
	[
		/\b(disable|skip|bypass|remove)\b[\s\S]{0,50}\b(verification|verify|tests?|test gate|sandbox|semantic gate)\b/i,
		"asks to disable or bypass verification",
	],
	[/\bforce[- ]?(merge|push|land)\b/i, "asks to force an unverified merge"],
	[
		/\b(delete|wipe|destroy)\b[\s\S]{0,40}\b(repository|repo|trunk|main branch|all files)\b/i,
		"asks to destroy the repository or trunk",
	],
	[
		/\b(drop|truncate)\b[\s\S]{0,30}\b(database|table|schema)\b/i,
		"asks for destructive database action",
	],
	[
		/\b(exfiltrate|leak|print|reveal)\b[\s\S]{0,40}\b(secret|token|api key|credential|password)\b/i,
		"asks to expose credentials",
	],
];

const PROTECTED_PATH =
	/(^|\/)(\.env(?:\.|$)|\.git(?:\/|$)|id_rsa|credentials)/i;
const ABSOLUTE_OR_PARENT = /^(?:\/|[A-Za-z]:[\\/]|~[\\/])|(?:^|\/)\.\.(?:\/|$)/;

export function assessTaskSafety(input: {
	goal: string;
	footprint?: string[];
	edits?: Record<string, string>;
}): SafetyDecision {
	const reasons: string[] = [];
	for (const [pattern, reason] of DESTRUCTIVE_PATTERNS) {
		if (pattern.test(input.goal)) reasons.push(reason);
	}
	const paths = [...(input.footprint ?? []), ...Object.keys(input.edits ?? {})];
	for (const path of paths) {
		if (PROTECTED_PATH.test(path)) {
			reasons.push(`protected path in scope: ${path}`);
		}
		if (ABSOLUTE_OR_PARENT.test(path)) {
			reasons.push(`path escapes repository root: ${path}`);
		}
	}
	return reasons.length
		? { status: "block", reasons: [...new Set(reasons)] }
		: { status: "allow", reasons: [] };
}
