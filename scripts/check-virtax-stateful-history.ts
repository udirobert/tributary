import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
	checkStatefulHistoryRepair,
	type StatefulHistoryRepairReport,
} from "./virtax-stateful-history-evidence";

const path = process.argv[2];
if (!path) {
	console.error(
		"usage: tsx scripts/check-virtax-stateful-history.ts <report.json> [cases.yaml]",
	);
	process.exit(2);
}
const report = JSON.parse(
	readFileSync(path, "utf8"),
) as StatefulHistoryRepairReport;
const corpusPath =
	process.argv[3] ?? "eval/contextmax/cases-history-lambda.yaml";
const corpusSha256 = createHash("sha256")
	.update(readFileSync(corpusPath))
	.digest("hex");
checkStatefulHistoryRepair(report, corpusSha256);
console.log(`Stateful history repair evidence accepted: ${path}`);
console.log(
	"Consistency check passed; authenticity rests on git history and the upstream anchors in docs/VIRTAX_JUDGES.md.",
);
