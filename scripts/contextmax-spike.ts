/**
 * ContextMax G1 spike: one full-tree Savant review with validated citations.
 *
 * Usage:
 *   tsx scripts/contextmax-spike.ts --repo /tmp/hono-target --effort low
 *
 * This sends the complete pinned Hono tree plus a synthetic patch to Savant,
 * then validates every citation against the exact serialized tree. It writes
 * the evidence bundle under eval_results/contextmax/spike/ and never writes the
 * API key.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { serializeWholeRepo, wholeRepoStats } from "../server/whole-repo";
import { savantFromEnv, type SavantReasoningEffort } from "../server/savant";
import {
	reviewConfluence,
	type ReviewOptions,
} from "../server/confluence-review";

function loadEnvFile(path: string): void {
	if (!existsSync(path)) return;
	for (const rawLine of readFileSync(path, "utf8").split("\n")) {
		const line = rawLine.trim();
		if (!line || line.startsWith("#")) continue;
		const eq = line.indexOf("=");
		if (eq === -1) continue;
		const key = line.slice(0, eq).trim();
		let value = line.slice(eq + 1).trim();
		if (
			(value.startsWith('"') && value.endsWith('"')) ||
			(value.startsWith("'") && value.endsWith("'"))
		) {
			value = value.slice(1, -1);
		}
		if (!(key in process.env)) process.env[key] = value;
	}
}

function arg(name: string): string | undefined {
	const index = process.argv.indexOf(name);
	if (index === -1) return undefined;
	return process.argv[index + 1];
}

function flag(name: string): boolean {
	return process.argv.includes(name);
}

function sha256(value: string): string {
	return createHash("sha256").update(value).digest("hex");
}

const DEFAULT_REPO = "/tmp/hono-target";
const DEFAULT_OUT = "eval_results/contextmax/spike";

const SYNTHETIC_DIFF = `diff --git a/src/utils/url.ts b/src/utils/url.ts
--- a/src/utils/url.ts
+++ b/src/utils/url.ts
@@ -235,3 +235,7 @@ export const getPattern = ...
-export const tryDecodeURIComponent = (str: string): string =>
-  str.indexOf('%') !== -1 ? tryDecode(str, decodeURIComponent_) : str
+export const tryDecodeURIComponent = (str: string): string => {
+  const decoded =
+    str.indexOf('%') !== -1 ? tryDecode(str, decodeURIComponent_) : str
+  return decoded.replaceAll('+', ' ')
+}
`;

const INTENT = `Unify query-string plus handling with path/cookie decoding: after percent-decoding, treat a literal "+" as a space so paths and cookies behave like application/x-www-form-urlencoded values. This is intended to be a small utility-level cleanup; the author believes every caller benefits.`;

async function main(): Promise<void> {
	loadEnvFile(resolve(process.cwd(), ".env.local"));
	const repo = resolve(
		arg("--repo") ?? process.env.TRIBUTARY_TARGET_REPO ?? DEFAULT_REPO,
	);
	const outRoot = resolve(arg("--out") ?? DEFAULT_OUT);
	const effort = (arg("--effort") ?? "low") as SavantReasoningEffort;
	const maxTokens = Number(arg("--max-tokens") ?? 8_192);
	const treeTokens = Number(arg("--tree-tokens") ?? 3_200_000);
	const timeoutMs = Number(arg("--timeout") ?? 600_000);
	const dryRun = flag("--dry-run");

	if (!["low", "high", "max"].includes(effort)) {
		throw new Error(`--effort must be low, high or max (got ${effort})`);
	}
	if (!existsSync(repo)) throw new Error(`repository does not exist: ${repo}`);

	console.log(`[contextmax] serializing ${repo}`);
	const snapshot = serializeWholeRepo(repo, { maxTokens: treeTokens });
	console.log(
		`[contextmax] tree: ${snapshot.fileCount} files, ${snapshot.sourceLines} lines, ` +
			`${snapshot.chars.toLocaleString()} chars, ~${snapshot.estimatedTokens.toLocaleString()} tokens, ` +
			`sha256 ${snapshot.sha256.slice(0, 12)}…`,
	);

	if (dryRun) {
		console.log("[contextmax] dry run: not calling Savant");
		console.log(JSON.stringify(wholeRepoStats(snapshot), null, 2));
		return;
	}

	const client = savantFromEnv();
	if (!client) {
		throw new Error(
			"SUBQ_API_KEY is not set; add it to .env.local or export it",
		);
	}

	const options: ReviewOptions = {
		reasoningEffort: effort,
		maxTokens,
		timeoutMs,
		label: `contextmax-spike:${snapshot.sha256.slice(0, 8)}`,
	};
	console.log(
		`[contextmax] calling Savant (effort=${effort}, max_tokens=${maxTokens}, timeout=${timeoutMs}ms)`,
	);
	const startedAt = Date.now();
	const result = await reviewConfluence(
		client,
		{
			snapshot,
			intent: INTENT,
			diff: SYNTHETIC_DIFF,
			claimMap: "Claimed footprint: src/utils/url.ts. No other file claimed.",
			gateEvidence:
				"Deterministic gate: typecheck and existing test suite have not been run for this synthetic diff.",
			baseCommit: snapshot.commit,
			label: "hono-url-plus-decode",
		},
		options,
	);
	const wallMs = Date.now() - startedAt;

	const stamp = new Date().toISOString().replace(/[:.]/g, "-");
	const outDir = resolve(outRoot, stamp);
	mkdirSync(outDir, { recursive: true });

	const promptText = snapshot.text;
	const evidence = {
		generatedAt: new Date().toISOString(),
		repo: snapshot.root,
		commit: snapshot.commit,
		tree: wholeRepoStats(snapshot),
		request: {
			model: result.model,
			reasoningEffort: effort,
			maxTokens,
			timeoutMs,
			promptSha256: sha256(promptText),
			promptChars: promptText.length,
			estimatedPromptTokens: snapshot.estimatedTokens,
			intent: INTENT,
			diff: SYNTHETIC_DIFF,
		},
		result: {
			verdict: result.review.verdict,
			effectiveVerdict: result.effectiveVerdict,
			blockEligibleFindings: result.blockEligibleFindings,
			summary: result.review.summary,
			findings: result.review.findings,
			citationReport: result.citationReport,
			usage: result.usage,
			latencyMs: result.latencyMs,
			wallMs,
			attempts: result.attempts,
			requestId: result.requestId,
			finishReason: result.finishReason,
			rawContent: result.rawContent,
			treeSha256: result.treeSha256,
		},
	};

	writeFileSync(
		resolve(outDir, "evidence.json"),
		JSON.stringify(evidence, null, 2),
	);
	writeFileSync(
		resolve(outDir, "summary.md"),
		[
			"# ContextMax G1 spike",
			"",
			`- Repository: \`${repo}\``,
			`- Commit: \`${snapshot.commit ?? "unknown"}\``,
			`- Tree: ${snapshot.fileCount} files, ${snapshot.sourceLines.toLocaleString()} lines, ~${snapshot.estimatedTokens.toLocaleString()} estimated tokens`,
			`- Tree SHA-256: \`${snapshot.sha256}\``,
			`- Model: \`${result.model}\``,
			`- Verdict: **${result.review.verdict}** (effective: **${result.effectiveVerdict}**)`,
			`- Usage: ${result.usage.promptTokens.toLocaleString()} input, ${result.usage.completionTokens.toLocaleString()} output (${result.usage.reasoningTokens.toLocaleString()} reasoning), ${result.usage.totalTokens.toLocaleString()} total`,
			`- Latency: ${(result.latencyMs / 1000).toFixed(1)}s API, ${(wallMs / 1000).toFixed(1)}s wall`,
			`- Findings: ${result.citationReport.findings} (${result.citationReport.validFindings} with a valid citation)`,
			`- Citations: ${result.citationReport.validCitations}/${result.citationReport.citations} valid`,
			"",
			"## Summary",
			"",
			result.review.summary,
			"",
			"## Findings",
			"",
			...result.review.findings.flatMap((finding) => [
				`### ${finding.id} — ${finding.title}`,
				"",
				`- Severity: **${finding.severity}**`,
				`- Kind: \`${finding.kind}\``,
				`- Citations: ${
					finding.citations
						.map(
							(citation) =>
								`\`${citation.path}:${citation.startLine}-${citation.endLine}\``,
						)
						.join(", ") || "(none)"
				}`,
				`- Challenge: ${finding.challenge.trim() ? "provided" : "none"}`,
				"",
				finding.detail,
				"",
			]),
			"## Invalid citations",
			"",
			result.citationReport.invalid.length
				? result.citationReport.invalid
						.map(
							(check) =>
								`- \`${check.citation.path}:${check.citation.startLine}-${check.citation.endLine}\`: ${check.reason}`,
						)
						.join("\n")
				: "None.",
			"",
		].join("\n"),
	);

	console.log("");
	console.log(
		`[contextmax] verdict: ${result.review.verdict} (effective ${result.effectiveVerdict})`,
	);
	console.log(
		`[contextmax] usage: ${result.usage.promptTokens.toLocaleString()} in / ` +
			`${result.usage.completionTokens.toLocaleString()} out / ` +
			`${result.usage.totalTokens.toLocaleString()} total; ` +
			`${(result.latencyMs / 1000).toFixed(1)}s API, ${(wallMs / 1000).toFixed(1)}s wall`,
	);
	console.log(
		`[contextmax] citations: ${result.citationReport.validCitations}/${result.citationReport.citations} valid; ` +
			`findings with a valid citation: ${result.citationReport.validFindings}/${result.citationReport.findings}`,
	);
	console.log(`[contextmax] evidence: ${outDir}`);
}

main().catch((error) => {
	console.error(`[contextmax] failed: ${(error as Error)?.message ?? error}`);
	if (process.env.DEBUG) console.error(error);
	process.exitCode = 1;
});
