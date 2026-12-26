import assert from "node:assert/strict";
import type { SandboxGateResult } from "../src/merge";
import { HONO_TARGET_COMMIT } from "./hono-target";
import {
	fixture,
	invariant,
	marker,
	roles,
	testPath,
	treeHash,
	verify,
	type Role,
	type Tree,
} from "./virtax-replay-fixture";

export const schema = "tributary.virtax-merge-replay/v1";
export const command = [verify.command, ...verify.args].join(" ");
export type Cleanup = { machineGone: boolean; bootDiskGone: boolean };
export type Round = "serial" | "forward" | "reverse";

// Persist only the pagination observation and Bun summary, never arbitrary
// guest logs, environment contents or exception messages from the control API.
export function observation(stdout: string, stderr: string) {
	const lines = `${stdout}\n${stderr}`.split(/\r?\n/);
	const matches = lines.filter((line) => line.startsWith(marker));
	let response;
	if (matches.length === 1) {
		try {
			const { pageSize, cap, status, count, excess } = JSON.parse(
				matches[0].slice(marker.length),
			);
			if ([pageSize, cap, status, count, excess].every(Number.isInteger)) {
				response = { pageSize, cap, status, count, excess };
			}
		} catch {
			/* An unreadable observation is not a witnessed failure. */
		}
	}
	const total = (label: string) => {
		const pattern = new RegExp(`^\\s*(\\d+) ${label}\\s*$`);
		const values = lines.flatMap((line) => line.match(pattern)?.slice(1) ?? []);
		return values.length === 1 ? Number(values[0]) : null;
	};
	const failures = lines.filter((line) => line.startsWith("(fail) "));
	return {
		response,
		testTimedOut: lines.some((line) =>
			/this test timed out after \d+ms/i.test(line),
		),
		passed: total("pass"),
		failed: total("fail"),
		namedFailure:
			failures.length > 0 &&
			failures.every(
				(line) =>
					line === `(fail) ${invariant}` ||
					line.startsWith(`(fail) ${invariant} [`),
			),
	};
}

export function attempt(
	round: Round,
	role: Role,
	files: Tree,
	result: SandboxGateResult,
	cleanup: Cleanup,
) {
	const { evidence: e } = result;
	const s = e.spec ?? {};
	const v = e.verification;
	return {
		round,
		role,
		treeHash: treeHash(files),
		testHash: treeHash({ [testPath]: files[testPath] }),
		provider: e.provider,
		point: s.pointId,
		baseDisk: s.baseDiskId,
		machine: s.machineId,
		disk: s.bootDiskId,
		observedDisk: s.observedBootDiskId,
		worker: s.worker,
		cpus: Number(s.cpus),
		memoryMiB: Number(s.memoryMiB),
		networkDevices: /^\d+$/.test(s.networkDeviceCount)
			? Number(s.networkDeviceCount)
			: null,
		bundle: s.bundleSha256,
		source: s.verificationCommandSource,
		candidateConfig: s.candidateVerificationConfig,
		cleaned:
			s.cleanup ===
			"machine stopped and removed with its copy-on-write boot disk",
		...cleanup,
		ok: result.ok,
		exit: e.exitCode,
		durationMs: e.durationMs,
		timedOut: e.timedOut === true || v?.timedOut !== false,
		skipped: v?.skipped !== false,
		command: v?.command,
		verifyExit: v?.exitCode,
		verifyMs: v?.durationMs,
		...observation(v?.stdout ?? "", v?.stderr ?? ""),
	};
}

export type Attempt = ReturnType<typeof attempt>;
export type Tip = { head: string; treeHash: string };
export interface ReplayReport {
	schema: typeof schema;
	maxInFlight: 2;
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
	attempts: Attempt[];
	tips: Partial<Record<"base" | "afterA" | "afterB" | "afterRepair", Tip>>;
	branches: Partial<
		Record<"a" | "b" | "repair", { from: string; commit: string }>
	>;
	merges: Partial<Record<"a" | "combined" | "repair", string>>;
	pointReady: boolean;
	baseDiskReady: boolean;
}

const shape = {
	base: [20, 50],
	a: [40, 50],
	b: [20, 30],
	combined: [40, 30],
	repair: [40, 40],
};

