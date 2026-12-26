import assert from "node:assert/strict";
import type { SandboxGate } from "../src/merge";
import { HONO_TARGET_COMMIT } from "./hono-target";
import {
	checkReplay,
	command,
	schema,
	type ReplayReport,
} from "./virtax-replay-evidence";
import {
	defaults,
	fixture,
	invariant,
	limits,
	marker,
	treeHash,
} from "./virtax-replay-fixture";
import { replayScenario } from "./virtax-replay-scenario";

// No SDK or subprocess. Exercise real Git branches and rollback; emulate only
// the control-plane observations and the fixture's response inside each VM.
function exercise(fault = "") {
	const runtime = {
		point: "pnt_test",
		baseDisk: "dsk_source",
		worker: "worker-0",
		cpus: 8,
		memoryBytes: 32 * 1024 ** 3,
	};
	const report: ReplayReport = {
		schema,
		maxInFlight: 2,
		runtime,
		generatedAt: new Date().toISOString(),
		revision: "d".repeat(40),
		hono: HONO_TARGET_COMMIT,
		fixtureHash: treeHash(fixture),
		attempts: [],
		tips: {},
		branches: {},
		merges: {},
		pointReady: true,
		baseDiskReady: true,
	};
	let count = 0;
	let outstanding = 0;
	let peak = 0;
	const gate: SandboxGate = async (files) => {
		const n = ++count;
		peak = Math.max(peak, ++outstanding);
		await new Promise<void>((resolve) => setImmediate(resolve));
		outstanding--;
		const pageSize = Number(files[defaults].match(/\d+/)?.[0]);
		const cap = Number(files[limits].match(/\d+/)?.[0]);
		const combined = pageSize > cap;
		const red =
			combined &&
			fault !== "compatible" &&
			!(fault === "inconsistent" && n > 6);
		const brokenControl =
			(fault === "base" && pageSize === 20 && cap === 50) ||
			(fault === "b" && pageSize === 20 && cap === 30);
		const code = red || brokenControl ? 1 : 0;
		const response = {
			pageSize,
			cap,
			status: red ? 400 : 200,
			count: red ? 0 : pageSize,
			excess: 400,
		};
		const failure = fault === "other" ? "UNRELATED" : invariant;
		return {
			ok: code === 0,
			evidence: {
				provider: "virtax",
				exitCode: code,
				durationMs: 12,
				output: "",
				spec: {
					worker: runtime.worker,
					pointId: runtime.point,
					baseDiskId: runtime.baseDisk,
					bootDiskId: `dsk_${n}`,
					observedBootDiskId: `dsk_${n}`,
					machineId: `mch_${n}`,
					cpus: "1",
					memoryMiB: "1024",
					networkDeviceCount: "0",
					bundleSha256: treeHash(files),
					verificationCommandSource: "operator",
					candidateVerificationConfig: "absent",
					cleanup:
						"machine stopped and removed with its copy-on-write boot disk",
				},
				verification: {
					command,
					exitCode: code,
					durationMs: 2,
					timedOut: combined && fault === "timeout",
					skipped: false,
					stdout: marker + JSON.stringify(response) + "\n",
					stderr: `${code ? `(fail) ${failure} [0.50ms]\n` : ""} ${17 - code} pass\n ${code} fail\n`,
				},
			},
		};
	};
	const run = async () => {
		await replayScenario({ "package.json": "{}" }, report, gate, async () => ({
			machineGone: true,
			bootDiskGone: true,
		}));
		checkReplay(report);
		assert.equal(peak, 2);
	};
	return { run, report };
}

async function main() {
	const { run, report } = exercise();
	await run();
	assert.deepEqual(report.tips.afterB, report.tips.afterA);
	assert.notEqual(report.tips.afterRepair?.head, report.tips.afterB?.head);
	assert.equal(report.attempts.length, 11);
	checkReplay(JSON.parse(JSON.stringify(report)));
	for (const fault of [
		"base",
		"b",
		"compatible",
		"other",
		"timeout",
		"inconsistent",
	]) {
		const trial = exercise(fault);
		await assert.rejects(trial.run, assert.AssertionError, fault);
		assert.equal(trial.report.merges.repair, undefined);
		if (fault !== "compatible")
			assert.deepEqual(trial.report.tips.afterB, trial.report.tips.afterA);
	}
	const mutations: Record<string, (r: ReplayReport) => void> = {
		"missing role": (r) => r.attempts.splice(2, 1),
		"shared VM": (r) => {
			r.attempts[3].machine = r.attempts[2].machine;
		},
		"shared copy": (r) => {
			r.attempts[3].disk = r.attempts[3].observedDisk = r.attempts[2].disk;
		},
		"unexpected NIC": (r) => {
			r.attempts[1].networkDevices = 1;
		},
		"missing readback": (r) => {
			r.attempts[0].machineGone = false;
		},
		"disk leak": (r) => {
			r.attempts[1].bootDiskGone = false;
		},
		"changed point": (r) => {
			r.attempts[2].point = "pnt_new";
		},
		"changed tree": (r) => {
			r.attempts[5].treeHash = "a".repeat(64);
		},
		"changed test": (r) => {
			r.attempts[2].testHash = "a".repeat(64);
		},
		"skipped verifier": (r) => {
			r.attempts[7].skipped = true;
		},
		"changed verifier": (r) => {
			r.attempts[4].command = "npm test";
		},
		"unrelated failure": (r) => {
			r.attempts[1].namedFailure = false;
		},
		"test timeout despite normal process exit": (r) => {
			r.attempts[1].testTimedOut = true;
		},
		"missing observation": (r) => {
			r.attempts[1].response = undefined;
		},
		"wrong fork": (r) => {
			r.branches.b!.from = r.tips.afterA!.head;
		},
		"lost rollback": (r) => {
			r.tips.afterB!.head = r.tips.base!.head;
		},
		"no repair": (r) => {
			r.merges.repair = "failed";
		},
	};
	for (const [name, mutate] of Object.entries(mutations)) {
		const copy = structuredClone(report);
		mutate(copy);
		assert.throws(() => checkReplay(copy), assert.AssertionError, name);
	}
	console.log(
		"Offline replay passed: real Git merge, rollback and repair; simulated VM observations.",
	);
}

main().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
