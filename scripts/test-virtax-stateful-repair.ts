import assert from "node:assert/strict";
import { HONO_TARGET_COMMIT } from "./hono-target";
import {
	checkStatefulRepair,
	controlledEgress,
	continuityProbeSourceSha256,
	statefulRepairSchema,
	type ProbeState,
	type StatefulRepairReport,
} from "./virtax-stateful-repair-evidence";
import { fixture, testPath, treeHash } from "./virtax-replay-fixture";
import { command, type Attempt } from "./virtax-replay-evidence";

function probe(counter: number, nowMs: number): ProbeState {
	return {
		pid: 42,
		token: "memory-probe-1000-0123456789abcdef",
		startedAtMs: 1_000,
		counter,
		nowMs,
	};
}

function pair(
	firstCounter: number,
	firstNow: number,
): {
	first: ProbeState;
	second: ProbeState;
} {
	return {
		first: probe(firstCounter, firstNow),
		second: probe(firstCounter + 3, firstNow + 300),
	};
}

const combinedRun = {
	command,
	exit: 1,
	verifyExit: 1,
	durationMs: 1_500,
	verifyMs: 250,
	testTimedOut: false,
	skipped: false,
	passed: 16,
	failed: 1,
	namedFailure: true,
	response: { pageSize: 40, cap: 30, status: 400, count: 0, excess: 400 },
};
const repairRun = {
	...combinedRun,
	exit: 0,
	verifyExit: 0,
	passed: 17,
	failed: 0,
	namedFailure: false,
	response: { pageSize: 40, cap: 40, status: 200, count: 40, excess: 400 },
};

function pristine(tree: string): Attempt {
	return {
		round: "serial",
		role: "repair",
		treeHash: tree,
		testHash: treeHash({ [testPath]: fixture[testPath] }),
		provider: "virtax",
		point: "pnt_runtime",
		baseDisk: "dsk_runtimebase",
		machine: "mch_pristine",
		disk: "dsk_pristinecopy",
		observedDisk: "dsk_pristinecopy",
		worker: "worker-0",
		cpus: 1,
		memoryMiB: 1024,
		networkDevices: 0,
		bundle: "c".repeat(64),
		source: "operator",
		candidateConfig: "absent",
		cleaned: true,
		machineGone: true,
		bootDiskGone: true,
		ok: true,
		exit: 0,
		durationMs: 1_200,
		timedOut: false,
		skipped: false,
		command,
		verifyExit: 0,
		verifyMs: 210,
		response: { pageSize: 40, cap: 40, status: 200, count: 40, excess: 400 },
		testTimedOut: false,
		passed: 17,
		failed: 0,
		namedFailure: false,
	};
}

function valid(): StatefulRepairReport {
	const repairTree = "e".repeat(64);
	return {
		schema: statefulRepairSchema,
		generatedAt: new Date().toISOString(),
		revision: "f".repeat(40),
		hono: HONO_TARGET_COMMIT,
		fixtureHash: treeHash(fixture),
		runtime: {
			point: "pnt_runtime",
			baseDisk: "dsk_runtimebase",
			worker: "worker-0",
			cpus: 8,
			memoryBytes: 32 * 1024 ** 3,
		},
		failure: {
			...combinedRun,
			machine: "mch_failure",
			disk: "dsk_failurecopy",
			observedDisk: "dsk_failurecopy",
			worker: "worker-0",
			cpus: 1,
			memoryMiB: 1024,
			networkDevices: 0,
			treeHash: "b".repeat(64),
			testHash: treeHash({ [testPath]: fixture[testPath] }),
			bundle: "d".repeat(64),
		},
		capture: {
			point: "pnt_failurecapture",
			ofMachine: "mch_failure",
			bootDisk: "dsk_captureboot",
			networkDevices: 0,
			ready: true,
			doubtful: false,
			failed: false,
		},
		continuity: {
			probeSourceSha256: continuityProbeSourceSha256,
			beforeCapture: pair(10, 2_000),
			cloneResume: pair(14, 3_000),
			afterWake: pair(20, 5_000),
			hibernatedPhase: "hibernated",
			wakePhase: "running",
		},
		fork: {
			machine: "mch_fork",
			disk: "dsk_forkcopy",
			observedDisk: "dsk_forkcopy",
			point: "pnt_failurecapture",
			baseDisk: "dsk_captureboot",
			worker: "worker-0",
			cpus: 1,
			memoryMiB: 1024,
			networkDevicesAtBoot: 0,
			networkDevices: 1,
			egress: {
				network: "net_repair",
				net: "net0",
				declared: controlledEgress,
				readback: controlledEgress,
				beforeWake: { tcp443: "open", tcp80: "closed-or-filtered" },
				afterWake: { tcp443: "open", tcp80: "closed-or-filtered" },
			},
			reproduction: combinedRun,
			repairRun,
			repairExtraction: {
				path: "tributary-example/limits.ts",
				content: "export const cap = 40\n",
				sha256: "9".repeat(64),
			},
			repairedTreeHash: repairTree,
		},
		pristineRepair: pristine(repairTree),
		tips: {
			base: { head: "1".repeat(40), treeHash: "6".repeat(64) },
			afterA: { head: "2".repeat(40), treeHash: "7".repeat(64) },
			afterB: { head: "2".repeat(40), treeHash: "7".repeat(64) },
			afterRepair: { head: "3".repeat(40), treeHash: repairTree },
		},
		branches: {
			a: { from: "1".repeat(40), commit: "4".repeat(40) },
			b: { from: "1".repeat(40), commit: "5".repeat(40) },
			repair: { from: "5".repeat(40), commit: "6".repeat(40) },
		},
		merges: { a: "merged", combined: "failed", repair: "merged" },
		cleanup: {
			failureMachineGone: true,
			failureBootDiskGone: true,
			forkMachineGone: true,
			forkBootDiskGone: true,
			capturePointGone: true,
			networkGone: true,
		},
		pointReady: true,
		baseDiskReady: true,
	};
}

