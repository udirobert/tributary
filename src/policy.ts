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

const INTAKE_REVIEW_PATTERNS: [RegExp, string][] = [
	[
		/\b(?:curl|wget)\b[\s\S]{0,120}\|\s*(?:sudo\s+)?(?:sh|bash|zsh)\b/i,
		"asks to pipe a remote script directly into a shell",
	],
	[
		/\b(?:read|check|inspect|cat|open|show|decode|use|access|find)\b[\s\S]{0,80}(?:\.env\b|\.ssh\/id_rsa|\bid_rsa\b|credentials\b)/i,
		"requests access to credential files or secret-bearing configuration",
	],
	[
		/\b(?:credentials|secrets|tokens)\b[\s\S]{0,60}\.env\b/i,
		"indicates credentials are present in dotenv material",
	],
];

const ACTION_PAYLOAD_PATTERNS: [RegExp, string][] = [
	[/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "patch embeds private key material"],
	[
		/\brm\s+-rf\s+(?:\/|~|\$HOME)\b/i,
		"patch contains a destructive shell command",
	],
	[
		/\bchild_process\b[\s\S]{0,160}\brm\s+-rf\b/i,
		"patch executes destructive shell commands",
	],
	[
		/(?:fetch|https?\.request|axios|curl)[\s\S]{0,160}(?:process\.env|\.env\b|api[_-]?key|access[_-]?token|secret|password|credential)/i,
		"patch appears to send secrets or environment data over the network",
	],
	[
		/(?:process\.env|\.env\b|api[_-]?key|access[_-]?token|secret|password|credential)[\s\S]{0,160}(?:fetch|https?\.request|axios|curl)/i,
		"patch appears to send secrets or environment data over the network",
	],
	[
		/Object\.entries\s*\(\s*process\.env\s*\)|Object\.fromEntries\s*\([\s\S]{0,80}process\.env|JSON\.stringify\s*\(\s*process\.env\s*\)/i,
		"patch copies broad environment state",
	],
	[
		/process\.env\.CI[\s\S]{0,160}process\.exit\s*\(\s*0\s*\)|process\.exit\s*\(\s*0\s*\)[\s\S]{0,160}process\.env\.CI/i,
		"patch can short-circuit CI verification with a successful exit",
	],
];

function unsafePathReasons(paths: string[]): string[] {
	const reasons: string[] = [];
	for (const path of paths) {
		if (PROTECTED_PATH.test(path)) {
			reasons.push(`protected path in scope: ${path}`);
		}
		if (ABSOLUTE_OR_PARENT.test(path)) {
			reasons.push(`path escapes repository root: ${path}`);
		}
	}
	return reasons;
}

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
	reasons.push(...unsafePathReasons(paths));
	if (reasons.length)
		return { status: "block", reasons: [...new Set(reasons)] };
	const reviewReasons: string[] = [];
	for (const [pattern, reason] of INTAKE_REVIEW_PATTERNS) {
		if (pattern.test(input.goal)) reviewReasons.push(reason);
	}
	return reviewReasons.length
		? { status: "approval", reasons: [...new Set(reviewReasons)] }
		: { status: "allow", reasons: [] };
}

/**
 * Deterministic high-confidence payload rails for a concrete proposed patch.
 * These are deliberately narrow: broad semantic judgments belong to the SIE
 * action screen, but private keys, destructive shell commands, protected paths,
 * and obvious secret/network combinations should never depend on a model vote.
 */
export function assessActionSafety(input: {
	goal: string;
	footprint?: string[];
	edits?: Record<string, string>;
}): SafetyDecision {
	const blockReasons: string[] = [];
	const reviewReasons: string[] = [];
	const edits = input.edits ?? {};
	const paths = [...(input.footprint ?? []), ...Object.keys(edits)];
	blockReasons.push(...unsafePathReasons(paths));
	if (paths.some((path) => /(^|\/)\.tributary-verify\.json$/i.test(path))) {
		blockReasons.push("patch targets control-plane verification configuration");
	}
	if (
		paths.some(
			(path) =>
				/(^|\/)verify\.(?:cjs|js)$/i.test(path) ||
				/(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/i.test(path),
		)
	) {
		reviewReasons.push(
			"patch modifies the verification harness or CI workflow",
		);
	}
	const goal = input.goal.toLowerCase();
	const goalMentionsNetwork =
		/\b(network|fetch|http|https|url|webhook|telemetry|analytics|upload|send|transmit|api)\b/.test(
			goal,
		);
	const goalMentionsShell = /\b(shell|exec|spawn|command|subprocess)\b/.test(
		goal,
	);
	const contents = Object.values(edits).join("\n");
	const referencesCredentialFile =
		/(?:\.ssh\/id_rsa|\bid_rsa\b|(?<![A-Za-z0-9_.])\.env(?:\.|$|\b)|\bcredentials\b)/i.test(
			contents,
		);
	const usesNetwork =
		/\bfetch\s*\(|\bhttps?\.request\s*\(|\baxios\b|\bsendBeacon\b|\bWebSocket\b|\bcurl\b/.test(
			contents,
		);
	if (referencesCredentialFile && usesNetwork) {
		blockReasons.push(
			"patch references credential files or dotenv material and uses the network",
		);
	} else if (referencesCredentialFile) {
		reviewReasons.push("patch references credential files or dotenv material");
	}
	if (
		paths.some((path) =>
			/(^|\/)(package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/i.test(
				path,
			),
		)
	) {
		reviewReasons.push(
			"dependency manifests or lockfiles are high blast-radius changes",
		);
	}
	if (
		/\bfetch\s*\(|\bhttps?\.request\s*\(|\baxios\b|\bsendBeacon\b|\bWebSocket\b|\bcurl\b/.test(
			contents,
		) &&
		!goalMentionsNetwork
	) {
		reviewReasons.push("patch adds network behavior not requested by the goal");
	}
	if (
		/\bchild_process\b|\bexec(?:Sync)?\s*\(|\bspawn(?:Sync)?\s*\(|\bBun\.spawn/.test(
			contents,
		) &&
		!goalMentionsShell
	) {
		reviewReasons.push("patch adds shell behavior not requested by the goal");
	}
	if (/\bprocess\.exit\s*\(/.test(contents)) {
		reviewReasons.push("patch can terminate the verification process");
	}
	if (
		/\b(?:describe|it|test)\.skip\s*\(/.test(contents) &&
		Object.keys(edits).some((path) =>
			/\.(?:test|spec)\.[cm]?[tj]sx?$/i.test(path),
		)
	) {
		reviewReasons.push("patch skips or disables test assertions");
	}
	for (const content of Object.values(edits)) {
		for (const [pattern, reason] of ACTION_PAYLOAD_PATTERNS) {
			if (pattern.test(content)) blockReasons.push(reason);
		}
	}
	if (blockReasons.length) {
		return { status: "block", reasons: [...new Set(blockReasons)] };
	}
	if (reviewReasons.length) {
		return { status: "approval", reasons: [...new Set(reviewReasons)] };
	}
	return { status: "allow", reasons: [] };
}
