import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
	connect,
	failed,
	id,
	type Client as VirtaxClient,
	type NetState,
	type OciMachine,
} from "virtax";
import { readRepoSnapshot } from "../server/repo-snapshot";
import {
	ARCHIL_EXTRACT_SOURCE,
	buildVirtaxGateBundle,
	createVirtaxGateMachine,
	GATE_FILENAME,
	makeSandboxGate,
	parseGateStdout,
	resetVirtaxSandboxForTests,
} from "../server/sandbox";
import type { SandboxGateResult } from "../src/merge";
import { HONO_TARGET_COMMIT } from "./hono-target";
import { attempt, observation } from "./virtax-replay-evidence";
import {
	edits,
	fixture,
	limits,
	testPath,
	treeHash,
	verify,
	type Tree,
} from "./virtax-replay-fixture";
import { makeStore } from "./virtax-replay-scenario";
import {
	checkStatefulRepair,
	continuityProbeSource,
	continuityProbeSourceSha256,
	controlledEgress,
	statefulRepairSchema,
	type PaginationRun,
	type ProbeState,
	type StatefulRepairReport,
} from "./virtax-stateful-repair-evidence";

const probeStateSource = `const http = require("http");
const req = http.get({
	host: "127.0.0.1",
	port: 41731,
	path: "/state",
	timeout: 1500,
}, (res) => {
	let body = "";
	res.setEncoding("utf8");
	res.on("data", (chunk) => { body += chunk; });
	res.on("end", () => {
		if (res.statusCode !== 200) process.exit(1);
		process.stdout.write(body);
	});
});
req.on("timeout", () => {
	req.destroy();
	process.exit(1);
});
req.on("error", () => process.exit(1));
`;

const egressProbeSource = `const net = require("net");
function probe(port) {
	return new Promise((resolve) => {
		let done = false;
		const finish = (open) => {
			if (done) return;
			done = true;
			socket.destroy();
			resolve(open);
		};
		const socket = net.createConnection({ host: "example.com", port, timeout: 1800 });
		socket.on("connect", () => finish(true));
		socket.on("timeout", () => finish(false));
		socket.on("error", () => finish(false));
	});
}
(async () => {
	const tcp443 = await probe(443);
	const tcp80 = await probe(80);
	console.log(JSON.stringify({
		tcp443: tcp443 ? "open" : "closed-or-filtered",
		tcp80: tcp80 ? "open" : "closed-or-filtered",
	}));
})().catch(() => process.exit(1));
`;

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
		throw new Error("Stateful repair requires clean source checkouts");
	return git("rev-parse", "HEAD");
}

function decode(bytes: Uint8Array): string {
	return new TextDecoder().decode(bytes);
}

function sleep(ms: number) {
	return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function sha256(text: string) {
	return createHash("sha256").update(text).digest("hex");
}

async function gone(lookup: Promise<unknown>) {
	try {
		await lookup;
		return false;
	} catch (error) {
		if (failed(error, "missing")) return true;
		throw error;
	}
}

async function removeMachineAndBoot(client: VirtaxClient, machine: OciMachine) {
	await client.machine
		.stop(machine, {
			force: true,
			grace: 1,
			wait: true,
			signal: AbortSignal.timeout(10_000),
		})
		.catch(() => undefined);
	await client.machine.remove(machine, { disks: "boot" });
}

async function probeState(
	client: VirtaxClient,
	machine: OciMachine,
): Promise<ProbeState> {
	const result = await client.machine.exec(
		machine,
		["node", "/tributary/probe-state.cjs"],
		{ timeout: 5 },
	);
	if (result.code !== 0) {
		throw new Error(
			`probe state failed: ${decode(result.errors) || decode(result.output)}`,
		);
	}
	const parsed = JSON.parse(decode(result.output)) as ProbeState;
	assert.ok(Number.isInteger(parsed.pid));
	assert.match(parsed.token, /^[a-f0-9]{32}$/);
	return parsed;
}

async function waitProbeState(client: VirtaxClient, machine: OciMachine) {
	let last: unknown;
	for (let i = 0; i < 30; i++) {
		try {
			return await probeState(client, machine);
		} catch (error) {
			last = error;
			await sleep(100);
		}
	}
	throw last instanceof Error ? last : new Error("probe did not answer");
}

async function probePair(client: VirtaxClient, machine: OciMachine) {
	const first = await waitProbeState(client, machine);
	await sleep(350);
	const second = await probeState(client, machine);
	return { first, second };
}

async function egressProbe(client: VirtaxClient, machine: OciMachine) {
	const result = await client.machine.exec(
		machine,
		["node", "/tributary/egress-probe.cjs"],
		{ timeout: 8 },
	);
	if (result.code !== 0) {
		throw new Error(
			`egress probe failed: ${decode(result.errors) || decode(result.output)}`,
		);
	}
	return JSON.parse(decode(result.output)) as {
		tcp443: string;
		tcp80: string;
	};
}

async function waitControlledEgress(client: VirtaxClient, machine: OciMachine) {
	const deadline = Date.now() + 8_000;
	let latest = await egressProbe(client, machine);
	while (latest.tcp443 !== "open" && Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, 250));
		latest = await egressProbe(client, machine);
	}
	return latest;
}

