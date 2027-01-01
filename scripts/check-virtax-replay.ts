import { readFileSync } from "node:fs";
import { checkReplay, type ReplayReport } from "./virtax-replay-evidence";

try {
	if (process.argv.length !== 3)
		throw new Error("usage: npm run check:virtax-replay -- <report.json>");
	const report: ReplayReport = JSON.parse(
		readFileSync(process.argv[2], "utf8"),
	);
	checkReplay(report);
	console.table(
		report.attempts.map((r) => ({
			round: r.round,
			tree: r.role,
			default: r.response!.pageSize,
			cap: r.response!.cap,
			http: r.response!.status,
			exit: r.verifyExit,
			worker: r.worker,
			ms: r.durationMs,
		})),
	);
	console.log(`Trunk after A and rejected B: ${report.tips.afterA!.head}`);
	console.log(`Repaired trunk: ${report.tips.afterRepair!.head}`);
	console.log(
		"Report consistent: only A+B failed DEFAULT_PAGE_ACCEPTED in both rounds.",
	);
	console.log(
		"Consistency check passed; authenticity rests on git history and the upstream anchors in docs/VIRTAX_JUDGES.md.",
	);
} catch (error) {
	console.error("Inconclusive:", (error as Error).message);
	process.exitCode = 1;
}
