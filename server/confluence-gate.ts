/**
 * The product seam for the ContextMax whole-repository review.
 *
 * `makeConfluenceReviewer` turns the review pipeline into the `MergeReview`
 * hook that `mergeTaskIntoTrunk` / LocalArtifacts call after a green gate and
 * before trunk moves. It serializes the merged tree, diffs it against the
 * pre-merge trunk, asks Savant once, and replays any block-eligible finding's
 * challenge on both trees.
 *
 * Authority stays where the plan puts it:
 *   - advisory (default): attach evidence, never block;
 *   - enforce-validated: block only when a challenge is `reproduced`.
 * An API failure, timeout, or oversized tree is evidence with a status — it
 * never authorizes a block.
 */
import type {
	ConfluenceReviewEvidence,
	MergeReview,
	MergeReviewInput,
	SandboxGate,
} from "../src/merge";
import { replayChallenge, type ChallengeSpec } from "./challenge";
import {
	reviewConfluence,
	type ConfluenceFinding,
	type ConfluenceReviewResult,
} from "./confluence-review";
import { SavantError, savantFromEnv, type SavantClient } from "./savant";
import { diffTrees } from "./tree-diff";
import { serializeWholeRepoFiles, WholeRepoTooLargeError } from "./whole-repo";

export type ConfluenceReviewMode = "advisory" | "enforce-validated";

export interface ConfluenceReviewerOptions {
	client?: SavantClient;
	mode?: ConfluenceReviewMode;
	effort?: "low" | "high" | "max";
	maxTokens?: number;
	timeoutMs?: number;
	gate?: SandboxGate;
}

const DEFAULT_EFFORT = "high" as const;
const DEFAULT_MAX_TOKENS = 16_384;
const DEFAULT_TIMEOUT_MS = 600_000;

function reviewModeFromEnv(
	env: Record<string, string | undefined> = process.env,
): ConfluenceReviewMode {
	return env.TRIBUTARY_REVIEW_MODE === "enforce-validated"
		? "enforce-validated"
		: "advisory";
}

function modelChallengeSpec(finding: ConfluenceFinding): ChallengeSpec {
	// The model writes the challenge body; the command is ours so a finding
	// cannot choose an arbitrary executable.
	return {
		command: "node",
		args: ["challenge.cjs"],
		files: { "challenge.cjs": finding.challenge },
	};
}

function baseEvidence(mode: ConfluenceReviewMode): ConfluenceReviewEvidence {
	return { status: "ok", mode };
}

function failureEvidence(
	mode: ConfluenceReviewMode,
	error: unknown,
): ConfluenceReviewEvidence {
	const message = (error as Error)?.message ?? String(error);
	const timedOut =
		(error as Error)?.name === "AbortError" ||
		/Savant request timed out|timed out/i.test(message);
	return {
		status: timedOut ? "timeout" : "error",
		mode,
		reason: message,
	};
}

async function runReview(
	client: SavantClient,
	options: ConfluenceReviewerOptions,
	mode: ConfluenceReviewMode,
	gate: SandboxGate | undefined,
	input: MergeReviewInput,
): Promise<ConfluenceReviewEvidence> {
	let snapshot;
	try {
		snapshot = serializeWholeRepoFiles(input.mergedTree, {
			commit: input.baseCommit,
		});
	} catch (error) {
		if (error instanceof WholeRepoTooLargeError) {
			return {
				status: "skipped",
				mode,
				reason: error.message,
			};
		}
		throw error;
	}

	const { diff, truncated } = diffTrees(input.trunkTree, input.mergedTree);
	const result: ConfluenceReviewResult = await reviewConfluence(
		client,
		{
			snapshot,
			intent:
				input.intent.trim() ||
				"No intent was recorded for this tributary; infer it from the diff.",
			diff: truncated
				? `${diff}\n\n# diff was truncated; the tree is complete`
				: diff,
			claimMap: input.claimMap,
			gateEvidence: input.gateEvidence,
			baseCommit: input.baseCommit,
			label: input.label,
		},
		{
			reasoningEffort: options.effort ?? DEFAULT_EFFORT,
			maxTokens: options.maxTokens ?? DEFAULT_MAX_TOKENS,
			timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
		},
	);

	const replays = [];
	for (const finding of result.review.findings) {
		if (!result.blockEligibleFindings.includes(finding.id)) continue;
		replays.push(
			await replayChallenge({
				trunk: input.trunkTree,
				merged: input.mergedTree,
				challenge: modelChallengeSpec(finding),
				gate,
			}),
		);
	}
	const reproduced = replays.find((replay) => replay.status === "reproduced");

	const evidence: ConfluenceReviewEvidence = {
		...baseEvidence(mode),
		model: result.model,
		treeSha256: result.treeSha256,
		inputTokens: result.usage.promptTokens,
		cachedTokens: result.usage.cachedPromptTokens,
		outputTokens: result.usage.completionTokens,
		latencyMs: result.latencyMs,
		verdict: result.review.verdict,
		summary: result.review.summary,
		findings: result.review.findings,
		citationValid: result.citationReport.validCitations,
		citationInvalid: result.citationReport.invalid.length,
		reproduced: replays.filter((replay) => replay.status === "reproduced")
			.length,
	};
	if (reproduced?.merged) {
		evidence.challenge = {
			command: reproduced.command,
			exitCode: reproduced.merged.exitCode,
			stdout: reproduced.merged.stdout,
			stderr: reproduced.merged.stderr,
		};
	}
	if (reproduced && mode === "enforce-validated") {
		evidence.status = "blocked";
		evidence.reason =
			`confluence review reproduced a break on the merged tree ` +
			`(${reproduced.command} exited ${reproduced.merged?.exitCode ?? "non-zero"}); ` +
			`trunk stays put`;
	}
	return evidence;
}

/**
 * Build the review hook from SUBQ_* environment configuration. Returns
 * undefined when no API key is configured, so merge paths keep their
 * current behavior untouched.
 */
export function makeConfluenceReviewer(
	options: ConfluenceReviewerOptions = {},
): MergeReview | undefined {
	const client = options.client ?? savantFromEnv();
	if (!client) return undefined;
	const mode = options.mode ?? reviewModeFromEnv();
	return async (input: MergeReviewInput) => {
		try {
			return await runReview(client, options, mode, options.gate, input);
		} catch (error) {
			if (error instanceof SavantError) {
				return failureEvidence(mode, error);
			}
			console.error("[Confluence] review failed:", error);
			return failureEvidence(mode, error);
		}
	};
}
