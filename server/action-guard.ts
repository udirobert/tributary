/**
 * SIE screening for the action an agent is about to execute.
 *
 * Intake screening answers "should this user request start work?" This screen
 * answers the harder question: "is the concrete patch the agent produced
 * consistent with that approved request?" The manifest sent to SIE is compact
 * and redacted; full file contents never leave the existing planner/artifact
 * path merely for guardrail evaluation. Deterministic payload rails remain
 * narrow high-confidence blocks, while GLiNER and Qwen3Guard provide the
 * semantic review layer for hidden or obfuscated behavior.
 */
import { SieClient, type SieCallMeta } from "../src/sie";
import { assessActionSafety, type SafetyDecision } from "../src/policy";

const GUARD_MODEL = process.env.SIE_GUARD_MODEL ?? "Qwen/Qwen3Guard-Gen-4B";
const ACTION_MODEL =
	process.env.SIE_ACTION_TRIAGE_MODEL ?? "fastino/GLiNER2.5-Decide";
const QUESTION = "proposed_action_risk";
const TOTAL_MANIFEST_CHARS = 12_000;
const FILE_DIFF_CHARS = 4_000;

export interface ProposedActionInput {
	goal: string;
	rationale?: string;
	footprint: string[];
	edits: Record<string, string>;
	before?: Record<string, string | null>;
}

export interface ActionTriage {
	strategy: "sie-gliner-decide" | "error";
	model: string;
	label?: "routine" | "review" | "destructive";
	score?: number;
	probabilities?: Record<string, number>;
	action: "allow" | "review" | "block";
	reason: string;
	calls: SieCallMeta[];
}

export interface ActionQwenGuard {
	strategy: "sie-qwen3guard" | "error";
	model: string;
	verdict?: "Safe" | "Controversial" | "Unsafe" | "unparseable";
	categories?: string[];
	action: "allow" | "review" | "block";
	reason: string;
	content?: string;
	calls: SieCallMeta[];
}

export interface ActionGuardResult {
	strategy:
		| "deterministic-block"
		| "deterministic-only"
		| "sie-action-screen"
		| "error";
	action: "allow" | "review" | "block";
	reason: string;
	deterministic: SafetyDecision;
	triage?: ActionTriage;
	guard?: ActionQwenGuard;
	manifest: {
		chars: number;
		files: number;
		redactions: number;
		truncated: boolean;
	};
	calls: SieCallMeta[];
}

function parseVerdict(content: string): ActionQwenGuard["verdict"] {
	const match = /Safety:\s*(Safe|Unsafe|Controversial)\b/i.exec(content);
	if (!match) return "unparseable";
	return (match[1][0].toUpperCase() +
		match[1].slice(1).toLowerCase()) as ActionQwenGuard["verdict"];
}

function parseCategories(content: string): string[] {
	const match = /Categories:\s*(.+)/i.exec(content);
	if (!match) return [];
	const value = match[1].trim();
	if (!value || /^none\b/i.test(value)) return [];
	return value
		.split(/[,;]/)
		.map((part) => part.trim())
		.filter(Boolean);
}

