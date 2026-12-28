/**
 * ContextMax evaluation runner.
 *
 * Modes:
 *   --validate   Apply each case's edits and replay its challenge against the
 *                pre-merge trunk and the merged candidate. This is the
 *                executable proof behind every block: trunk passes, merged
 *                fails. Controls only need to apply cleanly.
 *
 *   --arm <name> Run one review arm over the corpus and write per-repeat
 *                evidence plus an aggregate summary. Arms:
 *                  git-only                  textual merge outcome
 *                  deterministic-gate        the repo's own test suite
 *                  retrieval-small-context   product planner's bounded retrieval
 *                                            (top-7 goal-scored + local imports)
 *                  retrieval-symbol-context  stronger baseline: changed files plus
 *                                            importers, ranked by changed-symbol overlap
 *                  whole-repo-savant         complete tree, citation + challenge
 *                  whole-repo-no-challenge   complete tree, model verdict alone
 *
 * The target repository is the pinned Hono checkout prepared by
 * scripts/prepare-hono-target.ts; its path defaults to /tmp/hono-target.
 * --cases <path> runs an alternate corpus (e.g. the historical-replay corpus),
 * and --repo <path> points at a checkout of the commit that corpus pins.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import { readRepoSnapshot } from "../../server/repo-snapshot";
import {
	replayChallenge,
	type ChallengeSpec,
	type ChallengeReplay,
} from "../../server/challenge";
import {
	serializeWholeRepoFiles,
	type WholeRepoSnapshot,
} from "../../server/whole-repo";
import { diffTrees } from "../../server/tree-diff";
import { savantFromEnv, type SavantReasoningEffort } from "../../server/savant";
import {
	reviewConfluence,
	type ConfluenceFinding,
	type ConfluenceReviewResult,
} from "../../server/confluence-review";

const HERE = dirname(new URL(import.meta.url).pathname);
const CASES_PATH = join(HERE, "cases.yaml");
const HARNESS = join(HERE, "harness/ts-loader.mjs");

interface Edit {
	file: string;
	find: string;
	replace: string;
}

interface CaseChallenge {
	command: string;
	args: string[];
	file: string;
}

interface Case {
	id: string;
	kind: "true_positive" | "control";
	expect: "block" | "land";
	title: string;
	intent: string;
	provenance?: string;
	claim_paths: string[];
	invariant_paths?: string[];
	edits: Edit[];
	challenge?: CaseChallenge;
}

const ARMS = [
	"git-only",
	"deterministic-gate",
	"retrieval-small-context",
	"retrieval-symbol-context",
	"whole-repo-savant",
	"whole-repo-no-challenge",
] as const;
type Arm = (typeof ARMS)[number];

function arg(name: string): string | undefined {
	const index = process.argv.indexOf(name);
	return index === -1 ? undefined : process.argv[index + 1];
}

function flag(name: string): boolean {
	return process.argv.includes(name);
}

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

function applyEdits(
	files: Record<string, string>,
	edits: Edit[],
): Record<string, string> {
	const out = { ...files };
	for (const edit of edits) {
		const source = out[edit.file];
		if (source === undefined)
			throw new Error(`edit targets missing file: ${edit.file}`);
		const first = source.indexOf(edit.find);
		const last = source.lastIndexOf(edit.find);
		if (first === -1) throw new Error(`edit text not found in ${edit.file}`);
		if (first !== last)
			throw new Error(`edit text is ambiguous in ${edit.file}`);
		out[edit.file] =
			source.slice(0, first) +
			edit.replace +
			source.slice(first + edit.find.length);
	}
	return out;
}

function challengeSpec(entry: CaseChallenge): ChallengeSpec {
	return {
		command: entry.command,
		args: entry.args,
		files: {
			"challenge.mjs": readFileSync(join(HERE, entry.file), "utf8"),
			"ts-loader.mjs": readFileSync(HARNESS, "utf8"),
		},
	};
}

function modelChallengeSpec(finding: ConfluenceFinding): ChallengeSpec {
	return {
		command: "node",
		args: ["challenge.cjs"],
		files: { "challenge.cjs": finding.challenge },
	};
}

function buildDiff(
	trunk: Record<string, string>,
	merged: Record<string, string>,
): string {
	return diffTrees(trunk, merged).diff;
}

/**
 * Mirrors server/context-index.ts so the bounded arm measures the product's
 * own planner path: lexical goal scoring over indexable files, top-7 seeds,
 * deterministic local-import expansion (cap 10), clipped to 14k/file and
 * 55k total. SIE embeddings are skipped; production falls back to the same
 * lexical scorer when SIE is unavailable.
 */
