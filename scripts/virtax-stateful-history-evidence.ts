import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
	checkProbePair,
	continuityProbeSourceSha256,
	controlledEgress,
	type ProbePair,
} from "./virtax-stateful-repair-evidence";

export const statefulHistorySchema =
	"tributary.virtax-stateful-history-repair/v1";
export const challengeCommand = "node --experimental-vm-modules challenge.mjs";
export const expectedMismatches = [
	"application/vnd.apple.installer+xml",
	"application/vnd.apple.installer+xml; charset=UTF-8",
	"application/vnd.mozilla.xul+xml",
];
export const targetCommit = "52febbcc30bc509d5e4987577e63906fe08fc471";
export const awsLambdaPath = "src/adapter/aws-lambda/handler.ts";
export const lambdaEdgePath = "src/adapter/lambda-edge/handler.ts";

export interface ChallengeObservation {
	command: string;
	exit: number;
	durationMs: number;
	stdout: string;
	stderr: string;
	mismatches: string[];
	agreement: boolean;
}

export interface GateRow {
	role: "base" | "regression" | "repair";
	treeHash: string;
	provider: string;
	point?: string;
	baseDisk?: string;
	machine?: string;
	disk?: string;
	observedDisk?: string;
	worker?: string;
	cpus: number;
	memoryMiB: number;
	networkDevices: number | null;
	bundle?: string;
	source?: string;
	candidateConfig?: string;
	cleaned: boolean;
	machineGone: boolean;
	bootDiskGone: boolean;
	exit: number;
	durationMs: number;
	verifyExit?: number;
	verifyMs?: number;
	observation: ChallengeObservation;
}

export interface StatefulHistoryRepairReport {
	schema: typeof statefulHistorySchema;
	generatedAt: string;
	revision: string;
	hono: string;
	targetCommit: string;
	corpusSha256: string;
	caseId: "cm-12-adapter-parity";
	repairCaseId: "cm-13-adapter-parity-sync";
	runtime: {
		point: string;
		baseDisk: string;
		worker: string;
		cpus: number;
		memoryBytes: number;
	};
	base: GateRow;
	failure: GateRow;
	capture: {
		point: string;
		ofMachine: string;
		bootDisk: string;
		ready: boolean;
		doubtful: boolean;
		failed: boolean;
	};
	continuity: {
		probeSourceSha256: string;
		beforeCapture: ProbePair;
		cloneResume: ProbePair;
		afterWake: ProbePair;
		hibernatedPhase: string;
		wakePhase: string;
	};
	fork: {
		machine: string;
		disk: string;
		observedDisk: string;
		point: string;
		baseDisk: string;
		worker: string;
		cpus: number;
		memoryMiB: number;
		networkDevices: number;
		egress: {
			network: string;
			net: string;
			declared: unknown;
			readback: unknown;
			beforeWake: { tcp443: string; tcp80: string };
			afterWake: { tcp443: string; tcp80: string };
		};
		reproduction: ChallengeObservation;
		repairRun: ChallengeObservation;
		repairExtraction: {
			path: string;
			content: string;
			sha256: string;
		};
		repairedTreeHash: string;
	};
	pristineRepair: GateRow;
	tips: Partial<
		Record<
			"base" | "afterRegression" | "afterRepair",
			{ head: string; treeHash: string }
		>
	>;
	branches: Partial<
		Record<"regression" | "repair", { from: string; commit: string }>
	>;
	merges: Partial<Record<"regression" | "repair", string>>;
	cleanup: {
		failureMachineGone: boolean;
		failureBootDiskGone: boolean;
		forkMachineGone: boolean;
		forkBootDiskGone: boolean;
		capturePointGone: boolean;
		networkGone: boolean;
	};
	pointReady: boolean;
	baseDiskReady: boolean;
}

function checkObservation(
	observation: ChallengeObservation,
	exit: number,
	failing: boolean,
) {
	assert.equal(observation.command, challengeCommand);
	assert.equal(observation.exit, exit);
	assert.ok(Number.isFinite(observation.durationMs));
	assert.equal(
		observation.agreement,
		observation.stdout.includes(
			"aws-lambda and lambda-edge agree on all probed content types",
		),
	);
	if (failing) {
		assert.equal(observation.agreement, false);
		assert.deepEqual(observation.mismatches, expectedMismatches);
		for (const type of expectedMismatches) {
			assert.ok(
				observation.stderr.includes(
					`${type}: aws-lambda says binary, lambda-edge says text`,
				),
			);
		}
	} else {
		assert.equal(observation.agreement, true);
		assert.deepEqual(observation.mismatches, []);
	}
}

