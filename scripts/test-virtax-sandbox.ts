import assert from "node:assert/strict";
import { gunzipSync } from "node:zlib";
import { connect, type Client as VirtaxClient } from "virtax";
import { control } from "virtax/testing";
import {
	assertVirtaxRelativePath,
	buildVirtaxGateBundle,
	createVirtaxGateMachine,
	makeSandboxGate,
	resetVirtaxSandboxForTests,
	sandboxProvider,
} from "../server/sandbox";

let failures = 0;

function check(name: string, cond: boolean, detail = "") {
	if (cond) {
		console.log(`  ✅ ${name}`);
	} else {
		failures++;
		console.log(`  ❌ ${name} ${detail}`);
	}
}

function unpackedBundle(files: Record<string, string>) {
	return JSON.parse(
		Buffer.from(gunzipSync(buildVirtaxGateBundle(files))).toString("utf8"),
	) as {
		schema: string;
		files: Record<string, string>;
		gate: string;
	};
}

function providerSelectionChecks() {
	console.log("Case: provider selection is explicit");
	const previousProvider = process.env.TRIBUTARY_SANDBOX;
	delete process.env.TRIBUTARY_SANDBOX;
	check(
		"virtax is opt-in, not implicit",
		sandboxProvider() !== "virtax",
		sandboxProvider(),
	);
	process.env.TRIBUTARY_SANDBOX = "virtax";
	check(
		"TRIBUTARY_SANDBOX=virtax selects the virtax provider",
		sandboxProvider() === "virtax",
		sandboxProvider(),
	);
	if (previousProvider === undefined) delete process.env.TRIBUTARY_SANDBOX;
	else process.env.TRIBUTARY_SANDBOX = previousProvider;
}

function bundleChecks() {
	console.log(
		"\nCase: compressed virtax bundle carries files, gate, and verify overlay",
	);
	const previousVerify = process.env.TRIBUTARY_VERIFY_COMMAND;
	process.env.TRIBUTARY_VERIFY_COMMAND = JSON.stringify({
		command: "node verify.cjs",
		timeoutMs: 1000,
	});
	const bundle = unpackedBundle({
		"package.json": JSON.stringify({ name: "fixture" }),
		"src/index.js": "exports.x = 1;\n",
		".tributary-verify.json": JSON.stringify({
			command: "node",
			args: ["attacker-verify.cjs"],
		}),
	});
	check(
		"schema is versioned",
		bundle.schema === "tributary.virtax-gate-input/v1",
	);
	check(
		"nested source file is present",
		bundle.files["src/index.js"] === "exports.x = 1;\n",
	);
	check("gate source is present", bundle.gate.includes("walk"));
	check(
		"verification overlay is injected",
		JSON.parse(bundle.files[".tributary-verify.json"]).command ===
			"node verify.cjs",
	);
	if (previousVerify === undefined) delete process.env.TRIBUTARY_VERIFY_COMMAND;
	else process.env.TRIBUTARY_VERIFY_COMMAND = previousVerify;

	delete process.env.TRIBUTARY_VERIFY_COMMAND;
	const fallbackBundle = unpackedBundle({
		"package.json": JSON.stringify({ name: "fixture" }),
		"verify.cjs": "console.log('repository verification');\n",
		".tributary-verify.json": JSON.stringify({
			command: "node",
			args: ["attacker-verify.cjs"],
		}),
	});
	check(
		"candidate verify config is stripped without an operator command",
		fallbackBundle.files[".tributary-verify.json"] === undefined,
		JSON.stringify(fallbackBundle.files),
	);
	if (previousVerify === undefined) delete process.env.TRIBUTARY_VERIFY_COMMAND;
	else process.env.TRIBUTARY_VERIFY_COMMAND = previousVerify;

	console.log("\nCase: virtax workspace paths are constrained");
	for (const path of ["../escape", "/absolute", "nested/../escape", ""]) {
		let rejected = false;
		try {
			assertVirtaxRelativePath(path);
		} catch {
			rejected = true;
		}
		check(`rejects ${JSON.stringify(path)}`, rejected);
	}
	check(
		"accepts a nested relative file",
		(() => {
			try {
				assertVirtaxRelativePath("src/index.js");
				return true;
			} catch {
				return false;
			}
		})(),
	);
}