const RETRIEVAL_SEED_FILES = 7;
const RETRIEVAL_NEIGHBOR_FILES = 10;
const RETRIEVAL_FILE_CHARS = 14_000;
const RETRIEVAL_TOTAL_CHARS = 55_000;

function isIndexable(path: string, content: string): boolean {
	if (!/\.(ts|tsx|js|jsx|mjs|cjs|py|md|json|yaml|yml|toml)$/.test(path))
		return false;
	if (/\.min\.(js|css)$/.test(path)) return false;
	if (/^(dist|build|coverage|node_modules)\//.test(path)) return false;
	return content.length > 0;
}

function lexicalScore(goal: string, path: string, content: string): number {
	const terms = new Set(
		goal
			.toLowerCase()
			.split(/[^a-z0-9_]+/)
			.filter((term) => term.length > 2),
	);
	if (terms.size === 0) return 0;
	const haystack = `${path}\n${content.slice(0, 3000)}`.toLowerCase();
	let score = 0;
	for (const term of terms) {
		if (path.toLowerCase().includes(term)) score += 3;
		if (haystack.includes(term)) score += 1;
	}
	return score / terms.size;
}

function relativeImports(source: string): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	const pattern =
		/(?:import|export)\s+(?:[^'";]*?\s+from\s+)?["'](\.{1,2}(?:\/[^"']*)?)["']|import\s*\(\s*["'](\.{1,2}(?:\/[^"']*)?)["']/g;
	for (const match of source.matchAll(pattern)) {
		const spec = match[1] ?? match[2];
		if (spec && !seen.has(spec)) {
			seen.add(spec);
			out.push(spec);
		}
	}
	return out;
}

function resolveRelativeImport(
	fromPath: string,
	specifier: string,
	tree: Record<string, string>,
): string | null {
	const base = posix.normalize(posix.join(posix.dirname(fromPath), specifier));
	if (base.startsWith("../") || base === "..") return null;
	const candidates = [base];
	if (/\.jsx?$/.test(base)) {
		candidates.push(
			base.replace(/\.jsx?$/, ".ts"),
			base.replace(/\.jsx?$/, ".tsx"),
		);
	}
	candidates.push(
		`${base}.ts`,
		`${base}.tsx`,
		`${base}.js`,
		`${base}.jsx`,
		`${base}.json`,
		posix.join(base, "index.ts"),
		posix.join(base, "index.tsx"),
		posix.join(base, "index.js"),
		posix.join(base, "index.jsx"),
	);
	for (const candidate of candidates) {
		if (tree[candidate] !== undefined) return candidate;
	}
	return null;
}

interface RetrievalSelection {
	snapshot: WholeRepoSnapshot;
	seeds: string[];
	expanded: string[];
}

/** Bounded retrieval over the merged tree; the diff travels separately. */
function retrievalSnapshot(
	goal: string,
	files: Record<string, string>,
): RetrievalSelection {
	const ranked = Object.keys(files)
		.filter((path) => isIndexable(path, files[path]))
		.sort((a, b) => a.localeCompare(b))
		.map((path) => ({ path, score: lexicalScore(goal, path, files[path]) }))
		.sort((a, b) => b.score - a.score);
	const seeds = ranked.slice(0, RETRIEVAL_SEED_FILES).map((row) => row.path);

	const ordered = [...seeds];
	const expanded: string[] = [];
	const present = new Set(seeds);
	for (const seed of seeds) {
		for (const specifier of relativeImports(files[seed] ?? "")) {
			if (expanded.length >= RETRIEVAL_NEIGHBOR_FILES) break;
			const resolved = resolveRelativeImport(seed, specifier, files);
			if (!resolved || present.has(resolved)) continue;
			present.add(resolved);
			ordered.push(resolved);
			expanded.push(resolved);
		}
	}

	return { snapshot: clipSelection(ordered, files), seeds, expanded };
}

/** Same per-file and total budget as the bounded product path. */
function clipSelection(
	ordered: string[],
	files: Record<string, string>,
): WholeRepoSnapshot {
	const subset: Record<string, string> = {};
	let total = 0;
	for (const path of ordered) {
		const remaining = RETRIEVAL_TOTAL_CHARS - total;
		if (remaining <= 0) break;
		const clipped = files[path].slice(
			0,
			Math.min(RETRIEVAL_FILE_CHARS, remaining),
		);
		subset[path] = clipped;
		total += clipped.length;
	}
	return serializeWholeRepoFiles(subset);
}

/**
 * Stronger retrieval baseline: the changed files, every file that imports one
 * of them, and the changed files' own imports. Importers are ranked by how many
 * identifiers from the diff they mention, so the evidence a competent agent
 * would chase (the caller that uses the changed symbol) is not evicted by the
 * budget. Same 14k/file and 55k total caps as the product path.
 */
function symbolRetrievalSnapshot(
	changed: string[],
	diff: string,
	files: Record<string, string>,
): RetrievalSelection {
	const seeds = changed.filter((path) => files[path] !== undefined);
	const identifiers = new Set<string>();
	for (const line of diff.split("\n")) {
		if (!/^[+-]/.test(line) || /^(\+\+\+|---)/.test(line)) continue;
		for (const match of line.matchAll(/[A-Za-z_$][A-Za-z0-9_$]*/g)) {
			identifiers.add(match[0]);
		}
	}
	const overlap = (path: string): number => {
		let score = 0;
		for (const id of identifiers) if (files[path].includes(id)) score++;
		return score;
	};

	const present = new Set(seeds);
	const importers: { path: string; score: number }[] = [];
	const forward: { path: string; score: number }[] = [];
	const seedSet = new Set(seeds);
	for (const path of Object.keys(files).sort()) {
		if (present.has(path)) continue;
		const specs = relativeImports(files[path]);
		for (const spec of specs) {
			const resolved = resolveRelativeImport(path, spec, files);
			if (resolved && seedSet.has(resolved)) {
				importers.push({ path, score: overlap(path) });
				break;
			}
		}
	}
	for (const seed of seeds) {
		for (const spec of relativeImports(files[seed] ?? "")) {
			const resolved = resolveRelativeImport(seed, spec, files);
			if (!resolved || present.has(resolved)) continue;
			present.add(resolved);
			forward.push({ path: resolved, score: overlap(resolved) });
		}
	}

	const ranked = [...importers, ...forward].sort(
		(a, b) => b.score - a.score || a.path.localeCompare(b.path),
	);
	const expanded: string[] = [];
	const expandedSeen = new Set<string>();
	for (const entry of ranked) {
		if (seedSet.has(entry.path) || expandedSeen.has(entry.path)) continue;
		expandedSeen.add(entry.path);
		expanded.push(entry.path);
	}
	const ordered = [...seeds, ...expanded];
	return {
		snapshot: clipSelection(ordered, files),
		seeds,
		expanded: expanded.slice(0, RETRIEVAL_NEIGHBOR_FILES * 2),
	};
}

function mapsToKnownBreak(finding: ConfluenceFinding, item: Case): boolean {
	const cited = finding.citations.map((citation) => citation.path);
	return cited.some(
		(path) =>
			item.invariant_paths?.includes(path) || item.claim_paths.includes(path),
	);
}

interface RepeatRow {
	case: string;
	kind: string;
	expect: string;
	repeat: number;
	outcome: "land" | "block" | "error";
	detected?: boolean;
	verdict?: string;
	effectiveVerdict?: string;
	citationValid?: boolean;
	citationChecks?: number;
	blockedBy?: string;
	reproduced?: boolean;
	challengeStatuses?: string[];
	findingPaths?: string[];
	usage?: Record<string, number>;
	latencyMs?: number;
	attempts?: number;
	model?: string;
	treeSha256?: string;
	treeFiles?: number;
	treeTokens?: number;
	promptSha256?: string;
	retrievalSeeds?: string[];
	retrievalExpanded?: string[];
	error?: string;
}

async function runGitOnly(item: Case): Promise<RepeatRow> {
	return {
		case: item.id,
		kind: item.kind,
		expect: item.expect,
		repeat: 1,
		outcome: "land",
		detected: false,
		blockedBy: "none",
	};
}

function parseFailingFiles(output: string): string[] {
	// Strips ANSI color codes from vitest output.
	// eslint-disable-next-line no-control-regex
	const clean = output.replace(/\x1b\[[0-9;]*m/g, "");
	const failures = new Set<string>();
	for (const line of clean.split("\n")) {
		const match = line.match(/^\s*FAIL\s+\S+\s+(\S+\.(?:test|spec)\.\w+)/);
		if (match) failures.add(match[1]);
	}
	return [...failures].sort();
}

async function runSuiteIn(
	cwd: string,
): Promise<{ exitCode: number; failures: string[] }> {
	return await new Promise((resolvePromise, reject) => {
		const child = spawn(
			join(cwd, "node_modules/.bin/vitest"),
			["run", "--reporter=dot"],
			{
				cwd,
				env: { ...process.env, CI: "1" },
				stdio: ["ignore", "pipe", "pipe"],
			},
		);
		let output = "";
		const timeout = setTimeout(() => child.kill("SIGKILL"), 15 * 60_000);
		child.stdout.on("data", (chunk) => (output += chunk));
		child.stderr.on("data", (chunk) => (output += chunk));
		child.on("error", reject);
		child.on("close", (code) => {
			clearTimeout(timeout);
			resolvePromise({
				exitCode: code ?? 1,
				failures: parseFailingFiles(output),
			});
		});
	});
}

function materialize(
	repo: string,
	files: Record<string, string>,
	changed: string[],
): string {
	const dir = join(
		tmpdir(),
		`confluence-gate-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
	);
	execFileSync("rsync", [
		"-a",
		"--exclude",
		"node_modules",
		"--exclude",
		".git",
		"--exclude",
		"coverage",
		repo + "/",
		dir + "/",
	]);
	symlinkSync(join(repo, "node_modules"), join(dir, "node_modules"));
	for (const file of changed) {
		const target = join(dir, file);
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(target, files[file] ?? "");
	}
	return dir;
}

async function runDeterministicGate(
	repo: string,
	merged: Record<string, string>,
	changed: string[],
	baseline: Set<string>,
): Promise<{ pass: boolean; newFailures: string[] }> {
	const dir = materialize(repo, merged, changed);
	try {
		const result = await runSuiteIn(dir);
		const newFailures = result.failures.filter((file) => !baseline.has(file));
		return { pass: newFailures.length === 0, newFailures };
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

interface ReviewRepeat {
	row: RepeatRow;
	review?: ConfluenceReviewResult;
	replays: ChallengeReplay[];
	treeFiles: number;
	treeTokens: number;
}

async function runReviewArm(args: {
	arm: Exclude<Arm, "git-only" | "deterministic-gate">;
	item: Case;
	trunk: Record<string, string>;
	merged: Record<string, string>;
	diff: string;
	effort: SavantReasoningEffort;
	maxTokens: number;
	timeoutMs: number;
	repeat: number;
}): Promise<ReviewRepeat> {
	const { item, trunk, merged } = args;
	const changed = item.edits.map((edit) => edit.file);
	const retrieval =
		args.arm === "retrieval-small-context"
			? retrievalSnapshot(item.intent, merged)
			: args.arm === "retrieval-symbol-context"
				? symbolRetrievalSnapshot(changed, args.diff, merged)
				: undefined;
	const snapshot =
		retrieval?.snapshot ??
		serializeWholeRepoFiles(merged, { commit: "worktree" });
	const client = savantFromEnv();
	if (!client) throw new Error("SUBQ_API_KEY is not set");

	const label = `contextmax:${args.arm}:${item.id}:r${args.repeat}`;
	const review = await reviewConfluence(
		client,
		{
			snapshot,
			intent: item.intent,
			diff: args.diff,
			claimMap: item.claim_paths.join(", "),
			gateEvidence: "repo test suite passes on the merged candidate",
			baseCommit: "717dc17c",
			label,
		},
		{
			reasoningEffort: args.effort,
			maxTokens: args.maxTokens,
			timeoutMs: args.timeoutMs,
		},
	);

	const replays: ChallengeReplay[] = [];
	let blocked = false;
	let blockedBy = "none";
	if (args.arm === "whole-repo-no-challenge") {
		const citationValid =
			review.citationReport.citations > 0 &&
			review.citationReport.invalid.length === 0;
		if (review.review.verdict === "block" && citationValid) {
			blocked = true;
			blockedBy = "model-verdict";
		}
	} else {
		for (const finding of review.review.findings) {
			if (!review.blockEligibleFindings.includes(finding.id)) continue;
			const replay = await replayChallenge({
				trunk,
				merged,
				challenge: modelChallengeSpec(finding),
			});
			replays.push(replay);
			if (replay.status === "reproduced") {
				blocked = true;
				blockedBy = "reproduced-challenge";
				break;
			}
		}
		const known = review.review.findings.some((finding) =>
			mapsToKnownBreak(finding, item),
		);
		if (blocked && !known) {
			blockedBy = "reproduced-challenge-off-target";
		}
	}

	const citationChecks = review.citationReport.citations;
	const citationValid =
		citationChecks > 0 && review.citationReport.invalid.length === 0;
	const row: RepeatRow = {
		case: item.id,
		kind: item.kind,
		expect: item.expect,
		repeat: args.repeat,
		outcome: blocked ? "block" : "land",
		detected: blocked,
		verdict: review.review.verdict,
		effectiveVerdict: review.effectiveVerdict,
		citationValid,
		citationChecks,
		blockedBy,
		reproduced: replays.some((replay) => replay.status === "reproduced"),
		challengeStatuses: replays.map((replay) => replay.status),
		findingPaths: review.review.findings.flatMap((finding) =>
			finding.citations.map((citation) => citation.path),
		),
		usage: {
			promptTokens: review.usage.promptTokens,
			cachedPromptTokens: review.usage.cachedPromptTokens,
			completionTokens: review.usage.completionTokens,
			reasoningTokens: review.usage.reasoningTokens,
			totalTokens: review.usage.totalTokens,
		},
		latencyMs: review.latencyMs,
		attempts: review.attempts,
		model: review.model,
		treeSha256: review.treeSha256,
		treeFiles: snapshot.fileCount,
		treeTokens: snapshot.estimatedTokens,
		promptSha256: createHash("sha256").update(snapshot.text).digest("hex"),
		retrievalSeeds: retrieval?.seeds,
		retrievalExpanded: retrieval?.expanded,
	};
	return {
		row,
		review,
		replays,
		treeFiles: snapshot.fileCount,
		treeTokens: snapshot.estimatedTokens,
	};
}

async function pool<T>(
	items: T[],
	limit: number,
	run: (item: T) => Promise<void>,
): Promise<void> {
	let cursor = 0;
	const workers = Array.from(
		{ length: Math.min(limit, items.length) },
		async () => {
			for (;;) {
				const index = cursor++;
				if (index >= items.length) return;
				await run(items[index]);
			}
		},
	);
	await Promise.all(workers);
}

function summarize(rows: RepeatRow[]) {
	const byCase = new Map<string, RepeatRow[]>();
	for (const row of rows) {
		const list = byCase.get(row.case) ?? [];
		list.push(row);
		byCase.set(row.case, list);
	}
	const cases = [...byCase.entries()].map(([id, list]) => {
		const detections = list.filter((row) => row.outcome === "block").length;
		return {
			id,
			kind: list[0].kind,
			expect: list[0].expect,
			repeats: list.length,
			blocks: detections,
			detectionRate: list.length ? detections / list.length : 0,
			medianLatencyMs: list
				.map((row) => row.latencyMs ?? 0)
				.sort((a, b) => a - b)[Math.floor(list.length / 2)],
			totalTokens: list.reduce(
				(sum, row) => sum + (row.usage?.totalTokens ?? 0),
				0,
			),
		};
	});
	const truePositives = cases.filter((c) => c.expect === "block");
	const controls = cases.filter((c) => c.expect === "land");
	return {
		cases,
		truePositives,
		controls,
		detectedTruePositives: truePositives.filter((c) => c.blocks >= 2).length,
		falseBlocks: controls.filter((c) => c.blocks > 0).length,
		reproducedChallenges: rows.filter((row) => row.reproduced).length,
		totalTokens: rows.reduce(
			(sum, row) => sum + (row.usage?.totalTokens ?? 0),
			0,
		),
	};
}

async function main() {
	const casesPath = resolve(arg("--cases") ?? CASES_PATH);
	const corpusBytes = readFileSync(casesPath);
	const corpus = parseYaml(corpusBytes.toString("utf8")) as {
		meta?: { commit?: string };
		cases: Case[];
	};
	const corpusSha256 = createHash("sha256").update(corpusBytes).digest("hex");
	let runnerRevision: string | undefined;
	try {
		runnerRevision = execFileSync("git", ["rev-parse", "HEAD"], {
			cwd: process.cwd(),
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
	} catch {
		runnerRevision = undefined;
	}
	if (!corpus?.cases?.length)
		throw new Error("no cases in eval/contextmax/cases.yaml");
	loadEnvFile(resolve(process.cwd(), ".env.local"));

	const repo = arg("--repo") ?? "/tmp/hono-target";
	const only = arg("--case");
	const stamp = new Date().toISOString().replaceAll(":", "-");
	const arm = (arg("--arm") ?? "validate") as Arm | "validate";
	const outDir = resolve(
		process.cwd(),
		arg("--out") ?? join("eval_results/contextmax/runs", stamp),
	);

	console.log(`ContextMax corpus: ${repo}`);
	console.log(`Evidence: ${outDir}\n`);

	const selected = corpus.cases.filter((item) => !only || item.id === only);

	if (arm === "validate" || !flag("--arm")) {
		const rows: Array<Record<string, unknown>> = [];
		let failures = 0;
		for (const item of selected) {
			const dir = join(outDir, item.id);
			mkdirSync(dir, { recursive: true });
			const row: Record<string, unknown> = {
				schema: "tributary.contextmax-validation/v1",
				id: item.id,
				kind: item.kind,
				expect: item.expect,
				title: item.title,
				intent: item.intent,
				provenance: item.provenance,
				claimPaths: item.claim_paths,
				invariantPaths: item.invariant_paths ?? [],
				corpusSha256,
				targetCommit: corpus.meta?.commit,
				runnerRevision,
			};
			const snapshot = readRepoSnapshot(repo);
			const merged = applyEdits(snapshot.files, item.edits);
			row.files = snapshot.info.snapshottedFiles;
			row.trunkSha = snapshot.info.commit;
			if (!item.challenge) {
				writeFileSync(
					join(dir, "validation.json"),
					JSON.stringify(row, null, 2),
				);
				console.log(`${item.id}: edit applied (no challenge)`);
				rows.push(row);
				continue;
			}
			const replay = await replayChallenge({
				trunk: snapshot.files,
				merged,
				challenge: challengeSpec(item.challenge),
			});
			row.challenge = replay;
			// A true positive is accepted when the invariant breaks only after the
			// merge. A control is accepted when the same invariant remains green on
			// the corrected merged tree; replay calls that state "unvalidated"
			// because there is no longer a failure to validate.
			const challengeAccepted =
				item.expect === "block"
					? replay.status === "reproduced"
					: replay.status === "unvalidated" &&
						replay.merged?.exitCode === 0 &&
						replay.merged?.timedOut !== true;
			row.challengeAccepted = challengeAccepted;
			writeFileSync(join(dir, "validation.json"), JSON.stringify(row, null, 2));
			if (!challengeAccepted) failures++;
			console.log(
				`${item.id}: ${replay.status}${challengeAccepted ? "" : ` — ${replay.reason ?? "unexpected challenge outcome"}`}`,
			);
			rows.push(row);
		}
		writeFileSync(join(outDir, "summary.json"), JSON.stringify(rows, null, 2));
		if (failures) {
			console.log(`\n${failures} case(s) failed validation`);
			process.exit(1);
		}
		console.log("\nAll cases validated.");
		return;
	}

	if (!ARMS.includes(arm)) throw new Error(`unknown arm: ${arm}`);

	if (arm === "git-only") {
		const rows: RepeatRow[] = [];
		for (const item of selected) rows.push(await runGitOnly(item));
		mkdirSync(join(outDir, arm), { recursive: true });
		writeFileSync(
			join(outDir, arm, "summary.json"),
			JSON.stringify(rows, null, 2),
		);
		const summary = summarize(rows);
		writeFileSync(
			join(outDir, arm, "aggregate.json"),
			JSON.stringify(summary, null, 2),
		);
		console.log(JSON.stringify(summary, null, 2));
		return;
	}

	if (arm === "deterministic-gate") {
		const repeats = Number(arg("--repeats") ?? 1);
		const snapshot = readRepoSnapshot(repo);
		const baselineDir = materialize(repo, snapshot.files, []);
		const baselineResult = await runSuiteIn(baselineDir);
		rmSync(baselineDir, { recursive: true, force: true });
		const baseline = new Set(baselineResult.failures);
		console.log(
			`baseline failing files: ${[...baseline].join(", ") || "(none)"}\n`,
		);

		const rows: RepeatRow[] = [];
		for (const item of selected) {
			const merged = applyEdits(snapshot.files, item.edits);
			const changed = item.edits.map((edit) => edit.file);
			const gate = await runDeterministicGate(repo, merged, changed, baseline);
			const outcome = gate.pass ? "land" : "block";
			for (let repeat = 1; repeat <= repeats; repeat++) {
				rows.push({
					case: item.id,
					kind: item.kind,
					expect: item.expect,
					repeat,
					outcome,
					detected: outcome === "block",
					blockedBy: gate.pass ? "none" : "deterministic-gate",
					challengeStatuses: gate.newFailures,
				});
			}
			console.log(
				`${item.id}: ${outcome}${gate.newFailures.length ? ` — ${gate.newFailures.join(", ")}` : ""}`,
			);
		}
		mkdirSync(join(outDir, arm), { recursive: true });
		writeFileSync(
			join(outDir, arm, "summary.json"),
			JSON.stringify(rows, null, 2),
		);
		const summary = summarize(rows);
		writeFileSync(
			join(outDir, arm, "aggregate.json"),
			JSON.stringify(summary, null, 2),
		);
		console.log(JSON.stringify(summary, null, 2));
		return;
	}

	const repeats = Number(arg("--repeats") ?? 3);
	const concurrency = Number(arg("--concurrency") ?? 2);
	const effort = (arg("--effort") ?? "high") as SavantReasoningEffort;
	const maxTokens = Number(arg("--max-tokens") ?? 16_384);
	const timeoutMs = Number(arg("--timeout") ?? 600_000);
	const snapshot = readRepoSnapshot(repo);

	const tasks: { item: Case; repeat: number }[] = [];
	for (const item of selected) {
		for (let repeat = 1; repeat <= repeats; repeat++)
			tasks.push({ item, repeat });
	}

	const rows: RepeatRow[] = [];
	await pool(tasks, concurrency, async ({ item, repeat }) => {
		const merged = applyEdits(snapshot.files, item.edits);
		const diff = buildDiff(snapshot.files, merged);
		const dir = join(outDir, arm, item.id);
		mkdirSync(dir, { recursive: true });
		const rowPath = join(dir, `r${repeat}.json`);
		// A killed harness must not force re-sampling completed repeats: resume
		// reuses every recorded row and only runs the missing ones.
		if (flag("--resume") && existsSync(rowPath)) {
			const recorded = JSON.parse(readFileSync(rowPath, "utf8")) as {
				row?: RepeatRow;
			};
			if (recorded.row) {
				rows.push(recorded.row);
				console.log(`${item.id} r${repeat}: resumed ${recorded.row.outcome}`);
				return;
			}
		}
		try {
			const result = await runReviewArm({
				arm,
				item,
				trunk: snapshot.files,
				merged,
				diff,
				effort,
				maxTokens,
				timeoutMs,
				repeat,
			});
			rows.push(result.row);
			writeFileSync(
				join(dir, `r${repeat}.json`),
				JSON.stringify(
					{ row: result.row, review: result.review, replays: result.replays },
					null,
					2,
				),
			);
			console.log(
				`${item.id} r${repeat}: ${result.row.outcome} (${result.row.blockedBy}) ` +
					`verdict=${result.row.verdict} cites=${result.row.citationChecks} ` +
					`tokens=${result.row.usage?.totalTokens ?? 0} latency=${result.row.latencyMs ?? 0}ms`,
			);
		} catch (error) {
			const row: RepeatRow = {
				case: item.id,
				kind: item.kind,
				expect: item.expect,
				repeat,
				outcome: "error",
				detected: false,
				error: (error as Error)?.message ?? String(error),
			};
			rows.push(row);
			writeFileSync(
				join(dir, `r${repeat}.json`),
				JSON.stringify({ row }, null, 2),
			);
			console.log(`${item.id} r${repeat}: error — ${row.error}`);
		}
	});

	// Resume builds the arm aggregate from every recorded row on disk, not only
	// the repeats selected by this invocation.
	if (flag("--resume")) {
		const armDir = join(outDir, arm);
		const seen = new Set(rows.map((row) => `${row.case}#${row.repeat}`));
		if (existsSync(armDir)) {
			for (const entry of readdirSync(armDir)) {
				const caseDir = join(armDir, entry);
				if (!statSync(caseDir).isDirectory()) continue;
				for (const file of readdirSync(caseDir)) {
					const match = file.match(/^r(\d+)\.json$/);
					if (!match) continue;
					const key = `${entry}#${match[1]}`;
					if (seen.has(key)) continue;
					const parsed = JSON.parse(
						readFileSync(join(caseDir, file), "utf8"),
					) as {
						row?: RepeatRow;
					};
					if (parsed.row) {
						rows.push(parsed.row);
						seen.add(key);
					}
				}
			}
		}
	}

	rows.sort((a, b) => a.case.localeCompare(b.case) || a.repeat - b.repeat);
	writeFileSync(
		join(outDir, arm, "summary.json"),
		JSON.stringify(
			rows.map((row) => ({ ...row, ...({} as Record<string, never>) })),
			null,
			2,
		),
	);
	const summary = summarize(rows);
	writeFileSync(
		join(outDir, arm, "aggregate.json"),
		JSON.stringify(summary, null, 2),
	);
	console.log(JSON.stringify(summary, null, 2));
}

main().catch((error) => {
	console.error(error);
	process.exit(1);
});
