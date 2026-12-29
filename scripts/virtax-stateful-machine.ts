import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
	failed,
	id,
	type Client as VirtaxClient,
	type OciMachine,
} from "virtax";
import {
	ARCHIL_EXTRACT_SOURCE,
	buildVirtaxGateBundle,
	createVirtaxGateMachine,
	GATE_FILENAME,
	parseGateStdout,
} from "../server/sandbox";
import type { SandboxGateOptions, SandboxGateResult } from "../src/merge";
import {
	continuityProbeSource,
	type ProbePair,
	type ProbeState,
} from "./virtax-stateful-repair-evidence";

export const probeStateSource = `const http = require("http");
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

export const egressProbeSource = `const net = require("net");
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

export function decode(bytes: Uint8Array): string {
	return new TextDecoder().decode(bytes);
}

export function sleep(ms: number) {
	return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

export function sha256(text: string) {
	return createHash("sha256").update(text).digest("hex");
}

export async function gone(lookup: Promise<unknown>) {
	try {
		await lookup;
		return false;
	} catch (error) {
		if (failed(error, "missing")) return true;
		throw error;
	}
}

export async function removeMachineAndBoot(
	client: VirtaxClient,
	machine: OciMachine,
) {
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

export async function probeState(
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
	assert.match(parsed.token, /^memory-probe-[0-9]+-[a-f0-9]{16}$/);
	return parsed;
}

export async function waitProbeState(
	client: VirtaxClient,
	machine: OciMachine,
) {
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

export async function probePair(
	client: VirtaxClient,
	machine: OciMachine,
): Promise<ProbePair> {
	const first = await waitProbeState(client, machine);
	await sleep(350);
	const second = await probeState(client, machine);
	return { first, second };
}

export async function egressProbe(client: VirtaxClient, machine: OciMachine) {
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

export async function waitControlledEgress(
	client: VirtaxClient,
	machine: OciMachine,
) {
	const deadline = Date.now() + 8_000;
	let latest = await egressProbe(client, machine);
	while (latest.tcp443 !== "open" && Date.now() < deadline) {
		await sleep(250);
		latest = await egressProbe(client, machine);
	}
	return latest;
}

export interface CapturedGateExecution {
	stdout: string;
	stderr: string;
	exitCode: number;
	verification?: SandboxGateResult["evidence"]["verification"];
}

export interface CapturedGate {
	result: SandboxGateResult;
	machine: OciMachine;
	capturePoint: Awaited<ReturnType<VirtaxClient["machine"]["capture"]>>;
	spec: Record<string, string>;
	beforeCapture: ProbePair;
	cleanup: { machineGone: boolean; bootDiskGone: boolean };
	stdout: string;
	stderr: string;
	exitCode: number;
	durationMs: number;
}

export async function captureGate(
	client: VirtaxClient,
	files: Record<string, string>,
	options?: SandboxGateOptions,
	onCapture?: (point: CapturedGate["capturePoint"]) => void,
	validateExecution?: (execution: CapturedGateExecution) => void,
): Promise<CapturedGate> {
	const started = Date.now();
	const runId = randomUUID();
	const spec: Record<string, string> = {
		verificationCommandSource: options?.trustedVerification
			? "challenge"
			: process.env.TRIBUTARY_VERIFY_COMMAND
				? "operator"
				: "repository",
		candidateVerificationConfig: Object.hasOwn(files, ".tributary-verify.json")
			? "stripped-untrusted"
			: "absent",
	};
	let machine: OciMachine | undefined;
	try {
		machine = await createVirtaxGateMachine(client, runId, spec);
		const bundle = buildVirtaxGateBundle(files, options);
		spec.bundleSha256 = createHash("sha256").update(bundle).digest("hex");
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
		validateExecution?.({
			stdout: parsed.clean.trim(),
			stderr: rawStderr.trim(),
			exitCode: gate.code,
			verification: parsed.verification,
		});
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
		const bootDisk = spec.bootDiskId;
		await removeMachineAndBoot(client, machine);
		const cleanup = {
			machineGone: await gone(client.machine.get(machine.id)),
			bootDiskGone: bootDisk
				? await gone(client.disk.get(id.disk(bootDisk)))
				: false,
		};
		spec.lifecycle = "failure captured; original machine and copy disk removed";
		spec.cleanup =
			cleanup.machineGone && cleanup.bootDiskGone
				? "machine stopped and removed with its copy-on-write boot disk"
				: "failed";
		const durationMs = Date.now() - started;
		return {
			result: {
				ok: gate.code === 0,
				reason:
					gate.code === 0
						? undefined
						: "merged tree failed in captured virtax machine",
				evidence: {
					provider: "virtax",
					spec,
					output: [parsed.clean.trim(), rawStderr.trim()]
						.filter(Boolean)
						.join("\n"),
					stdout: parsed.clean.trim(),
					stderr: rawStderr.trim(),
					exitCode: gate.code,
					durationMs,
					verification: parsed.verification,
				},
			},
			machine,
			capturePoint,
			spec,
			beforeCapture,
			cleanup,
			stdout: parsed.clean.trim(),
			stderr: rawStderr.trim(),
			exitCode: gate.code,
			durationMs,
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
