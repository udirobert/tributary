import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
	challengeCommand,
	checkStatefulHistoryRepair,
	expectedMismatches,
	lambdaEdgePath,
	statefulHistorySchema,
	targetCommit,
	type ChallengeObservation,
	type GateRow,
	type ProbePair,
	type StatefulHistoryRepairReport,
} from "./virtax-stateful-history-evidence";
import {
	continuityProbeSourceSha256,
	controlledEgress,
	type ProbeState,
} from "./virtax-stateful-repair-evidence";

const baseTree = "a".repeat(64);
const failureTree = "b".repeat(64);
const repairTree = "c".repeat(64);
const runtimePoint = "pnt_runtime";
const runtimeDisk = "dsk_runtimebase";

function probe(counter: number, nowMs: number): ProbeState {
	return {
		pid: 42,
		token: "memory-probe-1000-0123456789abcdef",
		startedAtMs: 1_000,
		counter,
		nowMs,
	};
}

function pair(firstCounter: number, firstNow: number): ProbePair {
	return {
		first: probe(firstCounter, firstNow),
		second: probe(firstCounter + 3, firstNow + 300),
	};
}

function observation(exit: number, failing: boolean): ChallengeObservation {
	return {
		command: challengeCommand,
		exit,
		durationMs: 400,
		stdout: failing
			? ""
			: "aws-lambda and lambda-edge agree on all probed content types\n",
		stderr: failing
			? expectedMismatches
					.map(
						(type) =>
							`FAIL ${type}: aws-lambda says binary, lambda-edge says text`,
					)
					.join("\n") + "\n"
			: "",
		mismatches: failing ? [...expectedMismatches] : [],
		agreement: !failing,
	};
}

function gateRow(
	role: GateRow["role"],
	tree: string,
	machine: string,
	disk: string,
	exit: number,
	failing: boolean,
): GateRow {
	return {
		role,
		treeHash: tree,
		provider: "virtax",
		point: runtimePoint,
		baseDisk: runtimeDisk,
		machine,
		disk,
		observedDisk: disk,
		worker: "worker-0",
		cpus: 1,
		memoryMiB: 1024,
		networkDevices: 0,
		bundle: "d".repeat(64),
		source: "challenge",
		candidateConfig: "absent",
		cleaned: true,
		machineGone: true,
		bootDiskGone: true,
		exit,
		durationMs: 1_500,
		verifyExit: exit,
		verifyMs: 400,
		observation: observation(exit, failing),
	};
}

function valid(): StatefulHistoryRepairReport {
	const regressionCommit = "3".repeat(40);
	const repairCommit = "2".repeat(40);
	const repairContent = `if (/^application\\/vnd\\.(?:apple\\.installer|mozilla\\.xul)\\+xml\\s*(?:;|$)/i.test(contentType)) {\n  return true\n}\n`;
	return {
		schema: statefulHistorySchema,
		generatedAt: new Date().toISOString(),
		revision: "f".repeat(40),
		hono: targetCommit,
		targetCommit,
		corpusSha256: "e".repeat(64),
		caseId: "cm-12-adapter-parity",
		repairCaseId: "cm-13-adapter-parity-sync",
		runtime: {
			point: runtimePoint,
			baseDisk: runtimeDisk,
			worker: "worker-0",
			cpus: 8,
			memoryBytes: 32 * 1024 ** 3,
		},
		base: gateRow("base", baseTree, "mch_base", "dsk_basecopy", 0, false),
		failure: gateRow(
			"regression",
			failureTree,
			"mch_failure",
			"dsk_failurecopy",
			1,
			true,
		),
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
			reproduction: observation(1, true),
			repairRun: observation(0, false),
			repairExtraction: {
				path: lambdaEdgePath,
				content: repairContent,
				sha256: createHash("sha256").update(repairContent).digest("hex"),
			},
			repairedTreeHash: repairTree,
		},
		pristineRepair: gateRow(
			"repair",
			repairTree,
			"mch_pristine",
			"dsk_pristinecopy",
			0,
			false,
		),
		tips: {
			base: { head: "1".repeat(40), treeHash: baseTree },
			afterRegression: { head: "1".repeat(40), treeHash: baseTree },
			afterRepair: { head: repairCommit, treeHash: repairTree },
		},
		branches: {
			regression: { from: "1".repeat(40), commit: regressionCommit },
			repair: { from: regressionCommit, commit: repairCommit },
		},
		merges: { regression: "failed", repair: "merged" },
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

async function main() {
	const report = valid();
	checkStatefulHistoryRepair(report, "e".repeat(64));
	checkStatefulHistoryRepair(JSON.parse(JSON.stringify(report)));
	assert.throws(
		() => checkStatefulHistoryRepair(structuredClone(report), "0".repeat(64)),
		assert.AssertionError,
		"corpus hash mismatch",
	);

	const mutations: Record<string, (r: StatefulHistoryRepairReport) => void> = {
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
		"failure machine had a NIC": (r) => {
			r.failure.networkDevices = 1;
		},
		"captured point had a NIC": (r) => {
			r.capture.networkDevices = 1;
		},
		"fork booted with a NIC": (r) => {
			r.fork.networkDevicesAtBoot = 1;
		},
		"capture belongs elsewhere": (r) => {
			r.capture.ofMachine = "mch_other";
		},
		"fork came from runtime point": (r) => {
			r.fork.point = runtimePoint;
		},
		"port 80 escaped": (r) => {
			r.fork.egress.afterWake.tcp80 = "open";
		},
		"wrong historical failure": (r) => {
			r.fork.reproduction.mismatches = [];
		},
		"repair only in dirty fork": (r) => {
			r.pristineRepair.exit = 1;
			r.pristineRepair.verifyExit = 1;
		},
		"extracted repair mismatch": (r) => {
			r.fork.repairExtraction.sha256 = "9".repeat(64);
		},
		"repair tree equals failure tree": (r) => {
			r.fork.repairedTreeHash = r.failure.treeHash;
		},
		"regression rollback lost": (r) => {
			r.tips.afterRegression = r.tips.afterRepair;
		},
		"repair lost regression ancestry": (r) => {
			r.branches.repair!.from = r.tips.base!.head;
		},
		"base row not trunk tree": (r) => {
			r.base.treeHash = failureTree;
		},
		"machine leaked": (r) => {
			r.cleanup.forkMachineGone = false;
		},
	};
	for (const [name, mutate] of Object.entries(mutations)) {
		const copy = structuredClone(report);
		mutate(copy);
		assert.throws(
			() => checkStatefulHistoryRepair(copy),
			assert.AssertionError,
			name,
		);
	}
	console.log(
		"Offline stateful-history evidence checker passed valid and tamper cases.",
	);
}

main().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
