import { createReadStream, existsSync, statSync } from "node:fs";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { connect } from "virtax";

const OUT =
	process.env.VIRTAX_RUNTIME_EVIDENCE ?? "eval_results/virtax-runtime.json";
const BUN_VERSION = process.env.VIRTAX_BUN_VERSION ?? "1.4.5";
const BUN_BINARY =
	process.env.VIRTAX_BUN_BINARY ?? "/tmp/tributary-bun/bun-linux-x64-musl/bun";
const RUNTIME_DISK_NAME =
	process.env.VIRTAX_RUNTIME_DISK_NAME ??
	`tributary-gate-node22-bun-${BUN_VERSION}`;
const RUNTIME_POINT_NAME =
	process.env.VIRTAX_RUNTIME_POINT_NAME ?? `${RUNTIME_DISK_NAME}-point`;

function requiredEnv(name: string): string {
	const value = process.env[name];
	if (!value)
		throw new Error(`${name} is required (put it in .env or export it)`);
	return value;
}

function decode(bytes: Uint8Array): string {
	return new TextDecoder().decode(bytes);
}

async function main() {
	if (!existsSync(BUN_BINARY)) {
		throw new Error(
			`Bun binary not found at ${BUN_BINARY}; download and checksum-verify bun-linux-x64-musl.zip first`,
		);
	}
	const { getVirtaxBootDisk, resetVirtaxSandboxForTests } =
		await import("../server/sandbox");
	const client = await connect({
		endpoint: requiredEnv("VIRTAX_API"),
		apiKey: requiredEnv("VIRTAX_API_KEY"),
	});
	const started = Date.now();
	let machine: Awaited<ReturnType<typeof client.machine.create>> | undefined;
	let machineId: string | undefined;
	let createdRuntimeDisk = false;
	let runtimeDisk:
		| Awaited<ReturnType<typeof client.disk.copy>>
		| Awaited<ReturnType<typeof client.disk.get>>
		| undefined;
	try {
		const labels = {
			"tributary/role": "gate-runtime",
			"tributary/bun-version": BUN_VERSION,
		};
		const existing = await client.disk.list({
			name: RUNTIME_DISK_NAME,
			labels,
		});
		runtimeDisk =
			existing.find((disk) => disk.name === RUNTIME_DISK_NAME) ?? existing[0];
		const alreadyPresent = runtimeDisk !== undefined;
		if (!runtimeDisk) {
			const sourceDisk = process.env.VIRTAX_SOURCE_DISK_ID
				? await client.disk.get(process.env.VIRTAX_SOURCE_DISK_ID)
				: await getVirtaxBootDisk(client);
			runtimeDisk = await client.disk.copy(
				sourceDisk,
				{ name: RUNTIME_DISK_NAME, labels },
				{ wait: true },
			);
			createdRuntimeDisk = true;
		}

		const pointLabels = {
			"tributary/role": "gate-runtime-point",
			"tributary/bun-version": BUN_VERSION,
		};
		const existingPoints = await client.point.list({
			name: RUNTIME_POINT_NAME,
			labels: pointLabels,
		});
		let runtimePoint =
			existingPoints.find((point) => point.name === RUNTIME_POINT_NAME) ??
			existingPoints[0];
		const pointAlreadyPresent = runtimePoint !== undefined;

		if (!runtimePoint) {
			const image = await client.image.oci(runtimeDisk);
			machine = await client.machine.create({
				name: `tributary-runtime-provision-${Date.now()}`,
				labels: {
					"tributary/role": "runtime-provisioning",
				},
				from: image,
				command: ["node"],
				args: ["-e", "setInterval(() => {}, 1000)"],
				cpus: 1,
				memory: 1024 ** 3,
			});
			machineId = machine.id;
			await client.machine.until(machine, "running", {
				signal: AbortSignal.timeout(15_000),
			});
			const bytes = statSync(BUN_BINARY).size;
			if (!alreadyPresent) {
				const bunStream = createReadStream(BUN_BINARY);
				bunStream.setMaxListeners(0);
				await client.machine.fs.write(
					machine,
					"/usr/local/bin/bun",
					bunStream,
					{
						mode: 0o755,
						user: "root",
					},
				);
			}
			const version = await client.machine.exec(
				machine,
				["/usr/local/bin/bun", "--version"],
				{ timeout: 15 },
			);
			const versionText = decode(version.output).trim();
			if (version.code !== 0 || versionText !== BUN_VERSION) {
				throw new Error(
					`Bun self-test failed: exit ${version.code}, stdout=${JSON.stringify(versionText)}, stderr=${JSON.stringify(decode(version.errors))}`,
				);
			}
			const smoke = await client.machine.exec(
				machine,
				["node", "--experimental-vm-modules", "-e", "console.log('node ok')"],
				{ timeout: 15 },
			);
			if (smoke.code !== 0 || !decode(smoke.output).includes("node ok")) {
				throw new Error(
					`Node self-test failed: exit ${smoke.code}: ${decode(smoke.errors) || decode(smoke.output)}`,
				);
			}
			await client.machine.fs.write(
				machine,
				"/tributary-runtime.json",
				JSON.stringify({
					schema: "tributary.virtax-runtime-image/v1",
					bunVersion: BUN_VERSION,
					bunBytes: bytes,
					provisionedAt: new Date().toISOString(),
				}),
				{ mode: 0o644, user: "root" },
			);
			// Capture while the machine is still running: the point carries both
			// the mutated boot disk and the machine state needed for instant resume.
			runtimePoint = await client.machine.capture(
				machine,
				{ name: RUNTIME_POINT_NAME, labels: pointLabels },
				{ wait: true, signal: AbortSignal.timeout(90_000) },
			);
			await client.machine.stop(machine, {
				force: true,
				grace: 1,
				wait: true,
				signal: AbortSignal.timeout(10_000),
			});
			// No disks option: the machine goes away, while its mutated boot disk
			// remains as the reusable runtime image disk.
			await client.machine.remove(machine);
			machine = undefined;
		}

		const verifyCommand = {
			command: "/usr/local/bin/bun",
			args: [
				"test",
				"--jsx-import-source",
				"../../src/jsx",
				"--timeout",
				"10000",
				"runtime-tests/bun",
			],
		};
		const evidence = {
			schema: "tributary.virtax-runtime/v1",
			at: new Date().toISOString(),
			runtimeDiskId: runtimeDisk.id,
			runtimeDiskName: runtimeDisk.name,
			runtimePointId: runtimePoint.id,
			runtimePointName: runtimePoint.name,
			runtimePointReady: runtimePoint.ready,
			bunVersion: BUN_VERSION,
			bunBytes: statSync(BUN_BINARY).size,
			alreadyPresent,
			pointAlreadyPresent,
			createdRuntimeDisk,
			provisioningMachineId: machineId,
			provisioningDurationMs: Date.now() - started,
			verifyCommand,
			verifyCommandEnv: JSON.stringify(verifyCommand),
		};
		mkdirSync(dirname(OUT), { recursive: true });
		writeFileSync(OUT, JSON.stringify(evidence, null, 2));
		console.log(
			JSON.stringify(
				{
					ok: true,
					out: OUT,
					runtimeDiskId: runtimeDisk.id,
					runtimePointId: runtimePoint.id,
					verifyCommandEnv: evidence.verifyCommandEnv,
				},
				null,
				2,
			),
		);
	} catch (err) {
		if (machine) {
			await client.machine
				.stop(machine, {
					force: true,
					grace: 1,
					wait: true,
					signal: AbortSignal.timeout(10_000),
				})
				.catch(() => undefined);
			await client.machine.remove(machine).catch(() => undefined);
		}
		if (createdRuntimeDisk && runtimeDisk) {
			await client.disk.remove(runtimeDisk).catch(() => undefined);
		}
		throw err;
	} finally {
		await client.close();
		await resetVirtaxSandboxForTests();
	}
}

main().catch((err) => {
	console.error(err instanceof Error ? err.message : err);
	process.exit(1);
});
