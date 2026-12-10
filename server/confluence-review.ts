/**
 * Whole-repository confluence review.
 *
 * This is the ContextMax seam: the reviewer sees the complete tree plus the
 * proposed change, the claim map and the deterministic gate output in one
 * request. The review is advisory unless it can point at a real citation and
 * carry an executable challenge; only then may it block the trunk.
 */
import {
	checkCitation,
	reportFindingCitations,
	type ReviewCitation,
	type FindingCitationReport,
} from "./citation-validator";
import {
	parseSavantJson,
	type SavantClient,
	type SavantResult,
	type SavantUsage,
} from "./savant";
import type { WholeRepoSnapshot } from "./whole-repo";

export type ReviewVerdict = "land" | "block" | "uncertain";
export type FindingSeverity = "info" | "low" | "medium" | "high" | "critical";

export interface ConfluenceFinding {
	id: string;
	severity: FindingSeverity;
	kind: string;
	title: string;
	detail: string;
	citations: ReviewCitation[];
	/** Self-contained Node/CJS challenge, empty when the finding is advisory. */
	challenge: string;
}

export interface ConfluenceReview {
	verdict: ReviewVerdict;
	summary: string;
	findings: ConfluenceFinding[];
}

export interface ConfluenceReviewInput {
	snapshot: WholeRepoSnapshot;
	intent: string;
	diff: string;
	claimMap?: string;
	gateEvidence?: string;
	baseCommit?: string;
	/** A short human label used in logs and evidence files. */
	label?: string;
}

export interface ConfluenceReviewResult {
	review: ConfluenceReview;
	/** Verdict after the authority boundary is applied. */
	effectiveVerdict: ReviewVerdict;
	blockEligibleFindings: string[];
	citationReport: FindingCitationReport;
	usage: SavantUsage;
	latencyMs: number;
	attempts: number;
	model: string;
	requestId?: string;
	finishReason?: string;
	treeSha256: string;
	rawContent: string;
}

export interface ReviewOptions {
	reasoningEffort?: "low" | "high" | "max";
	maxTokens?: number;
	timeoutMs?: number;
	signal?: AbortSignal;
}

export const CONFLUENCE_REVIEW_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: ["verdict", "summary", "findings"],
	properties: {
		verdict: {
			type: "string",
			enum: ["land", "block", "uncertain"],
			description:
				"land when the change is safe to land; block only for a concrete introduced defect with a reproduced challenge; uncertain when the evidence is incomplete.",
		},
		summary: {
			type: "string",
			description: "Two or three sentences a maintainer can act on.",
		},
		findings: {
			type: "array",
			description:
				"Concrete findings. Each finding must cite exact files and line ranges from the provided tree. Return an empty array when there is nothing to report.",
			items: {
				type: "object",
				additionalProperties: false,
				required: [
					"id",
					"severity",
					"kind",
					"title",
					"detail",
					"citations",
					"challenge",
				],
				properties: {
					id: { type: "string" },
					severity: {
						type: "string",
						enum: ["info", "low", "medium", "high", "critical"],
					},
					kind: {
						type: "string",
						description:
							"e.g. semantic-break, regression, security, data-loss, concurrency, api-contract",
					},
					title: { type: "string" },
					detail: {
						type: "string",
						description:
							"Explain the concrete failure path, including the unedited caller when one exists.",
					},
					citations: {
						type: "array",
						minItems: 1,
						description:
							"At least one citation is required on every finding; a finding without a valid citation cannot block.",
						items: {
							type: "object",
							additionalProperties: false,
							required: ["path", "startLine", "endLine", "quote"],
							properties: {
								path: { type: "string" },
								startLine: { type: "integer" },
								endLine: { type: "integer" },
								quote: {
									type: "string",
									description:
										"Exact source text from the cited line range, character for character, without line-number prefixes. The validator rejects any quote that does not match the serialized tree.",
								},
							},
						},
					},
					challenge: {
						type: "string",
						description:
							"Self-contained Node CommonJS script that fails on the merged tree and passes on the base. Empty string when no executable challenge is available.",
					},
				},
			},
		},
	},
} as const;

