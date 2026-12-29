import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
	closeSync,
	mkdirSync,
	openSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import {
	connect,
	id,
	type Client as VirtaxClient,
	type NetState,
	type OciMachine,
} from "virtax";
import { readRepoSnapshot } from "../server/repo-snapshot";
import { makeSandboxGate, resetVirtaxSandboxForTests } from "../server/sandbox";
import type {
	SandboxGateResult,
	TrustedVerificationCommand,
} from "../src/merge";
import { treeHash, type Tree } from "./virtax-replay-fixture";
import { makeStore } from "./virtax-replay-scenario";
import {
	controlledEgress,
	continuityProbeSourceSha256,
} from "./virtax-stateful-repair-evidence";
import {
	captureGate,
	decode,
	gone,
	probePair,
	removeMachineAndBoot,
	sha256,
	waitControlledEgress,
} from "./virtax-stateful-machine";
import {
	awsLambdaPath,
	challengeCommand,
	checkStatefulHistoryRepair,
	expectedMismatches,
	lambdaEdgePath,
	statefulHistorySchema,
	targetCommit,
	type ChallengeObservation,
	type GateRow,
	type StatefulHistoryRepairReport,
} from "./virtax-stateful-history-evidence";

function required(key: string) {
	const value = process.env[key];
	if (!value) throw new Error(`${key} is required`);
	return value;
}

function cleanRevision(cwd: string, strict = false) {
	const git = (...args: string[]) =>
		execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
	const status = git("status", "--porcelain", ...(strict ? ["--ignored"] : []));
	if (status)
		throw new Error("Stateful history repair requires clean source checkouts");
	return git("rev-parse", "HEAD");
}

interface Edit {
	file: string;
	find: string;
	replace: string;
}

interface HistoryCase {
	id: string;
	edits: Edit[];
}

function applyEdits(files: Tree, edits: Edit[]): Tree {
	const out = { ...files };
	for (const edit of edits) {
		const source = out[edit.file];
		if (source === undefined)
			throw new Error(`edit targets missing file: ${edit.file}`);
		const first = source.indexOf(edit.find);
		const last = source.lastIndexOf(edit.find);
		if (first === -1) throw new Error(`edit text not found in ${edit.file}`);
		if (first !== last)
			throw new Error(`edit text is ambiguous in ${edit.file}`);
		out[edit.file] =
			source.slice(0, first) +
			edit.replace +
			source.slice(first + edit.find.length);
	}
	return out;
}

function challengeObservation(
	stdout: string,
	stderr: string,
	exit: number,
	durationMs: number,
): ChallengeObservation {
	const mismatches = `${stdout}\n${stderr}`
		.split(/\r?\n/)
		.filter((line) => line.startsWith("FAIL "))
		.map((line) => line.slice(5).split(":")[0]);
	return {
		command: challengeCommand,
		exit,
		durationMs,
		stdout,
		stderr,
		mismatches,
		agreement: stdout.includes(
			"aws-lambda and lambda-edge agree on all probed content types",
		),
	};
}

async function runChallengeVerification(
	client: VirtaxClient,
	machine: OciMachine,
): Promise<ChallengeObservation> {
	const started = Date.now();
	const result = await client.machine.exec(
		machine,
		["node", "--experimental-vm-modules", "challenge.mjs"],
		{ cwd: "/tributary/work", timeout: 15 },
	);
	return challengeObservation(
		decode(result.output),
		decode(result.errors),
		result.code,
		Date.now() - started,
	);
}

function gateRow(
	role: GateRow["role"],
	files: Tree,
	result: SandboxGateResult,
	cleanup: { machineGone: boolean; bootDiskGone: boolean },
): GateRow {
	const { evidence } = result;
	const spec = evidence.spec ?? {};
	const verification = evidence.verification;
	if (!verification) throw new Error(`${role} gate emitted no verification`);
	return {
		role,
		treeHash: treeHash(files),
		provider: evidence.provider,
		point: spec.pointId,
		baseDisk: spec.baseDiskId,
		machine: spec.machineId,
		disk: spec.bootDiskId,
		observedDisk: spec.observedBootDiskId,
		worker: spec.worker,
		cpus: Number(spec.cpus),
		memoryMiB: Number(spec.memoryMiB),
		networkDevices: /^\d+$/.test(spec.networkDeviceCount ?? "")
			? Number(spec.networkDeviceCount)
			: null,
		bundle: spec.bundleSha256,
		source: spec.verificationCommandSource,
		candidateConfig: spec.candidateVerificationConfig,
		cleaned: cleanup.machineGone && cleanup.bootDiskGone,
		...cleanup,
		exit: evidence.exitCode,
		durationMs: evidence.durationMs,
		verifyExit: verification.exitCode,
		verifyMs: verification.durationMs,
		observation: challengeObservation(
			verification.stdout,
			verification.stderr,
			verification.exitCode,
			verification.durationMs,
		),
	};
}

