import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const OUT =
	process.env.ARCHIL_RUNTIME_EVIDENCE ?? "eval_results/archil-runtime.json";
const BUN_VERSION = process.env.ARCHIL_BUN_VERSION ?? "1.4.5";
const BUN_KEY = "tributary/tools/bun";

async function main() {
	const { getArchilDisk } = await import("../server/sandbox");
	const disk = await getArchilDisk();
	const alreadyPresent = await disk.objectExists(BUN_KEY);
	const base = `https://github.com/oven-sh/bun/releases/download/bun-v${BUN_VERSION}`;
	const install = [
		"set -eu",
		"rm -rf /tmp/tributary-bun",
		"mkdir -p /tmp/tributary-bun /mnt/archil/tributary/tools",
		"cd /tmp/tributary-bun",
		`curl -fsSLo bun.zip '${base}/bun-linux-x64.zip'`,
		`curl -fsSLo SHASUMS256.txt '${base}/SHASUMS256.txt'`,
		"expected=$(awk '$2==\"bun-linux-x64.zip\" {print $1}' SHASUMS256.txt)",
		'test -n "$expected"',
		'echo "$expected  bun.zip" | sha256sum -c -',
		"python3 -c \"import zipfile; zipfile.ZipFile('bun.zip').extractall('.')\"",
		`install -m 0755 bun-linux-x64/bun /mnt/archil/${BUN_KEY}`,
		`/mnt/archil/${BUN_KEY} --version`,
	].join(" && ");
	const started = Date.now();
	const result = await disk.exec(install);
	if (result.exitCode !== 0) {
		throw new Error(
			`Bun provisioning failed with exit ${result.exitCode}: ${result.stderr || result.stdout}`,
		);
	}
	const verifyCommand = {
		command: `/mnt/archil/${BUN_KEY}`,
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
		schema: "tributary.archil-runtime/v1",
		at: new Date().toISOString(),
		diskId: disk.id,
		diskName: disk.name,
		bunVersion: BUN_VERSION,
		bunKey: BUN_KEY,
		alreadyPresent,
		provisioningDurationMs: Date.now() - started,
		provisioningStdout: result.stdout,
		provisioningStderr: result.stderr,
		serverTiming: result.timing,
		verifyCommand,
		verifyCommandEnv: JSON.stringify(verifyCommand),
	};
	await disk.putObject(
		"tributary/runtime/bun.json",
		JSON.stringify(evidence, null, 2),
		"application/json",
	);
	mkdirSync(dirname(OUT), { recursive: true });
	writeFileSync(OUT, JSON.stringify(evidence, null, 2));
	console.log(
		JSON.stringify(
			{ ok: true, out: OUT, verifyCommandEnv: evidence.verifyCommandEnv },
			null,
			2,
		),
	);
}

main().catch((err) => {
	console.error(err instanceof Error ? err.message : err);
	process.exit(1);
});