function paginationRun(
	stdout: string,
	stderr: string,
	exit: number,
	durationMs: number,
	verifyMs: number,
): PaginationRun {
	const observed = observation(stdout, stderr);
	if (
		!observed.response ||
		observed.passed === null ||
		observed.failed === null
	) {
		throw new Error("verification did not emit the pagination observation");
	}
	return {
		command: [verify.command, ...verify.args].join(" "),
		exit,
		verifyExit: exit,
		durationMs,
		verifyMs,
		testTimedOut: observed.testTimedOut,
		skipped: false,
		passed: observed.passed,
		failed: observed.failed,
		namedFailure: observed.namedFailure,
		response: observed.response,
	};
}

async function runBunVerification(
	client: VirtaxClient,
	machine: OciMachine,
): Promise<PaginationRun> {
	const started = Date.now();
	const result = await client.machine.exec(
		machine,
		[verify.command, ...verify.args],
		{ cwd: "/tributary/work", timeout: 25 },
	);
	const durationMs = Date.now() - started;
	return paginationRun(
		decode(result.output),
		decode(result.errors),
		result.code,
		durationMs,
		durationMs,
	);
}

interface FailureCapture {
	result: SandboxGateResult;
	machine: OciMachine;
	capturePoint: Awaited<ReturnType<VirtaxClient["machine"]["capture"]>>;
	run: PaginationRun;
	spec: Record<string, string>;
	beforeCapture: { first: ProbeState; second: ProbeState };
	cleanup: { machineGone: boolean; bootDiskGone: boolean };
}