interface NormalRun {
	row: GateRow;
	result: SandboxGateResult;
}

async function runNormalGate(
	role: GateRow["role"],
	files: Tree,
	challengeFiles: Tree,
	trustedVerification: TrustedVerificationCommand,
	gate: NonNullable<ReturnType<typeof makeSandboxGate>>,
	client: VirtaxClient,
): Promise<NormalRun> {
	const result = await gate(
		{ ...files, ...challengeFiles },
		{ trustedVerification },
	);
	const spec = result.evidence.spec;
	assert.ok(spec?.machineId && spec.bootDiskId);
	const cleanup = {
		machineGone: await gone(client.machine.get(id.machine(spec.machineId))),
		bootDiskGone: await gone(client.disk.get(id.disk(spec.bootDiskId))),
	};
	return { row: gateRow(role, files, result, cleanup), result };
}

function validateRegressionExecution(execution: {
	exitCode: number;
	verification?: SandboxGateResult["evidence"]["verification"];
}) {
	const verification = execution.verification;
	if (!verification) throw new Error("regression gate emitted no verification");
	const observed = challengeObservation(
		verification.stdout,
		verification.stderr,
		verification.exitCode,
		verification.durationMs,
	);
	if (
		execution.exitCode !== 1 ||
		verification.exitCode !== 1 ||
		observed.agreement !== false
	) {
		throw new Error("historical regression did not fail as expected");
	}
	assert.deepEqual(observed.mismatches, expectedMismatches);
}

