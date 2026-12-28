import { readFileSync } from "node:fs";
import {
	checkStatefulHistoryRepair,
	type StatefulHistoryRepairReport,
} from "./virtax-stateful-history-evidence";

const path = process.argv[2];
if (!path) {
	console.error(
		"usage: tsx scripts/check-virtax-stateful-history.ts <report.json>",
	);
	process.exit(2);
}
const report = JSON.parse(
	readFileSync(path, "utf8"),
) as StatefulHistoryRepairReport;
checkStatefulHistoryRepair(report);
console.log(`Stateful history repair evidence accepted: ${path}`);
