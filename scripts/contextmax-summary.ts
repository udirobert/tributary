/**
 * Compact per-arm summary of a measured ContextMax run, for terminal demos.
 *
 * Usage:
 *   npx tsx scripts/contextmax-summary.ts eval_results/contextmax/runs/<id>
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

interface Aggregate {
	cases: { expect: string; blocks: number; repeats: number }[];
	detectedTruePositives: number;
	falseBlocks: number;
	reproducedChallenges: number;
}

const LABELS: Record<string, string> = {
	"git-only": "git merge",
	"deterministic-gate": "repo test suite",
	"retrieval-small-context": "bounded retrieval",
	"retrieval-symbol-context": "bounded retrieval (caller-aware)",
	"whole-repo-no-challenge": "savant (verdict only)",
	"whole-repo-savant": "savant (validated)",
};

const run = process.argv[2];
if (!run) throw new Error("usage: contextmax-summary.ts <run dir>");
const dir = resolve(process.cwd(), run);

const rows: { label: string; tp: string; tpTotal: string; fb: string }[] = [];
for (const [arm, label] of Object.entries(LABELS)) {
	const path = join(dir, arm, "aggregate.json");
	if (!existsSync(path)) continue;
	const data = JSON.parse(readFileSync(path, "utf8")) as Aggregate;
	const tps = data.cases.filter((c) => c.expect === "block");
	const controls = data.cases.filter((c) => c.expect === "land");
	const tpFound = tps.filter((c) => c.blocks >= 2 && c.repeats >= 2).length;
	const fbArms = controls.filter((c) => c.blocks > 0).length;
	rows.push({
		label,
		tp: String(tpFound),
		tpTotal: String(tps.length),
		fb: `${fbArms} / ${controls.length}`,
	});
}

const width = Math.max(...rows.map((r) => r.label.length));
console.log(`${"arm".padEnd(width)}  true positives  false blocks`);
for (const row of rows) {
	console.log(
		`${row.label.padEnd(width)}  ${`${row.tp} / ${row.tpTotal}`.padStart(14)}  ${row.fb.padStart(12)}`,
	);
}