async function main() {
	if (
		process.env.TRIBUTARY_SANDBOX !== "virtax" ||
		process.env.VIRTAX_KEEP_MACHINE === "1"
	) {
		throw new Error(
			"Use TRIBUTARY_SANDBOX=virtax with machine cleanup enabled",
		);
	}
	const revision = cleanRevision(process.cwd());
	const target = resolve(required("TRIBUTARY_TARGET_REPO"));
	const hono = cleanRevision(target, true);
	assert.equal(hono, targetCommit, "Unexpected historical Hono revision");
	const out = resolve(required("VIRTAX_STATEFUL_HISTORY_EVIDENCE"));
	const casesPath = resolve(
		process.env.VIRTAX_STATEFUL_HISTORY_CASES ??
			"eval/contextmax/cases-history-lambda.yaml",
	);
	const corpusBytes = readFileSync(casesPath);
	const corpus = parseYaml(corpusBytes.toString("utf8")) as {
		meta: { commit: string };
		cases: HistoryCase[];
	};
	assert.equal(corpus.meta.commit, targetCommit);
	const corpusSha256 = createHash("sha256").update(corpusBytes).digest("hex");
	const regressionCase = corpus.cases.find(
		(entry) => entry.id === "cm-12-adapter-parity",
	);
	const repairCase = corpus.cases.find(
		(entry) => entry.id === "cm-13-adapter-parity-sync",
	);
	assert.ok(regressionCase && repairCase, "historical corpus cases missing");
	const snapshot = readRepoSnapshot(target);
	assert.equal(
		snapshot.info.commit,
		targetCommit.slice(0, snapshot.info.commit?.length),
	);
	const base = snapshot.files;
	for (const path of ["challenge.mjs", "ts-loader.mjs"]) {
		assert.ok(!Object.hasOwn(base, path), `challenge collision: ${path}`);
	}
	assert.ok(!Object.hasOwn(base, ".tributary-verify.json"));
	const regressionTree = applyEdits(base, regressionCase.edits);
	const repairTree = applyEdits(base, repairCase.edits);
	assert.equal(regressionTree[awsLambdaPath], repairTree[awsLambdaPath]);
	assert.notEqual(regressionTree[lambdaEdgePath], repairTree[lambdaEdgePath]);
	const regressionCommitFiles = Object.fromEntries(
		regressionCase.edits.map((edit) => [edit.file, regressionTree[edit.file]]),
	);
	const challengeFiles = {
		"challenge.mjs": readFileSync(
			"eval/contextmax/challenges/cm-12-lambda-parity.mjs",
			"utf8",
		),
		"ts-loader.mjs": readFileSync(
			"eval/contextmax/harness/ts-loader.mjs",
			"utf8",
		),
	};
	const trustedVerification = {
		command: "node",
		args: ["--experimental-vm-modules", "challenge.mjs"],
	};

	const runtimePointId = id.point(required("VIRTAX_GATE_POINT_ID"));
	const client = await connect({
		endpoint: required("VIRTAX_API"),
		apiKey: required("VIRTAX_API_KEY"),
	});
	const gate = makeSandboxGate();
	assert.ok(gate);
	let capturePointId: ReturnType<typeof id.point> | undefined;
	let networkId: ReturnType<typeof id.network> | undefined;
	let forkMachine: OciMachine | undefined;
	try {
		const runtimePoint = await client.point.get(runtimePointId);
		assert.ok(
			runtimePoint.ready &&
				!runtimePoint.doubtful &&
				!runtimePoint.failed &&
				runtimePoint.kind === "oci" &&
				runtimePoint.disks.boot,
		);
		const workers = await client.node.list({
			kind: "worker",
			membership: "serving",
		});
		assert.equal(workers.length, 1, "This proof requires one serving worker");
		const worker = await client.node.get(workers[0].name);
		assert.ok(worker.health === "alive" && worker.cpus && worker.memoryTotal);
		const report: StatefulHistoryRepairReport = {
			schema: statefulHistorySchema,
			generatedAt: new Date().toISOString(),
			revision,
			hono,
			targetCommit,
			corpusSha256,
			caseId: "cm-12-adapter-parity",
			repairCaseId: "cm-13-adapter-parity-sync",
			runtime: {
				point: runtimePoint.id,
				baseDisk: runtimePoint.disks.boot,
				worker: worker.name,
				cpus: worker.cpus,
				memoryBytes: worker.memoryTotal,
			},
			base: undefined as never,
			failure: undefined as never,
			capture: undefined as never,
			continuity: undefined as never,
			fork: undefined as never,
			pristineRepair: undefined as never,
			tips: {},
			branches: {},
			merges: {},
			cleanup: undefined as never,
			pointReady: false,
			baseDiskReady: false,
		};

		const store = await makeStore(base);
		const trunk = { repo: "ejs-trunk" };
		const tip = async () => ({
			head: await store.readHead(trunk),
			treeHash: treeHash(await store.readTree(trunk)),
		});
		await store.importRepo({ name: trunk.repo });
		report.tips.base = await tip();
		const trunkTree = await store.readTree(trunk);
		assert.equal(treeHash(trunkTree), treeHash(base));

		const baseRun = await runNormalGate(
			"base",
			base,
			challengeFiles,
			trustedVerification,
			gate,
			client,
		);
		report.base = baseRun.row;

		async function branch(repo: "regression", files: Tree) {
			await store.forkRepo({ from: trunk.repo, to: repo });
			const from = await store.readHead({ repo });
			const { commit } = await store.commitFiles({ repo, files });
			report.branches[repo] = { from, commit };
			return store.readTree({ repo });
		}

		const regressionBranchTree = await branch(
			"regression",
			regressionCommitFiles,
		);
		assert.equal(treeHash(regressionBranchTree), treeHash(regressionTree));

		async function mergeBranch(
			task: "regression",
			record: "regression" | "repair",
			runGate: (files: Tree) => Promise<SandboxGateResult>,
		) {
			let captured: Tree | undefined;
			const outcome = await store.mergeTask({
				task,
				gate: async (files) => {
					captured = { ...files };
					return runGate(files);
				},
			});
			const after = await tip();
			report.tips[record === "regression" ? "afterRegression" : "afterRepair"] =
				after;
			report.merges[record] = outcome.status;
			assert.ok(captured, `no ${record} gate input`);
			return { outcome, after, files: captured };
		}

		let failureCapture: Awaited<ReturnType<typeof captureGate>> | undefined;
		const mergedRegression = await mergeBranch(
			"regression",
			"regression",
			async (files) => {
				failureCapture = await captureGate(
					client,
					{ ...files, ...challengeFiles },
					{ trustedVerification },
					(point) => {
						capturePointId = point.id;
					},
					validateRegressionExecution,
				);
				return failureCapture.result;
			},
		);
		assert.equal(mergedRegression.outcome.status, "failed");
		assert.deepEqual(report.tips.afterRegression, report.tips.base);
		assert.ok(failureCapture, "no captured regression machine");
		report.failure = gateRow(
			"regression",
			mergedRegression.files,
			failureCapture.result,
			failureCapture.cleanup,
		);
		const capturePoint = failureCapture.capturePoint;
		capturePointId = capturePoint.id;
		assert.equal(capturePoint.kind, "oci");
		assert.ok(capturePoint.disks.boot);
		report.capture = {
			point: capturePoint.id,
			ofMachine: capturePoint.of,
			bootDisk: capturePoint.disks.boot,
			networkDevices: capturePoint.shape.devices.filter(
				(device) => device.kind === "net",
			).length,
			ready: capturePoint.ready,
			doubtful: Boolean(capturePoint.doubtful),
			failed: Boolean(capturePoint.failed),
		};

		const network = await client.network.create({
			name: `tributary-history-repair-${randomUUID()}`,
		});
		networkId = network.id;
		const captureBoot = await client.disk.get(capturePoint.disks.boot!);
		const forkDisk = await client.disk.copy(
			captureBoot.id,
			{
				name: `tributary-history-repair-${randomUUID()}`,
				labels: { "tributary/role": "stateful-history-repair-boot" },
			},
			{ wait: true },
		);
		try {
			const resume = await client.image.point(capturePoint, {
				disk: forkDisk,
				signal: AbortSignal.timeout(30_000),
			});
			forkMachine = await client.machine.create({
				name: `tributary-history-repair-${randomUUID()}`,
				labels: { "tributary/role": "stateful-history-repair-fork" },
				from: resume,
			});
		} catch (error) {
			await client.disk.remove(forkDisk).catch(() => undefined);
			throw error;
		}
		const runningFork = await client.machine.until(forkMachine, "running", {
			signal: AbortSignal.timeout(20_000),
		});
		if (runningFork.kind !== "oci") throw new Error("repair fork is not oci");
		forkMachine = runningFork;
		const forkNetworkDevicesAtBoot = forkMachine.devices.filter(
			(device) => device.kind === "net",
		).length;
		const cloneResume = await probePair(client, forkMachine);

		const withNet = await client.machine.addNet(forkMachine, {
			network: network.id,
			egress: controlledEgress,
		});
		forkMachine = withNet as OciMachine;
		const net = withNet.devices.find(
			(device): device is NetState => device.kind === "net",
		);
		assert.ok(net, "repair fork did not report its controlled net");
		const beforeWake = await waitControlledEgress(client, forkMachine);
		await client.machine.hibernate(forkMachine, {
			wait: true,
			signal: AbortSignal.timeout(30_000),
		});
		const hibernated = await client.machine.get(forkMachine.id);
		await client.machine.wake(forkMachine, {
			wait: true,
			signal: AbortSignal.timeout(30_000),
		});
		const woken = await client.machine.get(forkMachine.id);
		if (woken.kind !== "oci") throw new Error("woken repair fork is not oci");
		forkMachine = woken;
		const wokenNet = woken.devices.find(
			(device): device is NetState => device.kind === "net",
		);
		assert.ok(wokenNet, "woken repair fork lost its controlled net");
		const afterWakeState = await probePair(client, forkMachine);
		const afterWake = await waitControlledEgress(client, forkMachine);

		const reproduction = await runChallengeVerification(client, forkMachine);
		assert.equal(reproduction.exit, 1);
		assert.deepEqual(reproduction.mismatches, expectedMismatches);
		await client.machine.fs.write(
			forkMachine,
			`/tributary/work/${lambdaEdgePath}`,
			repairTree[lambdaEdgePath],
			{ mode: 0o644, user: "root" },
		);
		const repairRun = await runChallengeVerification(client, forkMachine);
		assert.equal(repairRun.exit, 0);
		const extracted = await client.machine.fs.readText(
			forkMachine,
			`/tributary/work/${lambdaEdgePath}`,
			{ user: "root" },
		);
		assert.equal(extracted, repairTree[lambdaEdgePath]);

		const repairFrom = await store.readHead({ repo: "regression" });
		const { commit: repairCommit } = await store.commitFiles({
			repo: "regression",
			files: { [lambdaEdgePath]: extracted },
		});
		report.branches.repair = { from: repairFrom, commit: repairCommit };
		const repairBranchTree = await store.readTree({ repo: "regression" });
		assert.equal(treeHash(repairBranchTree), treeHash(repairTree));
		let pristineRepair: GateRow | undefined;
		const mergedRepair = await mergeBranch(
			"regression",
			"repair",
			async (files) => {
				const run = await runNormalGate(
					"repair",
					files,
					challengeFiles,
					trustedVerification,
					gate,
					client,
				);
				pristineRepair = run.row;
				return run.result;
			},
		);
		assert.equal(mergedRepair.outcome.status, "merged");
		assert.ok(pristineRepair, "no pristine repair evidence");
		report.pristineRepair = pristineRepair;
		const repairedTreeHash = treeHash(mergedRepair.files);

		report.continuity = {
			probeSourceSha256: continuityProbeSourceSha256,
			beforeCapture: failureCapture.beforeCapture,
			cloneResume,
			afterWake: afterWakeState,
			hibernatedPhase: hibernated.phase,
			wakePhase: woken.phase,
		};
		report.fork = {
			machine: forkMachine.id,
			disk: forkDisk.id,
			observedDisk:
				forkMachine.devices.find(
					(device) => device.kind === "block" && device.boot,
				)?.disk ?? "",
			point: capturePoint.id,
			baseDisk: capturePoint.disks.boot!,
			worker: forkMachine.on,
			cpus: forkMachine.cpus,
			memoryMiB: Math.round(forkMachine.memory / 1024 ** 2),
			networkDevicesAtBoot: forkNetworkDevicesAtBoot,
			networkDevices: forkMachine.devices.filter(
				(device) => device.kind === "net",
			).length,
			egress: {
				network: network.id,
				net: net.name,
				declared: controlledEgress,
				readback: wokenNet.egress,
				beforeWake,
				afterWake,
			},
			reproduction,
			repairRun,
			repairExtraction: {
				path: lambdaEdgePath,
				content: extracted,
				sha256: sha256(extracted),
			},
			repairedTreeHash,
		};

		await removeMachineAndBoot(client, forkMachine);
		const forkMachineGone = await gone(client.machine.get(forkMachine.id));
		const forkBootDiskGone = await gone(client.disk.get(forkDisk.id));
		forkMachine = undefined;
		await client.point.remove(capturePoint.id);
		const capturePointGone = await gone(client.point.get(capturePoint.id));
		capturePointId = undefined;
		await client.network.remove(network.id);
		const networkGone = await gone(client.network.get(network.id));
		networkId = undefined;
		report.cleanup = {
			failureMachineGone: failureCapture.cleanup.machineGone,
			failureBootDiskGone: failureCapture.cleanup.bootDiskGone,
			forkMachineGone,
			forkBootDiskGone,
			capturePointGone,
			networkGone,
		};
		const [pointAfter, diskAfter] = await Promise.all([
			client.point.get(runtimePoint.id),
			client.disk.get(runtimePoint.disks.boot!),
		]);
		report.pointReady =
			pointAfter.ready && !pointAfter.doubtful && !pointAfter.failed;
		report.baseDiskReady = diskAfter.ready && !diskAfter.doubtful;
		checkStatefulHistoryRepair(report);
		mkdirSync(dirname(out), { recursive: true });
		const file = openSync(out, "wx", 0o600);
		try {
			writeFileSync(file, JSON.stringify(report, null, 2) + "\n");
		} finally {
			closeSync(file);
		}
		console.log(`Stateful history repair evidence: ${out}`);
	} finally {
		if (forkMachine) {
			await removeMachineAndBoot(client, forkMachine).catch(() => undefined);
		}
		if (capturePointId) {
			await client.point.remove(capturePointId).catch(() => undefined);
		}
		if (networkId) {
			await client.network.remove(networkId).catch(() => undefined);
		}
		await client.close();
		await resetVirtaxSandboxForTests();
	}
}

main().catch((error) => {
	console.error(
		"Stateful history repair inconclusive:",
		(error as Error).message,
	);
	process.exitCode = 1;
});
