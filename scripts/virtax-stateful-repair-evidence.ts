import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { HONO_TARGET_COMMIT } from "./hono-target";
import { checkAttempt, type Attempt, type Tip } from "./virtax-replay-evidence";
import {
	edits,
	fixture,
	limits,
	treeHash,
	type Role,
} from "./virtax-replay-fixture";

export const statefulRepairSchema = "tributary.virtax-stateful-repair/v1";
export const continuityProbePort = 41731;

// The token exists only in this process's memory: it is never written to the
// workspace or disk. If capture/resume restarted the process, both the token
// and start timestamp would change and the counter would begin again.
export const continuityProbeSource = `const http = require("http");
const crypto = require("crypto");
const startedAtMs = Date.now();
const token =
	"memory-probe-" + startedAtMs + "-" + crypto.randomBytes(8).toString("hex");
let counter = 0;
setInterval(() => {
	counter += 1;
}, 100);
const server = http.createServer((req, res) => {
	if ((req.url || "").split("?")[0] !== "/state") {
		res.statusCode = 404;
		res.end("not found");
		return;
	}
	res.setHeader("content-type", "application/json");
	res.end(JSON.stringify({
		pid: process.pid,
		token,
		startedAtMs,
		counter,
		nowMs: Date.now(),
	}));
});
server.listen(41731, "127.0.0.1");
`;
export const continuityProbeSourceSha256 = createHash("sha256")
	.update(continuityProbeSource)
	.digest("hex");

export const controlledEgress = [
	{
		action: "allow",
		to: "0.0.0.0/0",
		protocol: "udp",
		ports: [53],
	},
	{
		action: "allow",
		to: "0.0.0.0/0",
		protocol: "tcp",
		ports: [53],
	},
	{
		action: "allow",
		to: "0.0.0.0/0",
		protocol: "tcp",
		ports: [443],
	},
	{ action: "deny", to: "0.0.0.0/0" },
] as const;

export interface ProbeState {
	pid: number;
	token: string;
	startedAtMs: number;
	counter: number;
	nowMs: number;
}

export interface ProbePair {
	first: ProbeState;
	second: ProbeState;
}

export interface PaginationRun {
	command: string;
	exit: number;
	verifyExit: number;
	durationMs: number;
	verifyMs: number;
	testTimedOut: boolean;
	skipped: boolean;
	passed: number;
	failed: number;
	namedFailure: boolean;
	response: {
		pageSize: number;
		cap: number;
		status: number;
		count: number;
		excess: number;
	};
}