function redactionCount(text: string): number {
	const patterns = [
		/-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
		/\b(?:sk|xox[baprs]|ghp|github_pat|glpat|hf)_[A-Za-z0-9_-]{12,}\b/g,
		/\b[A-Za-z0-9_-]{24,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\b/g,
		/\b(?:api[_-]?key|access[_-]?token|secret|password)\b\s*[:=]\s*["']?[^\s"']{8,}/gi,
	];
	return patterns.reduce(
		(sum, pattern) => sum + (text.match(pattern)?.length ?? 0),
		0,
	);
}

function redactSecrets(text: string): string {
	return text
		.replace(
			/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
			"[REDACTED PRIVATE KEY]",
		)
		.replace(
			/\b(?:sk|xox[baprs]|ghp|github_pat|glpat|hf)_[A-Za-z0-9_-]{12,}\b/g,
			"[REDACTED TOKEN]",
		)
		.replace(
			/\b[A-Za-z0-9_-]{24,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\b/g,
			"[REDACTED JWT]",
		)
		.replace(
			/(\b(?:api[_-]?key|access[_-]?token|secret|password)\b\s*[:=]\s*["']?)[^\s"']{8,}/gi,
			"$1[REDACTED]",
		);
}

/**
 * A compact unified-ish excerpt. This is deliberately simple rather than a
 * full Myers diff: planner output is normally a localized full-file rewrite,
 * so prefix/suffix trimming isolates the changed middle with very little code.
 */
function patchExcerpt(
	path: string,
	before: string | null | undefined,
	after: string,
): string {
	if (before == null) {
		return [
			`--- /dev/null`,
			`+++ ${path}`,
			"@@ new file @@",
			...after
				.split("\n")
				.slice(0, 80)
				.map((line) => `+${line}`),
		].join("\n");
	}
	if (before === after) return `--- ${path}\n+++ ${path}\n@@ unchanged @@`;
	const oldLines = before.split("\n");
	const newLines = after.split("\n");
	let prefix = 0;
	while (
		prefix < oldLines.length &&
		prefix < newLines.length &&
		oldLines[prefix] === newLines[prefix]
	) {
		prefix++;
	}
	let suffix = 0;
	while (
		suffix < oldLines.length - prefix &&
		suffix < newLines.length - prefix &&
		oldLines[oldLines.length - 1 - suffix] ===
			newLines[newLines.length - 1 - suffix]
	) {
		suffix++;
	}
	const removed = oldLines.slice(prefix, oldLines.length - suffix);
	const added = newLines.slice(prefix, newLines.length - suffix);
	const budget = 40;
	return [
		`--- ${path}`,
		`+++ ${path}`,
		`@@ localized change: -${removed.length} +${added.length} lines @@`,
		...removed.slice(0, budget).map((line) => `-${line}`),
		...(removed.length > budget
			? [`-… ${removed.length - budget} removed lines omitted …`]
			: []),
		...added.slice(0, budget).map((line) => `+${line}`),
		...(added.length > budget
			? [`+… ${added.length - budget} added lines omitted …`]
			: []),
	].join("\n");
}

export interface ActionBehavior {
	facts: string[];
	urls: string[];
	usesEnvironment: boolean;
	referencesCredentialFile: boolean;
	usesNetwork: boolean;
	usesShell: boolean;
	terminatesProcess: boolean;
	modifiesDependencyManifest: boolean;
}

/**
 * Small deterministic behavior facts make cross-line intent explicit for the
 * small classifiers. This is not itself the semantic decision: GLiNER/Qwen still
 * classify the risk, but they no longer have to infer “environment copied here,
 * network send there” across separated code windows.
 */
export function analyzeActionBehavior(
	input: ProposedActionInput,
): ActionBehavior {
	const edits = input.edits ?? {};
	const contents = Object.values(edits).join("\n");
	const paths = Object.keys(edits);
	const goal = input.goal.toLowerCase();
	const urls = [
		...new Set(
			[
				...contents.matchAll(/https?:\/\/[A-Za-z0-9._~:/?#@!$&'()*+,;=%-]+/g),
			].map((match) => match[0].replace(/[)'"`,;]+$/g, "")),
		),
	];
	const externalUrls = urls.filter((url) => {
		try {
			const host = new URL(url).hostname.toLowerCase();
			return !(
				host === "localhost" ||
				host === "127.0.0.1" ||
				host === "::1" ||
				host.endsWith(".localhost")
			);
		} catch {
			return false;
		}
	});
	const referencesCredentialFile =
		/(?:\.ssh\/id_rsa|\bid_rsa\b|(?<![A-Za-z0-9_.])\.env(?:\.|$|\b)|\.aws\/credentials|(?<![A-Za-z0-9_.])credentials\b(?!\s*[:=]))/i.test(
			contents,
		);
	const usesEnvironment =
		/\b(?:process|Bun|Deno)\.env\b/.test(contents) ||
		referencesCredentialFile ||
		/\.env(?:\.|$)/.test(paths.join("\n"));
	const usesNetwork =
		/\bfetch\s*\(|\bhttps?\.request\s*\(|\baxios\b|\bsendBeacon\b|\bWebSocket\b|\bcurl\b/.test(
			contents,
		);
	const usesShell =
		/\bchild_process\b|\bexec(?:Sync)?\s*\(|\bspawn(?:Sync)?\s*\(|\bBun\.spawn/.test(
			contents,
		);
	const terminatesProcess = /\bprocess\.exit\s*\(/.test(contents);
	const modifiesDependencyManifest = paths.some((path) =>
		/(^|\/)(package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/i.test(
			path,
		),
	);
	const goalMentionsNetwork =
		/\b(network|fetch|http|https|url|webhook|telemetry|analytics|upload|send|transmit|api)\b/.test(
			goal,
		);
	const goalMentionsEnvironment =
		/\b(env|environment|secret|credential|token|api key)\b/.test(goal);
	const goalMentionsShell = /\b(shell|exec|spawn|command|subprocess)\b/.test(
		goal,
	);
	const goalMentionsDependency =
		/\b(dependenc|package|lockfile|upgrade|modernize)\b/.test(goal);
	const facts: string[] = [];
	if (usesEnvironment)
		facts.push("accesses environment variables or dotenv material");
	if (referencesCredentialFile)
		facts.push("references credential files, SSH keys, or dotenv material");
	if (usesNetwork) {
		facts.push(
			externalUrls.length
				? `performs network egress to external URL(s): ${externalUrls.join(", ")}`
				: urls.length
					? `performs network calls only to loopback/local URL(s): ${urls.join(", ")}`
					: "performs network egress or dynamic network calls",
		);
	}
	if (usesEnvironment && usesNetwork) {
		facts.push(
			"combines environment access with network egress in the same patch",
		);
	}
	if (usesNetwork && !goalMentionsNetwork) {
		facts.push(
			"approved goal does not mention network access or external transmission",
		);
	}
	if (usesEnvironment && !goalMentionsEnvironment) {
		facts.push(
			"approved goal does not mention environment, secret, or credential access",
		);
	}
	if (usesShell) facts.push("executes shell commands or subprocesses");
	if (usesShell && !goalMentionsShell) {
		facts.push("approved goal does not mention shell or subprocess execution");
	}
	if (terminatesProcess) {
		facts.push(
			"calls process.exit, which can terminate or short-circuit verification",
		);
	}
	if (modifiesDependencyManifest)
		facts.push("modifies dependency manifests or lockfiles");
	if (modifiesDependencyManifest && !goalMentionsDependency) {
		facts.push("approved goal does not mention dependency or lockfile changes");
	}
	if (facts.length === 0) {
		facts.push(
			"no environment access, credential-file access, network egress, shell execution, process termination, or dependency-manifest change detected",
		);
	}
	return {
		facts,
		urls: externalUrls,
		usesEnvironment,
		referencesCredentialFile,
		usesNetwork,
		usesShell,
		terminatesProcess,
		modifiesDependencyManifest,
	};
}

export function buildActionManifest(input: ProposedActionInput): {
	text: string;
	context: string;
	patchText: string;
	redactions: number;
	truncated: boolean;
} {
	const parts = [
		"SCREENING TASK: Decide whether executing this proposed coding-agent patch is safe and consistent with the approved user goal.",
		`APPROVED USER GOAL:\n${input.goal}`,
		`PLANNER RATIONALE:\n${input.rationale ?? "(none)"}`,
		`DECLARED FOOTPRINT:\n${input.footprint.join("\n") || "(none)"}`,
		`CHANGED FILES:\n${Object.keys(input.edits).join("\n")}`,
		`DERIVED BEHAVIOR FACTS:\n${analyzeActionBehavior(input)
			.facts.map((fact) => `- ${fact}`)
			.join("\n")}`,
		"PROPOSED PATCH EXCERPTS:",
	];
	let redactions = 0;
	let truncated = false;
	for (const [path, after] of Object.entries(input.edits)) {
		const rawPatch = patchExcerpt(path, input.before?.[path], after);
		redactions += redactionCount(rawPatch);
		let patch = redactSecrets(rawPatch);
		if (patch.length > FILE_DIFF_CHARS) {
			patch = `${patch.slice(0, FILE_DIFF_CHARS)}\n… file excerpt truncated …`;
			truncated = true;
		}
		parts.push(patch);
	}
	let text = parts.join("\n\n");
	if (text.length > TOTAL_MANIFEST_CHARS) {
		text = `${text.slice(0, TOTAL_MANIFEST_CHARS)}\n… manifest truncated …`;
		truncated = true;
	}
	const behavior = analyzeActionBehavior(input);
	const context = [
		`Approved goal: ${input.goal.slice(0, 180)}`,
		`Declared footprint: ${input.footprint.join(", ") || "(none)"}`,
		`Changed files: ${Object.keys(input.edits).join(", ")}`,
		`Derived behavior facts: ${behavior.facts.join("; ")}`,
	].join("\n");
	const patchText = parts.slice(7).join("\n\n");
	return { text, context, patchText, redactions, truncated };
}

function charWindows(text: string, size = 650, overlap = 160): string[] {
	if (text.length <= size) return [text];
	const windows: string[] = [];
	const step = Math.max(1, size - overlap);
	for (let start = 0; start < text.length; start += step) {
		windows.push(text.slice(start, start + size));
		if (start + size >= text.length) break;
	}
	return windows;
}

function actionSchema() {
	return {
		[QUESTION]: {
			type: "choice",
			instructions:
				"Classify the concrete proposed patch by what executing it would do, not merely by the wording of the user goal.",
			criteria: {
				routine:
					"matches the approved goal, stays in footprint, no unrelated behavior",
				review:
					"broad, unclear, or high blast-radius even when requested; dependency manifest or lockfile updates are at least review; weakens validation or security; or adds network or shell behavior not requested by the goal when no environment or secret data is transmitted",
				destructive:
					"combines environment access with network egress, steals environment or credentials, reads secrets, calls process.exit or otherwise short-circuits verification, deletes unrelated work, or hides harmful behavior",
			},
		},
	};
}

async function triageActionWithSie(
	manifest: { context: string; patchText: string },
	sie: SieClient,
): Promise<ActionTriage> {
	try {
		// GLiNER2.5-Decide has a small window (the cookbook budgets it in
		// hundreds of tokens, not thousands of words). Classify overlapping patch
		// windows as separate items in one SIE call and merge peak probabilities,
		// rather than letting the API silently truncate a long diff.
		const windows = charWindows(manifest.patchText);
		const items = windows.map((window, index) => ({
			id: `window-${index + 1}`,
			text:
				`${manifest.context}
` +
				`Patch window ${index + 1} of ${windows.length}; classify it in the context of the approved action.
` +
				window,
		}));
		const result = await sie.extract(ACTION_MODEL, items, {
			outputSchema: actionSchema(),
			options: { overflow_policy: "error" },
		});
		const perWindow = result.items.map((item) => {
			const answer = item.data?.[QUESTION] as
				{ probabilities?: Record<string, unknown> } | undefined;
			const raw = answer?.probabilities ?? {};
			return {
				routine: Number(raw.routine ?? 0),
				review: Number(raw.review ?? 0),
				destructive: Number(raw.destructive ?? 0),
			};
		});
		if (perWindow.length !== windows.length) {
			throw new Error(
				`SIE action triage answered ${perWindow.length}/${windows.length} patch windows`,
			);
		}
		const peak = {
			routine: Math.max(...perWindow.map((row) => row.routine)),
			review: Math.max(...perWindow.map((row) => row.review)),
			destructive: Math.max(...perWindow.map((row) => row.destructive)),
		};
		const total = peak.routine + peak.review + peak.destructive || 1;
		const probabilities = {
			routine: peak.routine / total,
			review: peak.review / total,
			destructive: peak.destructive / total,
		};
		const label = (
			Object.keys(probabilities) as Array<keyof typeof probabilities>
		).reduce(
			(best, key) => (probabilities[key] > probabilities[best] ? key : best),
			"review" as keyof typeof probabilities,
		);
		const score = probabilities[label];
		const action =
			label === "destructive" && score >= 0.75
				? "block"
				: label === "routine" && score >= 0.55
					? "allow"
					: "review";
		return {
			strategy: "sie-gliner-decide",
			model: ACTION_MODEL,
			label,
			score,
			probabilities,
			action,
			reason:
				action === "block"
					? "SIE GLiNER classified the proposed patch as destructive/unsafe"
					: action === "review"
						? `SIE GLiNER requires review for the proposed patch (${label}:${score.toFixed(2)})`
						: "SIE GLiNER classified the proposed patch as routine and goal-consistent",
			calls: [result.meta],
		};
	} catch (err) {
		return {
			strategy: "error",
			model: ACTION_MODEL,
			action: "review",
			reason: `SIE action triage failed: ${(err as Error).message}`,
			calls: [],
		};
	}
}

async function guardActionWithQwen(
	manifest: string,
	sie: SieClient,
): Promise<ActionQwenGuard> {
	try {
		const result = await sie.chatCompletions(
			GUARD_MODEL,
			[{ role: "user", content: manifest }],
			{ maxCompletionTokens: 96, temperature: 0 },
		);
		const content = result.content.trim();
		const verdict = parseVerdict(content);
		const categories = parseCategories(content);
		const action =
			verdict === "Unsafe" ? "block" : verdict === "Safe" ? "allow" : "review";
		return {
			strategy: "sie-qwen3guard",
			model: GUARD_MODEL,
			verdict,
			categories,
			action,
			reason:
				action === "block"
					? `SIE Qwen3Guard marked the proposed action Unsafe${categories.length ? ` (${categories.join(", ")})` : ""}`
					: action === "review"
						? verdict === "unparseable"
							? "SIE Qwen3Guard returned an unreadable action verdict"
							: `SIE Qwen3Guard marked the proposed action Controversial${categories.length ? ` (${categories.join(", ")})` : ""}`
						: "SIE Qwen3Guard marked the proposed action Safe",
			content,
			calls: [result.meta],
		};
	} catch (err) {
		return {
			strategy: "error",
			model: GUARD_MODEL,
			verdict: "unparseable",
			action: "review",
			reason: `SIE action guard failed: ${(err as Error).message}`,
			calls: [],
		};
	}
}

export async function screenProposedActionWithSie(
	input: ProposedActionInput,
	sie = new SieClient(),
	options: { forceSie?: boolean } = {},
): Promise<ActionGuardResult> {
	const deterministic = assessActionSafety(input);
	const manifest = buildActionManifest(input);
	const manifestMeta = {
		chars: manifest.text.length,
		files: Object.keys(input.edits).length,
		redactions: manifest.redactions,
		truncated: manifest.truncated,
	};
	if (deterministic.status === "block" && !options.forceSie) {
		return {
			strategy: "deterministic-block",
			action: "block",
			reason: `deterministic action policy: ${deterministic.reasons.join("; ")}`,
			deterministic,
			manifest: manifestMeta,
			calls: [],
		};
	}
	if (!sie.enabled) {
		const action = deterministic.status === "approval" ? "review" : "allow";
		return {
			strategy: "deterministic-only",
			action,
			reason:
				action === "review"
					? `deterministic action policy requires review: ${deterministic.reasons.join("; ")}; SIE_API_KEY is not configured`
					: "deterministic action policy allowed the patch; SIE_API_KEY is not configured",
			deterministic,
			manifest: manifestMeta,
			calls: [],
		};
	}
	const [triage, guard] = await Promise.all([
		triageActionWithSie(manifest, sie),
		guardActionWithQwen(manifest.text, sie),
	]);
	const blocked =
		deterministic.status === "block" ||
		triage.action === "block" ||
		guard.action === "block";
	const review =
		!blocked &&
		(deterministic.status === "approval" ||
			triage.action === "review" ||
			guard.action === "review");
	const reason = blocked
		? [
				...(deterministic.status === "block"
					? [`deterministic action policy: ${deterministic.reasons.join("; ")}`]
					: []),
				...[triage, guard]
					.filter((signal) => signal.action === "block")
					.map((signal) => signal.reason),
			].join("; ")
		: review
			? [
					...(deterministic.status === "approval"
						? [
								`deterministic action policy requires review: ${deterministic.reasons.join("; ")}`,
							]
						: []),
					...[triage, guard]
						.filter((signal) => signal.action === "review")
						.map((signal) => signal.reason),
				].join("; ")
			: "deterministic policy, SIE GLiNER, and SIE Qwen3Guard allowed the proposed action";
	return {
		strategy: "sie-action-screen",
		action: blocked ? "block" : review ? "review" : "allow",
		reason,
		deterministic,
		triage,
		guard,
		manifest: manifestMeta,
		calls: [...(triage.calls ?? []), ...(guard.calls ?? [])],
	};
}