async function fakeControlPlaneChecks() {
	console.log("\nCase: gate runs through the virtax control API fake");
	const marker = "__TRIBUTARY_GATE_RESULT__";
	const observed = {
		bundleSchema: false,
		nestedFileMaterialized: false,
		gateMaterialized: false,
		gateCwd: false,
	};
	const verification = {
		command: "node verify.cjs",
		exitCode: 0,
		durationMs: 3,
		timedOut: false,
		stdout: "verify ok\n",
		stderr: "",
	};
	const cluster = await control({
		exec: (exec, files) => {
			const command = exec.command.join(" ");
			if (exec.cwd === "/tributary" && command === "node extract.cjs") {
				const packed = files.get("/tributary/bundle.json.gz")?.bytes;
				if (!packed) return { errors: "bundle missing\n", code: 1 };
				const bundle = JSON.parse(
					Buffer.from(gunzipSync(Buffer.from(packed))).toString("utf8"),
				) as {
					schema: string;
					files: Record<string, string>;
					gate: string;
				};
				observed.bundleSchema =
					bundle.schema === "tributary.virtax-gate-input/v1";
				files.set("/tributary/work", { type: "ENTRY_TYPE_DIRECTORY" });
				for (const [name, content] of Object.entries(bundle.files)) {
					files.set(`/tributary/work/${name}`, {
						type: "ENTRY_TYPE_FILE",
						bytes: Buffer.from(String(content)),
					});
				}
				files.set("/tributary/work/.tributary-gate.mjs", {
					type: "ENTRY_TYPE_FILE",
					bytes: Buffer.from(bundle.gate),
				});
				return {
					output: `materialized ${Object.keys(bundle.files).length} files\n`,
					code: 0,
				};
			}
			if (
				exec.cwd === "/tributary/work" &&
				command === "node --experimental-vm-modules .tributary-gate.mjs"
			) {
				observed.gateCwd = true;
				observed.nestedFileMaterialized =
					files.get("/tributary/work/src/index.js")?.bytes?.toString() ===
					"exports.x = 1;\n";
				observed.gateMaterialized =
					files.get("/tributary/work/.tributary-gate.mjs")?.bytes !== undefined;
				return {
					output: `sandbox gate: checked 2 file(s), ran node verify.cjs\n${marker}${JSON.stringify({ bad: 0, verify: verification })}\n`,
					code: 0,
				};
			}
			return {
				errors: `unexpected exec ${exec.cwd ?? ""}: ${command}\n`,
				code: 1,
			};
		},
	});

	const previous = {
		api: process.env.VIRTAX_API,
		key: process.env.VIRTAX_API_KEY,
		provider: process.env.TRIBUTARY_SANDBOX,
		point: process.env.VIRTAX_GATE_POINT_ID,
	};
	process.env.VIRTAX_API = "127.0.0.1";
	process.env.VIRTAX_API_KEY = "test-key";
	process.env.TRIBUTARY_SANDBOX = "virtax";
	try {
		await resetVirtaxSandboxForTests();
		const gate = makeSandboxGate();
		check("sandbox gate is constructed", gate !== undefined);
		if (!gate) return;
		const input = {
			"package.json": JSON.stringify({ name: "fixture" }),
			"src/index.js": "exports.x = 1;\n",
		};
		const result = await gate(input);
		check("fake gate succeeds", result.ok, result.reason ?? "");
		check("bundle schema reached the machine", observed.bundleSchema);
		check("nested file reached the machine", observed.nestedFileMaterialized);
		check("gate source reached the machine", observed.gateMaterialized);
		check("gate ran in the materialized work directory", observed.gateCwd);
		check("provider is virtax", result.evidence.provider === "virtax");
		check("exit code is preserved", result.evidence.exitCode === 0);
		check(
			"verification evidence is preserved",
			result.evidence.verification?.command === "node verify.cjs" &&
				result.evidence.verification.stdout === "verify ok\n",
		);
		check(
			"machine and disk ids are evidence",
			/^mch_/.test(result.evidence.spec?.machineId ?? "") &&
				/^dsk_/.test(result.evidence.spec?.baseDiskId ?? "") &&
				/^dsk_/.test(result.evidence.spec?.bootDiskId ?? "") &&
				result.evidence.spec?.baseDiskId !== result.evidence.spec?.bootDiskId,
			JSON.stringify(result.evidence.spec),
		);
		check(
			"bundle hash and file count are evidence",
			/^[0-9a-f]{64}$/.test(result.evidence.spec?.bundleSha256 ?? "") &&
				result.evidence.spec?.fileCount === "2",
		);
		check(
			"observed machine facts are evidence",
			Boolean(result.evidence.spec?.worker) &&
				result.evidence.spec?.networkDeviceCount === "0" &&
				result.evidence.spec?.observedBootDiskId ===
					result.evidence.spec?.bootDiskId,
			JSON.stringify(result.evidence.spec),
		);
		check(
			"cleanup is evidence",
			(result.evidence.spec?.cleanup ?? "").includes("removed"),
		);

		const methods = cluster.server.calls.map((call) => call.method);
		for (const method of [
			"Disk.FromImage",
			"Disk.Copy",
			"Machine.Create",
			"Fs.Mkdir",
			"Fs.Write",
			"Inside.Exec",
			"Machine.Stop",
			"Machine.Remove",
			"Disk.Remove",
		]) {
			check(`control API saw ${method}`, methods.includes(method));
		}
		check(
			"no network was created for the gate",
			!methods.includes("Network.Create"),
		);
		check(
			"materialize and gate were separate execs",
			methods.filter((method) => method === "Inside.Exec").length === 2,
		);
		const createRequest = cluster.server.calls.find(
			(call) => call.method === "Machine.Create",
		)?.request as { devices?: unknown[] } | undefined;
		check(
			"machine request adds no network device",
			createRequest?.devices === undefined ||
				createRequest.devices.length === 0,
		);

		const second = await gate(input);
		check("second fake gate succeeds", second.ok, second.reason ?? "");
		check(
			"base image disk is reused across gates",
			cluster.server.calls.filter((call) => call.method === "Disk.FromImage")
				.length === 1,
		);
		check(
			"each gate gets a fresh copy-on-write boot disk",
			cluster.server.calls.filter((call) => call.method === "Disk.Copy")
				.length === 2,
		);

		const pointClient = await connect({
			endpoint: "127.0.0.1",
			apiKey: "test-key",
		});
		let pointId = "";
		let pointBootDiskId = "";
		try {
			const pointSourceDisk = await pointClient.disk.fromImage(
				"docker.io/library/node:22-alpine",
				{ name: "point-source" },
				{ wait: true },
			);
			const pointSource = await pointClient.machine.create({
				name: "point-source",
				from: await pointClient.image.oci(pointSourceDisk),
				command: ["node"],
				args: ["-e", "setInterval(() => {}, 1000)"],
				cpus: 1,
				memory: 1024 ** 3,
			});
			const point = await pointClient.machine.capture(
				pointSource,
				{ name: "gate-runtime-point" },
				{ wait: true },
			);
			pointId = point.id;
			pointBootDiskId = point.disks.boot ?? "";
		} finally {
			await pointClient.close();
		}

		const copiesBeforePointGate = cluster.server.calls.filter(
			(call) => call.method === "Disk.Copy",
		).length;
		const imagesBeforePointGate = cluster.server.calls.filter(
			(call) => call.method === "Disk.FromImage",
		).length;
		process.env.VIRTAX_GATE_POINT_ID = pointId;
		const pointResult = await gate(input);
		check(
			"point-resumed fake gate succeeds",
			pointResult.ok,
			pointResult.reason ?? "",
		);
		check(
			"point id and workspace are evidence",
			pointResult.evidence.spec?.pointId === pointId &&
				(pointResult.evidence.spec?.workspace ?? "").includes(
					"resumed from captured point",
				),
			JSON.stringify(pointResult.evidence.spec),
		);
		check(
			"point gate copies the frozen point boot disk",
			pointResult.evidence.spec?.baseDiskId === pointBootDiskId &&
				pointResult.evidence.spec?.bootDiskId !== pointBootDiskId &&
				cluster.server.calls.filter((call) => call.method === "Disk.Copy")
					.length ===
					copiesBeforePointGate + 1,
			JSON.stringify(pointResult.evidence.spec),
		);
		check(
			"point gate does not rebuild the base image disk",
			cluster.server.calls.filter((call) => call.method === "Disk.FromImage")
				.length === imagesBeforePointGate,
		);
		check(
			"point-resumed observed facts are evidence",
			Boolean(pointResult.evidence.spec?.worker) &&
				pointResult.evidence.spec?.networkDeviceCount === "0" &&
				pointResult.evidence.spec?.observedBootDiskId ===
					pointResult.evidence.spec?.bootDiskId,
			JSON.stringify(pointResult.evidence.spec),
		);
	} finally {
		await resetVirtaxSandboxForTests();
		await cluster.close();
		if (previous.api === undefined) delete process.env.VIRTAX_API;
		else process.env.VIRTAX_API = previous.api;
		if (previous.key === undefined) delete process.env.VIRTAX_API_KEY;
		else process.env.VIRTAX_API_KEY = previous.key;
		if (previous.provider === undefined) delete process.env.TRIBUTARY_SANDBOX;
		else process.env.TRIBUTARY_SANDBOX = previous.provider;
		if (previous.point === undefined) delete process.env.VIRTAX_GATE_POINT_ID;
		else process.env.VIRTAX_GATE_POINT_ID = previous.point;
	}
}