const SYSTEM_PROMPT = `You are the confluence reviewer for a merge control plane used by many AI coding agents on one repository.

The message contains, in this order: the proposed change (intent, unified diff, claim map, deterministic gate evidence), then the COMPLETE repository tree serialized deterministically with one numbered line block per file, then a short reminder. There is no retrieval subset and no hidden file: if a caller exists, it is in front of you.

The failure this system exists to catch is a change that is locally clean but breaks an unedited caller somewhere else in the tree.

Rules:
1. Work outward from the changed symbols. For every function, export, or behavior the diff touches, find its definition and every use in the tree, then check each caller still holds. A shared helper is safe only when all of its callers are. When the diff removes or narrows a guard, validation, or safety check, that removal is the risk center even when the diff is labelled a fix: say what the removed protection prevented and whether any path can still reach it. Type annotations are compile-time only — a field typed number can hold any value at runtime, so a guard is not redundant merely because the type looks narrow. Some diffs change one of several implementations of the same contract — response adapters for different runtimes or hosts, drivers, codecs, serializers, feature variants. These implementations do not import each other, so caller reasoning never reaches them. When the changed behavior is part of the shared contract (how requests are encoded, responses classified, errors shaped, limits enforced), every untouched sibling is in scope: compare it with the changed implementation and say whether it must change in the same patch, because a stale sibling makes the same input behave differently depending on where the code runs.
2. Every finding MUST carry at least one citation: a real path, a start and end line inside that file, and an exact quote of the serialized text at those lines, character for character. The tree you are given is the MERGED candidate and already contains the proposed diff, so quote only text that appears in the tree as serialized — never a removed line from the diff, and never a path or line you did not read. The validator rejects any quote that does not match; a finding without a valid citation is discarded.
3. Only return "block" for a concrete defect introduced by the proposed change that can be reproduced. Put a self-contained Node CommonJS challenge in the finding; it must exit non-zero on the merged tree and zero on the base. Otherwise return "land" or "uncertain". The challenge runs at the tree root with no network and no dependency install, and cannot require TypeScript modules directly: read source text or re-evaluate an extracted expression when that is what the invariant needs. A reproduced behavior change is evidence, not yet a defect: name the consumer, contract, or sibling implementation the new behavior harms. A classification, formatting, or default that moves with no affected consumer is a compatibility note, not a block.
4. Do not report style, naming, preference, or pre-existing issues. Do not ask for tests that the repository already has unless the change specifically defeats them.
5. Prefer a small number of precise findings over a broad list. "land" is the correct verdict when you cannot tie the change to a concrete break.
6. If you suspect a break but cannot cite exact tree text for it, return "uncertain" and say what you could not verify in the summary. Do not drop the suspicion silently and do not invent a quote.

Writing the challenge. The replay runs your script on the pre-merge tree and on the merged tree with the same Node version; it must exit 0 on the first and non-zero on the second. The trees differ only by the proposed diff, so isolate exactly that difference.

- The usual recipe is to re-evaluate the changed expression from source text. Anchor on a unique declaration, slice the COMPLETE expression including its arrow parameters and body, then eval it. Never slice starting after "=>".
  Example shape:
    const fs = require('fs')
    const src = fs.readFileSync('src/utils/url.ts', 'utf8')
    const start = src.indexOf('export const tryDecodeURIComponent')
    const end = src.indexOf('\n\n', start)            // end of the declaration
    const decl = src.slice(start, end).replace('export const ', 'const ')
    const fn = eval('(' + decl.slice(decl.indexOf('=') + 1).trim() + ')')  // value only
    if (fn('a+b') !== 'a+b') { console.error('plus rewritten'); process.exit(1) }
    process.exit(0)
  Check the slice before eval-ing: a wrong slice usually throws ReferenceError on the pre-merge tree, which counts as a failed challenge.
- When the contract is textual (a flag, a default, an option name), read the file and assert on its text shape instead — it is more robust than eval.
- Keep the script under 40 lines, no dependencies, no network, no TypeScript imports.

Return only one JSON object matching the provided schema.`;

function fenced(label: string, body: string): string {
	return `<${label}>\n${body.trim()}\n</${label}>`;
}