// Keep the fixture and checker honest about the exact repaired file bytes.
import { createHash } from "node:crypto";
function fixExtraction(report: StatefulRepairReport) {
	report.fork.repairExtraction.sha256 = createHash("sha256")
		.update(report.fork.repairExtraction.content)
		.digest("hex");
}

async function main() {
	const report = valid();
	fixExtraction(report);
	checkStatefulRepair(report);
	checkStatefulRepair(JSON.parse(JSON.stringify(report)));

	const mutations: Record<string, (r: StatefulRepairReport) => void> = {
		"clone restarted process": (r) => {
			r.continuity.cloneResume.first.token =
				"memory-probe-2000-fedcba9876543210";
		},
		"counter did not advance": (r) => {
			r.continuity.afterWake.second.counter =
				r.continuity.afterWake.first.counter;
		},
		"counter rolled back across capture": (r) => {
			r.continuity.cloneResume.first.counter =
				r.continuity.beforeCapture.second.counter - 1;
		},
		"wake phase missing": (r) => {
			r.continuity.wakePhase = "stopped";
		},
		"failure machine had a NIC": (r) => {
			r.failure.networkDevices = 1;
		},
		"captured point had a NIC": (r) => {
			r.capture.networkDevices = 1;
		},
		"fork booted with a NIC": (r) => {
			r.fork.networkDevicesAtBoot = 1;
		},
		"clone had no controlled network": (r) => {
			r.fork.networkDevices = 0;
		},
		"port 80 escaped": (r) => {
			r.fork.egress.afterWake.tcp80 = "open";
		},
		"egress readback drifted": (r) => {
			r.fork.egress.readback = true;
		},
		"capture belongs elsewhere": (r) => {
			r.capture.ofMachine = "mch_other";
		},
		"fork came from runtime point": (r) => {
			r.fork.point = "pnt_runtime";
		},
		"wrong failure": (r) => {
			r.fork.reproduction.namedFailure = false;
		},
		"repair only in dirty fork": (r) => {
			r.pristineRepair.exit = 1;
			r.pristineRepair.verifyExit = 1;
			r.pristineRepair.ok = false;
		},
		"extracted repair mismatch": (r) => {
			r.fork.repairExtraction.content = "export const cap = 41\n";
		},
		"fork tree not pristine tree": (r) => {
			r.fork.repairedTreeHash = "8".repeat(64);
		},
		"rollback lost": (r) => {
			r.tips.afterB = r.tips.base;
		},
		"repair dropped B ancestry": (r) => {
			r.branches.repair!.from = r.tips.afterA!.head;
		},
		"repair fast-forwarded over trunk": (r) => {
			r.tips.afterRepair!.head = r.branches.repair!.commit;
		},
		"original leaked": (r) => {
			r.cleanup.failureMachineGone = false;
		},
		"fork disk leaked": (r) => {
			r.cleanup.forkBootDiskGone = false;
		},
		"capture point leaked": (r) => {
			r.cleanup.capturePointGone = false;
		},
	};
	for (const [name, mutate] of Object.entries(mutations)) {
		const copy = structuredClone(report);
		mutate(copy);
		assert.throws(() => checkStatefulRepair(copy), assert.AssertionError, name);
	}
	console.log(
		"Offline stateful-repair evidence checker passed valid and tamper cases.",
	);
}

main().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
