#!/usr/bin/env tsx
/**
 * Retrieval measurement for the Infer-a-Thon submission.
 *
 * Compares lexical fallback retrieval with SIE dense+rerank retrieval on a
 * golden set of engineering goals over the real target snapshot. The output is
 * machine-readable evidence: recall@7, prompt-context reduction, selected
 * files, model calls and latency/credit metadata when SIE is configured.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { makeContextRetriever } from "../server/context-index";
import { readRepoSnapshot } from "../server/repo-snapshot";
import { SieClient } from "../src/sie";

const TARGET = process.env.TRIBUTARY_TARGET_REPO ?? "/tmp/hono-target";
const OUT =
	process.env.INFERATHON_RETRIEVAL_EVIDENCE ??
	"eval_results/inferathon-retrieval.json";

const GOLDEN = [
	{
		id: "powered-by-regression",
		goal: "Audit how outbound responses advertise the server implementation and add coverage for overriding that identity",
		expected: [
			"src/middleware/powered-by/index.ts",
			"src/middleware/powered-by/index.test.ts",
		],
	},
	{
		id: "buffer-equality-semantics",
		goal: "Investigate a timing-safe binary comparison regression and update the callers that depend on it",
		expected: ["src/utils/buffer.ts", "src/utils/buffer.test.ts"],
	},
	{
		id: "bun-runtime-jsx",
		goal: "Fix a server-rendered component output regression exercised by the Bun runtime",
		expected: ["runtime-tests/bun/index.test.tsx", "src/jsx/index.ts"],
	},
	{
		id: "cors-preflight-exposure",
		goal: "Audit how cross-origin preflight requests decide which methods and headers are exposed to browser clients",
		expected: [
			"src/middleware/cors/index.ts",
			"src/middleware/cors/index.test.ts",
		],
	},
	{
		id: "etag-conditional-responses",
		goal: "Investigate why repeated conditional GET requests are not reusing validator state efficiently",
		expected: ["src/middleware/etag/index.ts", "src/middleware/etag/digest.ts"],
	},
	{
		id: "jwt-protected-routes",
		goal: "Investigate signature-validation failures when Bearer tokens protect application routes",
		expected: ["src/middleware/jwt/index.ts", "src/middleware/jwt/jwt.ts"],
	},
	{
		id: "security-header-policy",
		goal: "Audit browser hardening headers and the policy object controlling frame, referrer, and permission behavior",
		expected: [
			"src/middleware/secure-headers/index.ts",
			"src/middleware/secure-headers/secure-headers.ts",
		],
	},
	{
		id: "weighted-content-negotiation",
		goal: "Investigate incorrect response format selection when clients send weighted Accept headers",
		expected: ["src/utils/accept.ts", "src/utils/accept.test.ts"],
	},
	{
		id: "streamed-response-ordering",
		goal: "Investigate chunk ordering and backpressure behavior in streamed response bodies",
		expected: ["src/utils/stream.ts", "src/utils/stream.test.ts"],
	},
];

function hit(selected: { path: string }[], expected: string[]) {
	return expected.some((path) => selected.some((row) => row.path === path));
}

function expectedCoverage(
	selected: { path: string }[],
	expected: string[],
): number {
	const present = expected.filter((path) =>
		selected.some((row) => row.path === path),
	).length;
	return present / expected.length;
}

async function runMode(
	name: string,
	sie: SieClient,
	tree: Record<string, string>,
) {
	const retriever = makeContextRetriever({
		sie,
		cachePath: `.tributary-context-cache-${name}.json`,
	});
	const rows = [];
	for (const item of GOLDEN) {
		const started = Date.now();
		const selection = await retriever.select(item.goal, tree);
		const selected = selection.evidence.selected;
		const contextSelected = Object.keys(selection.files).map((path) => ({
			path,
		}));
		rows.push({
			id: item.id,
			strategy: selection.evidence.strategy,
			durationMs: Date.now() - started,
			hit: hit(selected, item.expected),
			expectedCoverage: expectedCoverage(selected, item.expected),
			contextHit: hit(contextSelected, item.expected),
			contextExpectedCoverage: expectedCoverage(contextSelected, item.expected),
			selected,
			expanded: selection.evidence.expanded,
			contextChars: Object.values(selection.files).reduce(
				(n, s) => n + s.length,
				0,
			),
			calls: selection.evidence.calls,
			warning: selection.evidence.warning,
		});
	}
	return {
		mode: name,
		strategy: rows[0]?.strategy,
		recallAt7: rows.filter((row) => row.hit).length / rows.length,
		meanExpectedCoverage:
			rows.reduce((n, row) => n + row.expectedCoverage, 0) / rows.length,
		contextRecall: rows.filter((row) => row.contextHit).length / rows.length,
		meanContextExpectedCoverage:
			rows.reduce((n, row) => n + row.contextExpectedCoverage, 0) / rows.length,
		meanDurationMs:
			rows.reduce((n, row) => n + row.durationMs, 0) / rows.length,
		meanContextChars:
			rows.reduce((n, row) => n + row.contextChars, 0) / rows.length,
		rows,
	};
}

async function main() {
	const snapshot = readRepoSnapshot(TARGET);
	const totalChars = Object.values(snapshot.files).reduce(
		(n, s) => n + s.length,
		0,
	);
	const lexical = await runMode(
		"without-sie-lexical",
		new SieClient("", ""),
		snapshot.files,
	);
	const modes: unknown[] = [lexical];
	if (process.env.SIE_API_KEY) {
		modes.push(
			await runMode("with-sie-two-stage", new SieClient(), snapshot.files),
		);
	}
	const evidence = {
		generatedAt: new Date().toISOString(),
		target: snapshot.info,
		sieConfigured: Boolean(process.env.SIE_API_KEY),
		wholeTreeChars: totalChars,
		contextReductionVsWholeTree: totalChars / lexical.meanContextChars,
		modes,
		note: process.env.SIE_API_KEY
			? "with/without-SIE comparison is live"
			: "SIE_API_KEY is not configured; only the lexical baseline was measured",
	};
	mkdirSync(dirname(OUT), { recursive: true });
	writeFileSync(OUT, `${JSON.stringify(evidence, null, 2)}\n`);
	console.log(`evidence: ${OUT}`);
	const sie = modes.find(
		(mode) => (mode as { mode?: string }).mode === "with-sie-two-stage",
	) as
		| {
				recallAt7: number;
				meanExpectedCoverage: number;
				contextRecall: number;
				meanContextExpectedCoverage: number;
		  }
		| undefined;
	console.log(
		`lexical recall@7=${lexical.recallAt7.toFixed(2)} reduction=${evidence.contextReductionVsWholeTree.toFixed(1)}x` +
			(sie
				? ` sie recall@7=${sie.recallAt7.toFixed(2)} coverage=${sie.meanExpectedCoverage.toFixed(2)} context=${sie.meanContextExpectedCoverage.toFixed(2)}`
				: process.env.SIE_API_KEY
					? " sie-measured"
					: " (SIE not configured)"),
	);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