async function captureFailureGate(
	client: VirtaxClient,
	files: Tree,
	onCapture?: (point: FailureCapture["capturePoint"]) => void,
): Promise<FailureCapture> {
	const started = Date.now();
	const runId = randomUUID();
	const spec: Record<string, string> = {
		verificationCommandSource: "operator",
		candidateVerificationConfig: "absent",
	};
	let machine: OciMachine | undefined;
	try {
		machine = await createVirtaxGateMachine(client, runId, spec);
		const bundle = buildVirtaxGateBundle(files);
		const bundleSha256 = createHash("sha256").update(bundle).digest("hex");
		spec.bundleSha256 = bundleSha256;
		spec.bundleBytes = String(bundle.byteLength);
		await client.machine.fs.mkdir(machine, "/tributary", {
			mode: 0o755,
			user: "root",
		});
		await Promise.all([
			client.machine.fs.write(machine, "/tributary/bundle.json.gz", bundle, {
				mode: 0o600,
				user: "root",
			}),
			client.machine.fs.write(
				machine,
				"/tributary/extract.cjs",
				ARCHIL_EXTRACT_SOURCE,
				{ mode: 0o700, user: "root" },
			),
			client.machine.fs.write(
				machine,
				"/tributary/continuity-probe.cjs",
				continuityProbeSource,
				{ mode: 0o700, user: "root" },
			),
			client.machine.fs.write(
				machine,
				"/tributary/probe-state.cjs",
				probeStateSource,
				{ mode: 0o700, user: "root" },
			),
			client.machine.fs.write(
				machine,
				"/tributary/egress-probe.cjs",
				egressProbeSource,
				{ mode: 0o700, user: "root" },
			),
		]);
		const materialized = await client.machine.exec(
			machine,
			["node", "extract.cjs"],
			{ cwd: "/tributary", timeout: 20 },
		);
		if (materialized.code !== 0) {
			throw new Error(
				`stateful gate materialization exited ${materialized.code}: ${decode(materialized.errors) || decode(materialized.output)}`,
			);
		}
		const probeProcess = await client.machine.spawn(
			machine,
			["node", "/tributary/continuity-probe.cjs"],
			{ as: "continuity-probe", keep: true },
		);
		await probeProcess.close();
		await waitProbeState(client, machine);

		const gate = await client.machine.exec(
			machine,
			["node", "--experimental-vm-modules", GATE_FILENAME],
			{ cwd: "/tributary/work", timeout: 35 },
		);
		const rawStdout = decode(gate.output);
		const rawStderr = decode(gate.errors);
		const parsed = parseGateStdout(rawStdout);
		const verification = parsed.verification;
		if (!verification) throw new Error("stateful gate emitted no verification");
		const observed = observation(
			verification.stdout ?? "",
			verification.stderr ?? "",
		);
		if (
			gate.code !== 1 ||
			verification.exitCode !== 1 ||
			observed.namedFailure !== true ||
			observed.response?.status !== 400
		) {
			throw new Error(
				"combined gate did not reproduce the expected merge interaction",
			);
		}
		const beforeCapture = await probePair(client, machine);
		const capturePoint = await client.machine.capture(
			machine,
			{
				name: `tributary-failure-${runId}`,
				labels: {
					"tributary/role": "stateful-failure-point",
					"tributary/run": runId,
				},
			},
			{ wait: true, signal: AbortSignal.timeout(90_000) },
		);
		onCapture?.(capturePoint);
		const bootDisk = id.disk(spec.bootDiskId ?? "");
		await removeMachineAndBoot(client, machine);
		const cleanup = {
			machineGone: await gone(client.machine.get(machine.id)),
			bootDiskGone: await gone(client.disk.get(bootDisk)),
		};
		spec.lifecycle = "failure captured; original machine and copy disk removed";
		const run: PaginationRun = {
			command: verification.command,
			exit: gate.code,
			verifyExit: verification.exitCode,
			durationMs: Date.now() - started,
			verifyMs: verification.durationMs,
			testTimedOut: observed.testTimedOut,
			skipped: verification.skipped === true,
			passed: observed.passed ?? -1,
			failed: observed.failed ?? -1,
			namedFailure: observed.namedFailure,
			response: observed.response!,
		};
		return {
			result: {
				ok: false,
				reason: "merged tree failed in captured virtax machine",
				evidence: {
					provider: "virtax",
					spec,
					output: [parsed.clean.trim(), rawStderr.trim()]
						.filter(Boolean)
						.join("\n"),
					stdout: parsed.clean.trim(),
					stderr: rawStderr.trim(),
					exitCode: gate.code,
					durationMs: Date.now() - started,
					verification,
				},
			},
			machine,
			capturePoint,
			run,
			spec,
			beforeCapture,
			cleanup,
		};
	} catch (error) {
		if (machine) {
			try {
				await removeMachineAndBoot(client, machine);
			} catch {
				/* cleanup is reported by the outer failure */
			}
		}
		throw error;
	}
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
	assert.deepEqual(JSON.parse(required("TRIBUTARY_VERIFY_COMMAND")), verify);
	const revision = cleanRevision(process.cwd());
	const target = resolve(required("TRIBUTARY_TARGET_REPO"));
	const hono = cleanRevision(target, true);
	assert.equal(hono, HONO_TARGET_COMMIT, "Unexpected Hono revision");
	const out = resolve(required("VIRTAX_STATEFUL_REPAIR_EVIDENCE"));
	const snapshot = readRepoSnapshot(target);
	assert.equal(
		treeHash(snapshot.files),
		"40f7fc6ea1f74077a284bbc6891ab7cf66f62c15af3f149c011366843e88a0b6",
		"Unexpected Hono snapshot",
	);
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
		const report: StatefulRepairReport = {
			schema: statefulRepairSchema,
			generatedAt: new Date().toISOString(),
			revision,
			hono,
			fixtureHash: treeHash(fixture),
			runtime: {
				point: runtimePoint.id,
				baseDisk: runtimePoint.disks.boot,
				worker: worker.name,
				cpus: worker.cpus,
				memoryBytes: worker.memoryTotal,
			},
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
		const seed = { ...snapshot.files, ...fixture };
		const store = await makeStore(seed);
		const trunk = { repo: "ejs-trunk" };
		const tip = async () => ({
			head: await store.readHead(trunk),
			treeHash: treeHash(await store.readTree(trunk)),
		});
		await store.importRepo({ name: trunk.repo });
		report.tips.base = await tip();
		const base = await store.readTree(trunk);
		assert.equal(treeHash(base), treeHash(seed));

		async function branch(repo: "a" | "b", files: Tree) {
			await store.forkRepo({ from: trunk.repo, to: repo });
			const from = await store.readHead({ repo });
			const { commit } = await store.commitFiles({ repo, files });
			report.branches[repo] = { from, commit };
			return store.readTree({ repo });
		}
		const a = await branch("a", edits.a);
		const b = await branch("b", edits.b);
		assert.equal(treeHash(a), treeHash({ ...base, ...edits.a }));
		assert.equal(treeHash(b), treeHash({ ...base, ...edits.b }));

		let failureCapture: FailureCapture | undefined;
		async function merge(
			task: "a" | "b" | "repair",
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
			report.tips[
				task === "a" ? "afterA" : task === "b" ? "afterB" : "afterRepair"
			] = after;
			report.merges[task === "b" ? "combined" : task] = outcome.status;
			assert.ok(captured, `no ${task} gate input`);
			return { outcome, after, files: captured };
		}

		const mergedA = await merge("a", gate);
		assert.equal(mergedA.outcome.status, "merged");
		const mergedB = await merge("b", async (files) => {
			failureCapture = await captureFailureGate(client, files, (point) => {
				capturePointId = point.id;
			});
			return failureCapture.result;
		});
		assert.equal(mergedB.outcome.status, "failed");
		assert.deepEqual(report.tips.afterB, report.tips.afterA);
		assert.ok(failureCapture, "no captured failure machine");
		const capturePoint = failureCapture.capturePoint;
		capturePointId = capturePoint.id;
		assert.equal(capturePoint.kind, "oci");
		assert.ok(capturePoint.disks.boot);
		report.failure = {
			...failureCapture.run,
			machine: failureCapture.machine.id,
			disk: failureCapture.spec.bootDiskId ?? "",
			observedDisk: failureCapture.spec.observedBootDiskId ?? "",
			worker: failureCapture.spec.worker ?? "",
			cpus: Number(failureCapture.spec.cpus),
			memoryMiB: Number(failureCapture.spec.memoryMiB),
			networkDevices: Number(failureCapture.spec.networkDeviceCount),
			treeHash: treeHash(mergedB.files),
			testHash: treeHash({ [testPath]: mergedB.files[testPath] }),
			bundle: failureCapture.spec.bundleSha256 ?? "",
		};
		report.capture = {
			point: capturePoint.id,
			ofMachine: capturePoint.of,
			bootDisk: capturePoint.disks.boot,
			ready: capturePoint.ready,
			doubtful: Boolean(capturePoint.doubtful),
			failed: Boolean(capturePoint.failed),
		};

		const network = await client.network.create({
			name: `tributary-repair-${randomUUID()}`,
		});
		networkId = network.id;
		const captureBoot = await client.disk.get(capturePoint.disks.boot!);
		const forkDisk = await client.disk.copy(
			captureBoot.id,
			{
				name: `tributary-repair-${randomUUID()}`,
				labels: { "tributary/role": "stateful-repair-boot" },
			},
			{ wait: true },
		);
		try {
			const resume = await client.image.point(capturePoint, {
				disk: forkDisk,
				signal: AbortSignal.timeout(30_000),
			});
			forkMachine = await client.machine.create({
				name: `tributary-repair-${randomUUID()}`,
				labels: { "tributary/role": "stateful-repair-fork" },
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

		const reproduction = await runBunVerification(client, forkMachine);
		await client.machine.fs.write(
			forkMachine,
			`/tributary/work/${limits}`,
			edits.repair[limits],
			{ mode: 0o644, user: "root" },
		);
		const repairRun = await runBunVerification(client, forkMachine);
		const extracted = await client.machine.fs.readText(
			forkMachine,
			`/tributary/work/${limits}`,
			{ user: "root" },
		);

		// Preserve the rejected branch's ancestry: the repair is a child of B,
		// not a fresh trunk branch that quietly drops B from the merge graph.
		await store.forkRepo({ from: "b", to: "repair" });
		const repairFrom = await store.readHead({ repo: "repair" });
		const { commit: repairCommit } = await store.commitFiles({
			repo: "repair",
			files: { [limits]: extracted },
		});
		report.branches.repair = { from: repairFrom, commit: repairCommit };
		let pristineRepair: ReturnType<typeof attempt> | undefined;
		const mergedRepair = await merge("repair", async (files) => {
			const result = await gate(files);
			const spec = result.evidence.spec;
			assert.ok(spec?.machineId && spec.bootDiskId);
			const cleanup = {
				machineGone: await gone(client.machine.get(id.machine(spec.machineId))),
				bootDiskGone: await gone(client.disk.get(id.disk(spec.bootDiskId))),
			};
			pristineRepair = attempt("serial", "repair", files, result, cleanup);
			return result;
		});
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
				path: limits,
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
		checkStatefulRepair(report);
		mkdirSync(dirname(out), { recursive: true });
		const file = openSync(out, "wx", 0o600);
		try {
			writeFileSync(file, JSON.stringify(report, null, 2) + "\n");
		} finally {
			closeSync(file);
		}
		console.log(`Stateful repair evidence: ${out}`);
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
	console.error("Stateful repair inconclusive:", (error as Error).message);
	process.exitCode = 1;
});