const STUB_BASE = "dsk_base000000000000";
const STUB_COPY = "dsk_copy000000000000";
const STUB_MACHINE = "mch_gate00000000000";

interface CreateFault {
	name: string;
	devices?: unknown[];
	until?: () => Promise<unknown>;
	create?: () => Promise<unknown>;
	readyFails?: boolean;
	copyReturnsId?: string;
	want: RegExp;
	events: string[];
}

/**
 * Ordered cleanup events recorded by a minimal injected client. The
 * control-plane fake cannot misreport a machine's own devices, so the
 * create-validation fault cases drive createVirtaxGateMachine directly.
 */
function stubVirtaxClient(fault: CreateFault) {
	const events: string[] = [];
	const running = {
		kind: "oci",
		id: STUB_MACHINE,
		phase: "running",
		on: "worker-1",
		cpus: 1,
		memory: 1024 ** 3,
		devices: fault.devices ?? [
			{ kind: "block", name: "block0", disk: STUB_COPY, boot: true },
		],
	};
	const client = {
		disk: {
			get: async () => ({ id: STUB_BASE, ready: true }),
			copy: async () => ({ id: fault.copyReturnsId ?? STUB_COPY }),
			remove: async (ref: unknown) => {
				events.push(`disk:${ref}`);
			},
		},
		image: {
			oci: async (d: { id: string }) => ({ kind: "oci", disk: d.id }),
		},
		machine: {
			create: async () => {
				if (fault.create) return fault.create();
				return { id: STUB_MACHINE, kind: "oci" };
			},
			until: async () => {
				if (fault.until) return fault.until();
				return running;
			},
			stop: async () => {
				events.push("stop");
			},
			remove: async (_m: unknown, options?: { disks?: string }) => {
				events.push(
					options?.disks
						? `remove-machine-${options.disks}`
						: "remove-machine-only",
				);
			},
		},
		waitForReady: async (thing: { id: string }) => {
			if (fault.readyFails) throw new Error("not-ready");
			return { ...thing, ready: true };
		},
	} as unknown as VirtaxClient;
	return { client, events };
}