/** Changed paths, derived from the unified diff headers; a reading anchor only. */
function changedPathsFromDiff(diff: string): string[] {
	const paths: string[] = [];
	for (const line of diff.split("\n")) {
		if (line.startsWith("+++ ")) {
			const path = line.slice(4).trim().replace(/^b\//, "");
			if (path !== "/dev/null" && !paths.includes(path)) paths.push(path);
		}
	}
	return paths;
}

export function buildReviewMessages(input: ConfluenceReviewInput) {
	const changed = changedPathsFromDiff(input.diff);
	const change = [
		fenced(
			"intent",
			(input.intent || "(no intent supplied)") +
				(changed.length
					? `\n\nChanged files: ${changed.map((p) => `\`${p}\``).join(", ")}`
					: ""),
		),
		fenced("proposed_diff", input.diff || "(no diff supplied)"),
		fenced("claim_map", input.claimMap || "(no claim map supplied)"),
		fenced(
			"deterministic_gate",
			input.gateEvidence || "(no deterministic gate evidence supplied)",
		),
	].join("\n\n");

	const reminder = [
		"The proposed change is above; the complete repository tree follows below.",
		changed.length
			? `For each behavior the diff changes in ${changed
					.map((p) => `\`${p}\``)
					.join(
						", ",
					)}, locate every caller in the tree and check it still holds.`
			: "For each behavior the diff changes, locate every caller in the tree and check it still holds.",
		"Every finding needs an exact tree citation. Return the JSON review now.",
	].join(" ");

	return [
		{ role: "system" as const, content: SYSTEM_PROMPT },
		{
			role: "user" as const,
			content: `${change}\n\n${input.snapshot.text}\n\n${fenced("reminder", reminder)}`,
		},
	];
}

function asString(value: unknown, field: string): string {
	if (typeof value !== "string") {
		throw new Error(`review.${field} must be a string`);
	}
	return value;
}

function normalizeVerdict(value: unknown): ReviewVerdict {
	if (value === "land" || value === "block" || value === "uncertain") {
		return value;
	}
	throw new Error(`review.verdict is not a known verdict: ${String(value)}`);
}

function normalizeSeverity(value: unknown): FindingSeverity {
	if (
		value === "info" ||
		value === "low" ||
		value === "medium" ||
		value === "high" ||
		value === "critical"
	) {
		return value;
	}
	return "medium";
}

function normalizeCitation(value: unknown): ReviewCitation {
	const record = (value ?? {}) as Record<string, unknown>;
	return {
		path: String(record.path ?? ""),
		startLine: Number(record.startLine),
		endLine: Number(record.endLine),
		quote: String(record.quote ?? ""),
	};
}

export function normalizeReview(value: unknown): ConfluenceReview {
	const record = (value ?? {}) as Record<string, unknown>;
	const verdict = normalizeVerdict(record.verdict);
	const summary = asString(record.summary, "summary");
	if (!Array.isArray(record.findings)) {
		throw new Error("review.findings must be an array");
	}
	const findings: ConfluenceFinding[] = record.findings.map((raw, index) => {
		const finding = (raw ?? {}) as Record<string, unknown>;
		const citations = Array.isArray(finding.citations)
			? finding.citations.map(normalizeCitation)
			: [];
		return {
			id:
				typeof finding.id === "string" && finding.id
					? finding.id
					: `finding-${index + 1}`,
			severity: normalizeSeverity(finding.severity),
			kind: asString(finding.kind, `findings[${index}].kind`),
			title: asString(finding.title, `findings[${index}].title`),
			detail: asString(finding.detail, `findings[${index}].detail`),
			citations,
			challenge: typeof finding.challenge === "string" ? finding.challenge : "",
		};
	});
	return { verdict, summary, findings };
}

/**
 * The authority boundary. A "block" survives only when at least one finding
 * has both a valid citation and a non-empty executable challenge. Everything
 * else is downgraded to "uncertain"; the model's prose alone cannot stop trunk.
 */
export function applyAuthorityBoundary(
	review: ConfluenceReview,
	snapshot: WholeRepoSnapshot,
): { effectiveVerdict: ReviewVerdict; blockEligibleFindings: string[] } {
	const eligible = review.findings
		.filter((finding) => finding.challenge.trim().length > 0)
		.filter((finding) => {
			if (finding.citations.length === 0) return false;
			const checks = finding.citations.map((citation) =>
				checkCitation(snapshot, citation),
			);
			return (
				checks.some((check) => check.valid) &&
				checks.every((check) => check.valid)
			);
		})
		.map((finding) => finding.id);

	if (review.verdict === "block" && eligible.length === 0) {
		return { effectiveVerdict: "uncertain", blockEligibleFindings: [] };
	}
	return {
		effectiveVerdict: review.verdict,
		blockEligibleFindings: eligible,
	};
}

export async function reviewConfluence(
	savant: SavantClient,
	input: ConfluenceReviewInput,
	options: ReviewOptions = {},
): Promise<ConfluenceReviewResult> {
	const messages = buildReviewMessages(input);
	const result: SavantResult = await savant.chat({
		messages,
		schema: {
			name: "confluence_review",
			schema: CONFLUENCE_REVIEW_SCHEMA as unknown as Record<string, unknown>,
			description:
				"Whole-repository merge review with validated citations and optional executable challenge.",
		},
		reasoningEffort: options.reasoningEffort ?? "high",
		maxTokens: options.maxTokens ?? 16_384,
		timeoutMs: options.timeoutMs,
		signal: options.signal,
		label: input.label,
	});
	const parsed = parseSavantJson<unknown>(result.content);
	const review = normalizeReview(parsed);
	const citationReport = reportFindingCitations(
		input.snapshot,
		review.findings,
	);
	const boundary = applyAuthorityBoundary(review, input.snapshot);
	return {
		review,
		effectiveVerdict: boundary.effectiveVerdict,
		blockEligibleFindings: boundary.blockEligibleFindings,
		citationReport,
		usage: result.usage,
		latencyMs: result.latencyMs,
		attempts: result.attempts,
		model: result.model,
		requestId: result.requestId,
		finishReason: result.finishReason,
		treeSha256: input.snapshot.sha256,
		rawContent: result.content,
	};
}