export interface StatefulRepairReport {
	schema: typeof statefulRepairSchema;
	generatedAt: string;
	revision: string;
	hono: string;
	fixtureHash: string;
	runtime: {
		point: string;
		baseDisk: string;
		worker: string;
		cpus: number;
		memoryBytes: number;
	};
	failure: PaginationRun & {
		machine: string;
		disk: string;
		observedDisk: string;
		worker: string;
		cpus: number;
		memoryMiB: number;
		networkDevices: number;
		treeHash: string;
		testHash: string;
		bundle: string;
	};
	capture: {
		point: string;
		ofMachine: string;
		bootDisk: string;
		networkDevices: number;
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
		networkDevicesAtBoot: number;
		networkDevices: number;
		egress: {
			network: string;
			net: string;
			declared: unknown;
			readback: unknown;
			beforeWake: { tcp443: string; tcp80: string };
			afterWake: { tcp443: string; tcp80: string };
		};
		reproduction: PaginationRun;
		repairRun: PaginationRun;
		repairExtraction: {
			path: string;
			content: string;
			sha256: string;
		};
		repairedTreeHash: string;
	};
	pristineRepair: Attempt;
	tips: Partial<Record<"base" | "afterA" | "afterB" | "afterRepair", Tip>>;
	branches: Partial<
		Record<"a" | "b" | "repair", { from: string; commit: string }>
	>;
	merges: Partial<Record<"a" | "combined" | "repair", string>>;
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

export function checkProbeState(state: ProbeState) {
	assert.ok(Number.isInteger(state.pid) && state.pid > 0);
	assert.match(state.token, /^memory-probe-[0-9]+-[a-f0-9]{16}$/);
	assert.ok(Number.isFinite(state.startedAtMs) && state.startedAtMs > 0);
	assert.ok(Number.isInteger(state.counter) && state.counter >= 0);
	assert.ok(Number.isFinite(state.nowMs) && state.nowMs >= state.startedAtMs);
}

export function checkProbePair(pair: ProbePair) {
	checkProbeState(pair.first);
	checkProbeState(pair.second);
	assert.equal(pair.second.pid, pair.first.pid);
	assert.equal(pair.second.token, pair.first.token);
	assert.equal(pair.second.startedAtMs, pair.first.startedAtMs);
	assert.ok(
		pair.second.counter > pair.first.counter,
		"probe counter must advance inside the resumed process",
	);
	assert.ok(pair.second.nowMs > pair.first.nowMs);
}

export function checkProbeChain(pairs: ProbePair[]) {
	for (const pair of pairs) checkProbePair(pair);
	const states = pairs.flatMap((pair) => [pair.first, pair.second]);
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
}

function checkCombinedRun(run: PaginationRun) {
	assert.equal(run.exit, 1);
	assert.equal(run.verifyExit, 1);
	assert.equal(run.testTimedOut, false);
	assert.equal(run.skipped, false);
	assert.equal(run.passed, 16);
	assert.equal(run.failed, 1);
	assert.equal(run.namedFailure, true);
	assert.deepEqual(run.response, {
		pageSize: 40,
		cap: 30,
		status: 400,
		count: 0,
		excess: 400,
	});
}

function checkRepairRun(run: PaginationRun) {
	assert.equal(run.exit, 0);
	assert.equal(run.verifyExit, 0);
	assert.equal(run.testTimedOut, false);
	assert.equal(run.skipped, false);
	assert.equal(run.passed, 17);
	assert.equal(run.failed, 0);
	assert.equal(run.namedFailure, false);
	assert.deepEqual(run.response, {
		pageSize: 40,
		cap: 40,
		status: 200,
		count: 40,
		excess: 400,
	});
}

function checkRunShape(run: PaginationRun) {
	assert.match(run.command, /^\/usr\/local\/bin\/bun test /);
	assert.ok(Number.isFinite(run.durationMs) && run.durationMs > 0);
	assert.ok(Number.isFinite(run.verifyMs) && run.verifyMs >= 0);
}

// Consistency check, not an attestation of the origin of a JSON document.
export function checkStatefulRepair(report: StatefulRepairReport) {
	assert.equal(report.schema, statefulRepairSchema);
	assert.match(report.revision, /^[a-f0-9]{40}$/);
	assert.ok(Number.isFinite(Date.parse(report.generatedAt)));
	assert.equal(report.hono, HONO_TARGET_COMMIT);
	assert.equal(report.fixtureHash, treeHash(fixture));
	const { runtime, failure, capture, continuity, fork, pristineRepair } =
		report;
	assert.match(runtime.point, /^pnt_[a-z0-9]+$/);
	assert.match(runtime.baseDisk, /^dsk_[a-z0-9]+$/);
	assert.match(runtime.worker, /\S/);
	assert.ok(Number.isInteger(runtime.cpus) && runtime.cpus > 0);
	assert.ok(Number.isInteger(runtime.memoryBytes) && runtime.memoryBytes > 0);
	assert.equal(report.pointReady, true);
	assert.equal(report.baseDiskReady, true);

	assert.match(failure.machine, /^mch_[a-z0-9]+$/);
	assert.match(failure.disk, /^dsk_[a-z0-9]+$/);
	assert.notEqual(failure.disk, runtime.baseDisk);
	assert.equal(failure.observedDisk, failure.disk);
	assert.equal(failure.worker, runtime.worker);
	assert.equal(failure.cpus, 1);
	assert.equal(failure.memoryMiB, 1024);
	assert.equal(failure.networkDevices, 0);
	assert.match(failure.treeHash, /^[a-f0-9]{64}$/);
	assert.match(failure.testHash, /^[a-f0-9]{64}$/);
	assert.match(failure.bundle, /^[a-f0-9]{64}$/);
	checkRunShape(failure);
	checkCombinedRun(failure);

	assert.match(capture.point, /^pnt_[a-z0-9]+$/);
	assert.notEqual(capture.point, runtime.point);
	assert.equal(capture.ofMachine, failure.machine);
	assert.match(capture.bootDisk, /^dsk_[a-z0-9]+$/);
	assert.equal(capture.networkDevices, 0);
	assert.equal(capture.ready, true);
	assert.equal(capture.doubtful, false);
	assert.equal(capture.failed, false);

	assert.equal(continuity.probeSourceSha256, continuityProbeSourceSha256);
	checkProbeChain([
		continuity.beforeCapture,
		continuity.cloneResume,
		continuity.afterWake,
	]);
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
	assert.equal(fork.networkDevicesAtBoot, 0);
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

	checkRunShape(fork.reproduction);
	checkCombinedRun(fork.reproduction);
	checkRunShape(fork.repairRun);
	checkRepairRun(fork.repairRun);
	assert.equal(fork.repairExtraction.path, limits);
	assert.equal(fork.repairExtraction.content, edits.repair[limits]);
	assert.equal(
		fork.repairExtraction.sha256,
		createHash("sha256").update(fork.repairExtraction.content).digest("hex"),
	);
	assert.equal(fork.repairedTreeHash, pristineRepair.treeHash);

	assert.equal(pristineRepair.round, "serial");
	assert.equal(pristineRepair.role, "repair" satisfies Role);
	checkAttempt(pristineRepair, runtime);

	const oid = /^[a-f0-9]{40}$/;
	const { tips, branches, merges } = report;
	assert.deepEqual(merges, {
		a: "merged",
		combined: "failed",
		repair: "merged",
	});
	assert.ok(tips.base && tips.afterA && tips.afterRepair);
	assert.deepEqual(tips.afterB, tips.afterA);
	for (const tip of [tips.base, tips.afterA, tips.afterRepair])
		assert.match(tip.head, oid);
	assert.equal(
		new Set([tips.base.head, tips.afterA.head, tips.afterRepair.head]).size,
		3,
	);
	assert.notEqual(tips.base.treeHash, tips.afterA.treeHash);
	assert.equal(tips.afterRepair.treeHash, pristineRepair.treeHash);
	assert.notEqual(failure.treeHash, tips.afterA.treeHash);
	assert.notEqual(failure.treeHash, pristineRepair.treeHash);
	for (const name of ["a", "b", "repair"] as const) {
		const branch = branches[name];
		assert.ok(branch);
		assert.match(branch.commit, oid);
		assert.equal(
			branch.from,
			name === "repair" ? branches.b?.commit : tips.base.head,
		);
		assert.notEqual(branch.commit, branch.from);
	}
	assert.equal(new Set(Object.values(branches).map((b) => b.commit)).size, 3);
	assert.notEqual(
		tips.afterRepair.head,
		branches.repair?.commit,
		"repair merge must preserve the divergent A and B lineages",
	);

	assert.deepEqual(report.cleanup, {
		failureMachineGone: true,
		failureBootDiskGone: true,
		forkMachineGone: true,
		forkBootDiskGone: true,
		capturePointGone: true,
		networkGone: true,
	});
}
