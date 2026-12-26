import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { connect, failed } from "virtax";

const OUT =
	process.env.VIRTAX_SMOKE_EVIDENCE ?? "eval_results/virtax-smoke.json";

function requiredEnv(name: string): string {
	const value = process.env[name];
	if (!value)
		throw new Error(`${name} is required (put it in .env or export it)`);
	return value;
}

async function main() {
	const { makeSandboxGate, resetVirtaxSandboxForTests } =
		await import("../server/sandbox");
	const endpoint = requiredEnv("VIRTAX_API");
	requiredEnv("VIRTAX_API_KEY");
	process.env.TRIBUTARY_SANDBOX = "virtax";
	const gate = makeSandboxGate();
	if (!gate) throw new Error("virtax sandbox gate was not enabled");

	const started = Date.now();
	const result = await gate({
		"package.json": JSON.stringify({ name: "virtax-smoke", version: "0.0.0" }),
		"src/index.js": "exports.answer = 42;\n",
		"verify.cjs":
			"const { answer } = require('./src/index.js');\n" +
			"if (answer !== 42) throw new Error('bad answer');\n" +
			"console.log('virtax verification ok');\n",
	});
	if (!result.ok) {
		throw new Error(result.reason ?? "virtax gate failed");
	}

	const spec = result.evidence.spec ?? {};
	const machineId = spec.machineId;
	const baseDiskId = spec.baseDiskId;
	const bootDiskId = spec.bootDiskId;
	if (!machineId || !baseDiskId || !bootDiskId) {
		throw new Error(
			`virtax machine/disk ids missing from gate spec: ${JSON.stringify(spec)}`,
		);
	}

	const client = await connect({
		endpoint,
		apiKey: requiredEnv("VIRTAX_API_KEY"),
	});
	const machineGone = await client.machine
		.get(machineId as `mch_${string}`)
		.then(() => false)
		.catch((err) => {
			if (failed(err, "missing")) return true;
			throw err;
		});
	const bootDiskGone = await client.disk
		.get(bootDiskId as `dsk_${string}`)
		.then(() => false)
		.catch((err) => {
			if (failed(err, "missing")) return true;
			throw err;
		});
	const baseDisk = await client.disk.get(baseDiskId as `dsk_${string}`);
	if (!machineGone) throw new Error(`gate machine ${machineId} still exists`);
	if (!bootDiskGone) {
		throw new Error(`copy-on-write boot disk ${bootDiskId} still exists`);
	}
	if (!baseDisk.ready)
		throw new Error(`base image disk ${baseDiskId} is not ready`);

	const evidence = {
		schema: "tributary.virtax-smoke/v1",
		at: new Date().toISOString(),
		wallTimeMs: Date.now() - started,
		gate: result.evidence,
		readback: {
			machineId,
			baseDiskId,
			bootDiskId,
			machineGone,
			bootDiskGone,
			baseDiskReady: baseDisk.ready,
			baseDiskImage:
				baseDisk.from && "image" in baseDisk.from
					? baseDisk.from.image
					: undefined,
		},
	};
	mkdirSync(dirname(OUT), { recursive: true });
	writeFileSync(OUT, JSON.stringify(evidence, null, 2));
	await client.close();
	await resetVirtaxSandboxForTests();
	console.log(
		JSON.stringify(
			{ ok: true, out: OUT, readback: evidence.readback },
			null,
			2,
		),
	);
}

main().catch((err) => {
	console.error(err instanceof Error ? err.message : err);
	process.exit(1);
});
