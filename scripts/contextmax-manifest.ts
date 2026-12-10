/**
 * Build a self-describing manifest for a measured ContextMax run directory.
 *
 * Usage:
 *   npx tsx scripts/contextmax-manifest.ts --run eval_results/contextmax/runs/<id>
 *
 * The manifest pins every input a reader needs to judge the numbers:
 * the tributary commit, the corpus commit and hashes, and per-arm model /
 * prompt / tree hashes taken from the recorded rows themselves.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
	existsSync,
	readdirSync,
	readFileSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

function arg(name: string): string | undefined {
	const index = process.argv.indexOf(name);
	return index === -1 ? undefined : process.argv[index + 1];
}

function sha256(file: string): string {
	return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function sh(cwd: string, ...args: string[]): string {
	return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function walk(dir: string): string[] {
	const out: string[] = [];
	for (const name of readdirSync(dir)) {
		const full = join(dir, name);
		out.push(...(statSync(full).isDirectory() ? walk(full) : [full]));
	}
	return out.sort();
}

interface RowLike {
	case: string;
	kind: string;
	expect: string;
	outcome: string;
	reproduced?: boolean;
	citationValid?: boolean;
	usage?: { totalTokens?: number };
	latencyMs?: number;
	promptSha256?: string;
	treeSha256?: string;
	treeFiles?: number;
	treeTokens?: number;
	review?: { model?: string };
}

function summarizeArm(rows: RowLike[]) {
	const byCase = new Map<string, RowLike[]>();
	for (const row of rows) {
		const list = byCase.get(row.case) ?? [];
		list.push(row);
		byCase.set(row.case, list);
	}
	const cases = [...byCase.entries()]
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([id, list]) => {
			const blocks = list.filter((row) => row.outcome === "block").length;
			const latencies = list
				.map((row) => row.latencyMs ?? 0)
				.sort((a, b) => a - b);
			return {
				id,
				kind: list[0].kind,
				expect: list[0].expect,
				repeats: list.length,
				blocks,
				detectionRate: list.length ? blocks / list.length : 0,
				reproduced: list.filter((row) => row.reproduced).length,
				validCitationRuns: list.filter((row) => row.citationValid).length,
				medianLatencyMs: latencies[Math.floor(latencies.length / 2)] ?? 0,
				totalTokens: list.reduce(
					(sum, row) => sum + (row.usage?.totalTokens ?? 0),
					0,
				),
			};
		});
	const truePositives = cases.filter((c) => c.expect === "block");
	const controls = cases.filter((c) => c.expect === "land");
	return {
		models: [...new Set(rows.map((row) => row.review?.model).filter(Boolean))],
		promptSha256: [
			...new Set(rows.map((row) => row.promptSha256).filter(Boolean)),
		],
		treeSha256: [...new Set(rows.map((row) => row.treeSha256).filter(Boolean))],
		treeFiles: rows[0]?.treeFiles,
		treeTokens: rows[0]?.treeTokens,
		rows: rows.length,
		cases,
		detectedTruePositives: truePositives.filter((c) => c.blocks >= 2).length,
		falseBlocks: controls.filter((c) => c.blocks > 0).length,
		reproducedChallenges: rows.filter((row) => row.reproduced).length,
		totalTokens: rows.reduce(
			(sum, row) => sum + (row.usage?.totalTokens ?? 0),
			0,
		),
	};
}

/** Prefer the per-repeat records (they carry the review model); fall back to summary.json. */
function armRows(dir: string): RowLike[] | null {
	const caseDirs = readdirSync(dir).filter((name) =>
		statSync(join(dir, name)).isDirectory(),
	);
	if (caseDirs.length) {
		const rows: RowLike[] = [];
		for (const caseName of caseDirs.sort()) {
			for (const file of readdirSync(join(dir, caseName)).sort()) {
				if (!/^r\d+\.json$/.test(file)) continue;
				const doc = JSON.parse(
					readFileSync(join(dir, caseName, file), "utf8"),
				) as {
					row?: RowLike;
					review?: { model?: string };
				};
				if (doc?.row) {
					rows.push({
						...doc.row,
						review: doc.review ? { model: doc.review.model } : doc.row.review,
					});
				}
			}
		}
		if (rows.length) return rows;
	}
	const summaryPath = join(dir, "summary.json");
	if (!existsSync(summaryPath)) return null;
	const rows = JSON.parse(readFileSync(summaryPath, "utf8")) as RowLike[];
	return Array.isArray(rows) && rows.length ? rows : null;
}