function checkGateRow(
	row: GateRow,
	runtime: StatefulHistoryRepairReport["runtime"],
	role: GateRow["role"],
	exit: number,
	failing: boolean,
) {
	assert.equal(row.role, role);
	assert.equal(row.provider, "virtax");
	assert.equal(row.point, runtime.point);
	assert.equal(row.baseDisk, runtime.baseDisk);
	assert.match(row.machine ?? "", /^mch_[a-z0-9]+$/);
	assert.match(row.disk ?? "", /^dsk_[a-z0-9]+$/);
	assert.notEqual(row.disk, runtime.baseDisk);
	assert.equal(row.observedDisk, row.disk);
	assert.equal(row.worker, runtime.worker);
	assert.equal(row.cpus, 1);
	assert.equal(row.memoryMiB, 1024);
	assert.equal(row.networkDevices, 0);
	assert.match(row.bundle ?? "", /^[a-f0-9]{64}$/);
	assert.match(row.treeHash, /^[a-f0-9]{64}$/);
	assert.equal(row.source, "challenge");
	assert.equal(row.candidateConfig, "absent");
	assert.equal(row.cleaned, true);
	assert.equal(row.machineGone, true);
	assert.equal(row.bootDiskGone, true);
	assert.equal(row.exit, exit);
	assert.equal(row.verifyExit, exit);
	assert.ok(Number.isFinite(row.durationMs) && row.durationMs > 0);
	assert.ok(
		typeof row.verifyMs === "number" &&
			Number.isFinite(row.verifyMs) &&
			row.verifyMs >= 0,
	);
	checkObservation(row.observation, exit, failing);
}

