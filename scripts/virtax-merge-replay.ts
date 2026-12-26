import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { connect, failed, id } from "virtax";
import { readRepoSnapshot } from "../server/repo-snapshot";
import {
	makeSandboxGate,
	resetVirtaxSandboxForTests,
	sandboxProvider,
} from "../server/sandbox";
import { HONO_TARGET_COMMIT } from "./hono-target";
import {
	checkReplay,
	schema,
	type ReplayReport,
} from "./virtax-replay-evidence";
import { fixture, treeHash, verify } from "./virtax-replay-fixture";
import { replayScenario } from "./virtax-replay-scenario";

function required(key: string) {
	const value = process.env[key];
	if (!value) throw new Error(`${key} is required`);
	return value;
}

function cleanRevision(cwd: string, strict = false) {
	const git = (...args: string[]) =>
		execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
	const status = git("status", "--porcelain", ...(strict ? ["--ignored"] : []));
	if (status) throw new Error("Replay requires clean source checkouts");
	return git("rev-parse", "HEAD");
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

async function main() {
	if (
		sandboxProvider() !== "virtax" ||
		process.env.VIRTAX_KEEP_MACHINE === "1"
	) {
		throw new Error(
			"Use TRIBUTARY_SANDBOX=virtax with machine cleanup enabled",
		);
	}
	const gate = makeSandboxGate();
	assert.ok(gate);
	const pointId = id.point(required("VIRTAX_GATE_POINT_ID"));
	const target = resolve(required("TRIBUTARY_TARGET_REPO"));
	const out = resolve(required("VIRTAX_REPLAY_EVIDENCE"));
	assert.deepEqual(
		JSON.parse(required("TRIBUTARY_VERIFY_COMMAND")),
		verify,
		"Use the provisioned Hono Bun command",
	);
	const revision = cleanRevision(process.cwd());
	const hono = cleanRevision(target, true);
	assert.equal(hono, HONO_TARGET_COMMIT, "Unexpected Hono revision");
	const snapshot = readRepoSnapshot(target);
	// Pin the actual source subset copied into the guest, not just its size.
	assert.equal(
		treeHash(snapshot.files),
		"40f7fc6ea1f74077a284bbc6891ab7cf66f62c15af3f149c011366843e88a0b6",
		"Unexpected Hono snapshot",
	);
	const client = await connect({
		endpoint: required("VIRTAX_API"),
		apiKey: required("VIRTAX_API_KEY"),
	});
	try {
		const point = await client.point.get(pointId);
		assert.ok(
			point.ready && !point.doubtful && !point.failed && point.kind === "oci",
		);
		assert.ok(
			point.disks.boot && !point.shape.devices.some((d) => d.kind === "net"),
		);
		assert.equal(point.shape.cpus, 1);
		assert.equal(point.shape.memory, 1024 ** 3);
		const workers = await client.node.list({
			kind: "worker",
			membership: "serving",
		});
		assert.equal(workers.length, 1, "This replay requires one serving worker");
		const worker = await client.node.get(workers[0].name);
		assert.ok(worker.health === "alive" && worker.cpus && worker.memoryTotal);
		const report: ReplayReport = {
			schema,
			maxInFlight: 2,
			generatedAt: new Date().toISOString(),
			revision,
			hono,
			fixtureHash: treeHash(fixture),
			runtime: {
				point: point.id,
				baseDisk: point.disks.boot,
				worker: worker.name,
				cpus: worker.cpus,
				memoryBytes: worker.memoryTotal,
			},
			attempts: [],
			tips: {},
			branches: {},
			merges: {},
			pointReady: false,
			baseDiskReady: false,
		};
		mkdirSync(dirname(out), { recursive: true });
		const file = openSync(out, "wx", 0o600);
		try {
			await replayScenario(snapshot.files, report, gate, async (result) => {
				const spec = result.evidence.spec;
				assert.ok(spec?.machineId && spec.bootDiskId);
				const [machineGone, bootDiskGone] = await Promise.all([
					gone(client.machine.get(id.machine(spec.machineId))),
					gone(client.disk.get(id.disk(spec.bootDiskId))),
				]);
				return { machineGone, bootDiskGone };
			});
			const [after, disk] = await Promise.all([
				client.point.get(point.id),
				client.disk.get(point.disks.boot),
			]);
			report.pointReady =
				after.ready &&
				!after.doubtful &&
				!after.failed &&
				after.disks.boot === disk.id;
			report.baseDiskReady = disk.ready && !disk.doubtful;
			checkReplay(report);
		} finally {
			// Preserve partial results on an inconclusive round; never replace a previous run.
			try {
				writeFileSync(file, JSON.stringify(report, null, 2) + "\n");
			} finally {
				closeSync(file);
			}
			console.log(`Evidence: ${out}`);
		}
		console.log(
			"Interaction reproduced twice. Trunk restored after rejection; repair landed.",
		);
	} finally {
		await Promise.all([client.close(), resetVirtaxSandboxForTests()]);
	}
}

main().catch((error) => {
	console.error("Replay inconclusive:", (error as Error).message);
	process.exitCode = 1;
});