function main() {
	const run = arg("--run");
	if (!run) throw new Error("usage: --run <evidence dir>");
	const runDir = resolve(process.cwd(), run);
	if (!existsSync(runDir)) throw new Error(`no run dir: ${runDir}`);

	const corpusDir = arg("--repo") ?? "/tmp/hono-target";
	const challengesDir = resolve(process.cwd(), "eval/contextmax/challenges");
	const paramsPath = join(runDir, "params.json");
	const invocation = existsSync(paramsPath)
		? (JSON.parse(readFileSync(paramsPath, "utf8")) as {
				corpus?: { casesPath?: string };
			})
		: undefined;
	const casesPath =
		invocation?.corpus?.casesPath ?? "eval/contextmax/cases.yaml";

	const arms: Record<string, unknown> = {};
	for (const name of readdirSync(runDir).sort()) {
		const armDir = join(runDir, name);
		if (!statSync(armDir).isDirectory()) continue;
		const rows = armRows(armDir);
		if (rows) arms[name] = summarizeArm(rows);
	}

	const manifest = {
		generatedAt: new Date().toISOString(),
		run: run,
		tributary: {
			commit: sh(process.cwd(), "rev-parse", "HEAD"),
			branch: sh(process.cwd(), "rev-parse", "--abbrev-ref", "HEAD"),
			dirty: sh(process.cwd(), "status", "--porcelain").length > 0,
			node: process.version,
			platform: `${process.platform}/${process.arch}`,
		},
		corpus: {
			path: corpusDir,
			commit: sh(corpusDir, "rev-parse", "HEAD"),
			casesYamlSha256: sha256(resolve(process.cwd(), casesPath)),
			challenges: Object.fromEntries(
				walk(challengesDir).map((file) => [
					file.slice(challengesDir.length + 1),
					sha256(file),
				]),
			),
		},
		invocation,
		arms,
	};

	const outPath = join(runDir, "manifest.json");
	writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n");
	console.log(`wrote ${outPath}`);
	console.log(
		`arms: ${Object.keys(arms).join(", ") || "(none)"} | corpus ${manifest.corpus.commit}`,
	);

	const tablePath = join(runDir, "table.md");
	writeFileSync(tablePath, buildTable(arms));
	console.log(`wrote ${tablePath}`);
}

interface ArmSummary {
	rows: number;
	cases: {
		id: string;
		expect: string;
		repeats: number;
		blocks: number;
		reproduced: number;
		validCitationRuns: number;
		medianLatencyMs: number;
	}[];
	detectedTruePositives: number;
	falseBlocks: number;
	reproducedChallenges: number;
}

function buildTable(arms: Record<string, unknown>): string {
	const armNames = Object.keys(arms);
	const caseIds = [
		...new Set(
			armNames.flatMap((name) =>
				(arms[name] as ArmSummary).cases.map((c) => c.id),
			),
		),
	].sort();
	const lines = [
		"# ContextMax measured results",
		"",
		"Blocks per case (a true positive needs blocks >= 2 of 3 to count as detected; any control block is a false block).",
		"",
		`| case | expect | ${armNames.join(" | ")} |`,
		`| --- | --- | ${armNames.map(() => "---").join(" | ")} |`,
	];
	for (const id of caseIds) {
		const cells = armNames.map((name) => {
			const summary = arms[name] as ArmSummary;
			const row = summary.cases.find((c) => c.id === id);
			return row ? `${row.blocks}/${row.repeats}` : "—";
		});
		const expect =
			(arms[armNames[0]] as ArmSummary)?.cases.find((c) => c.id === id)
				?.expect ?? "?";
		lines.push(`| ${id} | ${expect} | ${cells.join(" | ")} |`);
	}
	lines.push("");
	lines.push(
		`| arm | detected TPs (>=2/3) | false blocks | reproduced challenges | rows |`,
	);
	lines.push(`| --- | --- | --- | --- | --- |`);
	for (const name of armNames) {
		const summary = arms[name] as ArmSummary;
		lines.push(
			`| ${name} | ${summary.detectedTruePositives} | ${summary.falseBlocks} | ${summary.reproducedChallenges} | ${summary.rows} |`,
		);
	}
	lines.push("");
	return lines.join("\n");
}

main();