export function checkAttempt(row: Attempt, runtime: ReplayReport["runtime"]) {
	const [pageSize, cap] = shape[row.role];
	const red = row.role === "combined";
	const code = red ? 1 : 0;
	assert.equal(row.provider, "virtax");
	assert.equal(row.point, runtime.point);
	assert.equal(row.baseDisk, runtime.baseDisk);
	assert.equal(row.worker, runtime.worker);
	assert.equal(row.cpus, 1);
	assert.equal(row.memoryMiB, 1024);
	assert.equal(row.networkDevices, 0);
	assert.match(row.machine, /^mch_[a-z0-9]+$/);
	assert.match(row.disk, /^dsk_[a-z0-9]+$/);
	assert.notEqual(row.disk, row.baseDisk);
	assert.equal(row.observedDisk, row.disk);
	assert.match(row.bundle, /^[a-f0-9]{64}$/);
	assert.match(row.treeHash, /^[a-f0-9]{64}$/);
	assert.equal(row.testHash, treeHash({ [testPath]: fixture[testPath] }));
	assert.equal(row.source, "operator");
	assert.equal(row.candidateConfig, "absent");
	assert.equal(row.command, command);
	assert.equal(row.skipped, false);
	assert.equal(row.timedOut, false);
	assert.equal(row.testTimedOut, false);
	assert.equal(row.cleaned, true);
	assert.equal(row.machineGone, true);
	assert.equal(row.bootDiskGone, true);
	assert.ok(Number.isFinite(row.durationMs) && row.durationMs > 0);
	assert.ok(
		typeof row.verifyMs === "number" &&
			Number.isFinite(row.verifyMs) &&
			row.verifyMs >= 0,
	);
	assert.equal(row.ok, !red);
	assert.equal(row.exit, code);
	assert.equal(row.verifyExit, code);
	assert.deepEqual(row.response, {
		pageSize,
		cap,
		status: red ? 400 : 200,
		count: red ? 0 : pageSize,
		excess: 400,
	});
	// The pinned Hono suite has 16 tests before adding the single fixture.
	assert.equal(row.passed, 17 - code);
	assert.equal(row.failed, code);
	assert.equal(row.namedFailure, red);
}

// Consistency check, not an attestation of the origin of a JSON document.
export function checkReplay(report: ReplayReport) {
	assert.equal(report.schema, schema);
	assert.equal(report.maxInFlight, 2);
	assert.match(report.revision, /^[a-f0-9]{40}$/);
	assert.ok(Number.isFinite(Date.parse(report.generatedAt)));
	assert.equal(report.hono, HONO_TARGET_COMMIT);
	assert.equal(report.fixtureHash, treeHash(fixture));
	const { runtime, attempts, tips, branches, merges } = report;
	assert.match(runtime.point, /^pnt_[a-z0-9]+$/);
	assert.match(runtime.baseDisk, /^dsk_[a-z0-9]+$/);
	assert.match(runtime.worker, /\S/);
	assert.ok(Number.isInteger(runtime.cpus) && runtime.cpus > 0);
	assert.ok(Number.isInteger(runtime.memoryBytes) && runtime.memoryBytes > 0);
	assert.equal(report.pointReady, true);
	assert.equal(report.baseDiskReady, true);
	assert.deepEqual(merges, {
		a: "merged",
		combined: "failed",
		repair: "merged",
	});
	assert.deepEqual(
		attempts.map((r) => `${r.round}:${r.role}`),
		[
			"serial:a",
			"serial:combined",
			...roles.map((r) => `forward:${r}`),
			...[...roles].reverse().map((r) => `reverse:${r}`),
			"serial:repair",
		],
	);
	const hashes = new Map<Role, string>();
	for (const row of attempts) {
		checkAttempt(row, runtime);
		if (hashes.has(row.role)) assert.equal(row.treeHash, hashes.get(row.role));
		hashes.set(row.role, row.treeHash);
	}
	assert.equal(new Set(hashes.values()).size, 5);
	assert.equal(new Set(attempts.map((r) => r.machine)).size, attempts.length);
	assert.equal(new Set(attempts.map((r) => r.disk)).size, attempts.length);
	const oid = /^[a-f0-9]{40}$/;
	assert.ok(tips.base && tips.afterA && tips.afterRepair);
	assert.deepEqual(tips.afterB, tips.afterA);
	assert.equal(tips.base.treeHash, hashes.get("base"));
	assert.equal(tips.afterA.treeHash, hashes.get("a"));
	assert.equal(tips.afterRepair.treeHash, hashes.get("repair"));
	const heads = [tips.base.head, tips.afterA.head, tips.afterRepair.head];
	for (const head of heads) assert.match(head, oid);
	assert.equal(new Set(heads).size, 3);
	for (const name of ["a", "b", "repair"] as const) {
		const branch = branches[name];
		assert.ok(branch);
		assert.match(branch.commit, oid);
		assert.equal(
			branch.from,
			name === "repair" ? tips.afterA.head : tips.base.head,
		);
		assert.notEqual(branch.commit, branch.from);
	}
	assert.equal(new Set(Object.values(branches).map((b) => b.commit)).size, 3);
}
