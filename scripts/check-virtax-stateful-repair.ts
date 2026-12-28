import { readFileSync } from "node:fs";
import {
	checkStatefulRepair,
	type StatefulRepairReport,
} from "./virtax-stateful-repair-evidence";

const path = process.argv[2];
if (!path) {
	console.error(
		"usage: tsx scripts/check-virtax-stateful-repair.ts <report.json>",
	);
	process.exit(2);
}
const report = JSON.parse(readFileSync(path, "utf8")) as StatefulRepairReport;
checkStatefulRepair(report);
console.log(`Stateful repair evidence accepted: ${path}`);