export function checkStatefulHistoryRepair(
	report: StatefulHistoryRepairReport,
	expectedCorpusSha256?: string,
) {
	assert.equal(report.schema, statefulHistorySchema);
	assert.match(report.revision, /^[a-f0-9]{40}$/);
	assert.ok(Number.isFinite(Date.parse(report.generatedAt)));
	assert.equal(report.hono, targetCommit);
	assert.equal(report.targetCommit, targetCommit);
	assert.match(report.corpusSha256, /^[a-f0-9]{64}$/);
	if (expectedCorpusSha256)
		assert.equal(report.corpusSha256, expectedCorpusSha256);
	assert.equal(report.caseId, "cm-12-adapter-parity");
	assert.equal(report.repairCaseId, "cm-13-adapter-parity-sync");
	const { runtime, base, failure, capture, continuity, fork, pristineRepair } =
		report;
	assert.match(runtime.point, /^pnt_[a-z0-9]+$/);
	assert.match(runtime.baseDisk, /^dsk_[a-z0-9]+$/);
	assert.match(runtime.worker, /\S/);
	assert.ok(Number.isInteger(runtime.cpus) && runtime.cpus > 0);
	assert.ok(Number.isInteger(runtime.memoryBytes) && runtime.memoryBytes > 0);
	assert.equal(report.pointReady, true);
	assert.equal(report.baseDiskReady, true);

	checkGateRow(base, runtime, "base", 0, false);
	checkGateRow(failure, runtime, "regression", 1, true);
	checkGateRow(pristineRepair, runtime, "repair", 0, false);
	assert.notEqual(base.machine, failure.machine);
	assert.notEqual(base.disk, failure.disk);
	assert.notEqual(failure.machine, pristineRepair.machine);
	assert.notEqual(failure.disk, pristineRepair.disk);
	assert.notEqual(base.machine, pristineRepair.machine);
	assert.notEqual(base.disk, pristineRepair.disk);
	assert.notEqual(base.treeHash, failure.treeHash);
	assert.notEqual(failure.treeHash, pristineRepair.treeHash);

	assert.match(capture.point, /^pnt_[a-z0-9]+$/);
	assert.notEqual(capture.point, runtime.point);
	assert.equal(capture.ofMachine, failure.machine);
	assert.match(capture.bootDisk, /^dsk_[a-z0-9]+$/);
	assert.equal(capture.ready, true);
	assert.equal(capture.doubtful, false);
	assert.equal(capture.failed, false);

	assert.equal(continuity.probeSourceSha256, continuityProbeSourceSha256);
	checkProbePair(continuity.beforeCapture);
	checkProbePair(continuity.cloneResume);
	checkProbePair(continuity.afterWake);
	const states = [
		continuity.beforeCapture.first,
		continuity.beforeCapture.second,
		continuity.cloneResume.first,
		continuity.cloneResume.second,
		continuity.afterWake.first,
		continuity.afterWake.second,
	];
	for (const state of states.slice(1)) {
		assert.equal(state.token, states[0].token);
		assert.equal(state.pid, states[0].pid);
		assert.equal(state.startedAtMs, states[0].startedAtMs);
	}
	for (let index = 1; index < states.length; index++)
		assert.ok(
			states[index].counter > states[index - 1].counter,
			"probe counter must advance monotonically across capture, clone and wake",
		);
	assert.equal(continuity.hibernatedPhase, "hibernated");
	assert.equal(continuity.wakePhase, "running");

	assert.match(fork.machine, /^mch_[a-z0-9]+$/);
	assert.notEqual(fork.machine, failure.machine);
	assert.match(fork.disk, /^dsk_[a-z0-9]+$/);
	assert.equal(fork.point, capture.point);
	assert.equal(fork.baseDisk, capture.bootDisk);
	assert.notEqual(fork.disk, fork.baseDisk);
	assert.equal(fork.observedDisk, fork.disk);
	assert.equal(fork.worker, runtime.worker);
	assert.equal(fork.cpus, 1);
	assert.equal(fork.memoryMiB, 1024);
	assert.equal(fork.networkDevices, 1);
	assert.match(fork.egress.network, /^net_[a-z0-9]+$/);
	assert.match(fork.egress.net, /^\S+$/);
	assert.deepEqual(fork.egress.declared, controlledEgress);
	assert.deepEqual(fork.egress.readback, controlledEgress);
	assert.deepEqual(fork.egress.beforeWake, {
		tcp443: "open",
		tcp80: "closed-or-filtered",
	});
	assert.deepEqual(fork.egress.afterWake, {
		tcp443: "open",
		tcp80: "closed-or-filtered",
	});
	checkObservation(fork.reproduction, 1, true);
	checkObservation(fork.repairRun, 0, false);
	assert.equal(fork.repairExtraction.path, lambdaEdgePath);
	assert.ok(
		fork.repairExtraction.content.includes(
			"application\\/vnd\\.(?:apple\\.installer|mozilla\\.xul)\\+xml",
		),
	);
	assert.equal(
		fork.repairExtraction.sha256,
		createHash("sha256").update(fork.repairExtraction.content).digest("hex"),
	);
	assert.equal(fork.repairedTreeHash, pristineRepair.treeHash);

	const oid = /^[a-f0-9]{40}$/;
	const { tips, branches, merges } = report;
	assert.deepEqual(merges, { regression: "failed", repair: "merged" });
	assert.ok(tips.base && tips.afterRegression && tips.afterRepair);
	assert.deepEqual(tips.afterRegression, tips.base);
	for (const tip of [tips.base, tips.afterRegression, tips.afterRepair])
		assert.match(tip.head, oid);
	assert.notEqual(tips.base.head, tips.afterRepair.head);
	assert.equal(tips.base.treeHash, base.treeHash);
	assert.equal(tips.afterRepair.treeHash, pristineRepair.treeHash);
	assert.notEqual(failure.treeHash, fork.repairedTreeHash);
	const regression = branches.regression;
	const repair = branches.repair;
	assert.ok(regression && repair);
	for (const branch of [regression, repair]) {
		assert.match(branch.commit, oid);
		assert.notEqual(branch.commit, branch.from);
	}
	assert.equal(regression.from, tips.base.head);
	assert.equal(repair.from, regression.commit);
	assert.notEqual(regression.commit, repair.commit);
	assert.deepEqual(report.cleanup, {
		failureMachineGone: true,
		failureBootDiskGone: true,
		forkMachineGone: true,
		forkBootDiskGone: true,
		capturePointGone: true,
		networkGone: true,
	});
}