async function createFaultChecks() {
	console.log("\nCase: create validates the machine readback and owns cleanup");
	const previous = {
		boot: process.env.VIRTAX_BOOT_DISK_ID,
		point: process.env.VIRTAX_GATE_POINT_ID,
	};
	process.env.VIRTAX_BOOT_DISK_ID = STUB_BASE;
	delete process.env.VIRTAX_GATE_POINT_ID;
	const goodBoot = {
		kind: "block",
		name: "block0",
		disk: STUB_COPY,
		boot: true,
	};
	const ownedCleanup = ["stop", "remove-machine-only", `disk:${STUB_COPY}`];
	const cases: CreateFault[] = [
		{
			name: "unexpected NIC",
			devices: [goodBoot, { kind: "net", name: "net0", network: "net_x" }],
			want: /unexpected virtax gate devices/,
			events: ownedCleanup,
		},
		{
			name: "extra block device",
			devices: [goodBoot, { kind: "block", name: "block1", disk: "dsk_x" }],
			want: /unexpected virtax gate devices/,
			events: ownedCleanup,
		},
		{
			name: "foreign boot disk",
			devices: [{ ...goodBoot, disk: "dsk_other00000000000" }],
			want: /unexpected virtax gate devices/,
			events: ownedCleanup,
		},
		{
			name: "missing worker metadata",
			until: async () => ({
				kind: "oci",
				id: STUB_MACHINE,
				phase: "running",
				on: "",
				cpus: 1,
				memory: 1024 ** 3,
				devices: [goodBoot],
			}),
			want: /incomplete virtax machine readback/,
			events: ownedCleanup,
		},
		{
			name: "machine.create fails",
			create: async () => {
				throw new Error("quota exceeded");
			},
			want: /quota exceeded/,
			events: [`disk:${STUB_COPY}`],
		},
		{
			name: "boot disk waitForReady fails after copy",
			readyFails: true,
			want: /not-ready/,
			events: [`disk:${STUB_COPY}`],
		},
		{
			name: "copy returns the base id",
			copyReturnsId: STUB_BASE,
			want: /invalid virtax boot disk copy/,
			events: [],
		},
		{
			name: "running wait fails",
			until: async () => {
				throw new Error("wait aborted");
			},
			want: /wait aborted/,
			events: ownedCleanup,
		},
	];
	try {
		for (const fault of cases) {
			await resetVirtaxSandboxForTests();
			const stub = stubVirtaxClient(fault);
			const spec: Record<string, string> = {};
			await assert.rejects(
				createVirtaxGateMachine(stub.client, `stub-${fault.name}`, spec),
				fault.want,
			);
			assert.deepEqual(stub.events, fault.events);
			check(`${fault.name}: owned-resource cleanup only`, true);
		}
	} finally {
		await resetVirtaxSandboxForTests();
		if (previous.boot === undefined) delete process.env.VIRTAX_BOOT_DISK_ID;
		else process.env.VIRTAX_BOOT_DISK_ID = previous.boot;
		if (previous.point === undefined) delete process.env.VIRTAX_GATE_POINT_ID;
		else process.env.VIRTAX_GATE_POINT_ID = previous.point;
	}
}

async function main() {
	console.log("🧪 virtax sandbox harness\n");
	providerSelectionChecks();
	bundleChecks();
	await fakeControlPlaneChecks();
	await createFaultChecks();
	if (failures > 0) {
		console.error(`\n${failures} virtax sandbox check(s) failed`);
		process.exit(1);
	}
	console.log("\n✅ virtax sandbox harness passed");
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
