import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

type NativeRow = {
	cpus: number;
	base: { writeSeenSeconds: number; flushesPerPage: number };
	patched: { writeSeenSeconds: number; flushesPerPage: number };
};

type EvidenceFile = { path: string; sha256: string; bytes: number };

type CopyupReport = {
	schema: string;
	upstreamIssue: { number: number; url: string };
	patch: { commit: string; baseCommit: string; branchUrl: string };
	measurements: {
		nativeParallel: { mappingMiB: number; pages: number; rows: NativeRow[] };
		sequentialDense: {
			writeAfterReadUsAPage: { base: number[]; patched: number[] };
			flushesAPage: { base: number[]; patched: number[] };
		};
		sparseControl: {
			base: {
				usPerWrite: number;
				flushesPerWrite: number;
				copyupDeltaMiB: number;
			};
			patched: {
				usPerWrite: number;
				flushesPerWrite: number;
				copyupDeltaMiB: number;
			};
		};
	};
	correctness: {
		targetedExercise: string;
		freezeTests: string;
		memorySuite: string;
		regressionTest: string;
	};
	evidenceFiles: EvidenceFile[];
};

function fail(message: string): never {
	throw new Error(message);
}

function sha256(path: string): string {
	return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export function checkCopyupReport(
	report: CopyupReport,
	artifactPath: string,
): void {
	if (report.schema !== "tributary.virtax-copyup-zap-batch/v1")
		fail(`unexpected schema ${report.schema}`);
	if (
		report.upstreamIssue.number !== 2412 ||
		!report.upstreamIssue.url.includes("2412")
	)
		fail("the report is not bound to upstream issue 2412");
	for (const [name, commit] of [
		["patch", report.patch.commit],
		["base", report.patch.baseCommit],
	] as const)
		if (!/^[0-9a-f]{40}$/.test(commit))
			fail(`${name} commit is not a full SHA-1`);
	if (!report.patch.branchUrl.includes(report.patch.commit))
		fail("branchUrl does not name the patch commit");

	const rows = report.measurements.nativeParallel.rows;
	if (report.measurements.nativeParallel.mappingMiB !== 128)
		fail("native mapping size is not 128 MiB");
	if (report.measurements.nativeParallel.pages !== 32768)
		fail("native page count is not 32768");
	if (rows.map((row) => row.cpus).join(",") !== "2,4,8")
		fail("native rows must be exactly 2, 4 and 8 vCPUs");
	for (const row of rows) {
		if (row.base.flushesPerPage < 0.95)
			fail(`base flushes/page too low at ${row.cpus} vCPUs`);
		if (row.patched.flushesPerPage > 0.2)
			fail(`patched flushes/page too high at ${row.cpus} vCPUs`);
		if (row.patched.writeSeenSeconds > row.base.writeSeenSeconds * 0.65)
			fail(
				`patched write-seen time is not at least 35% lower at ${row.cpus} vCPUs`,
			);
	}

	const dense = report.measurements.sequentialDense;
	if (
		dense.writeAfterReadUsAPage.base.length !== 3 ||
		dense.writeAfterReadUsAPage.patched.length !== 3
	)
		fail("sequential dense evidence must have three rows per side");
	for (let index = 0; index < 3; index += 1) {
		const base = dense.writeAfterReadUsAPage.base[index];
		const patched = dense.writeAfterReadUsAPage.patched[index];
		if (base / patched < 1.5)
			fail(`dense sequential speedup is below 1.5x in row ${index}`);
		if (dense.flushesAPage.base[index] < 0.95)
			fail(`base dense flushes too low in row ${index}`);
		if (dense.flushesAPage.patched[index] > 0.2)
			fail(`patched dense flushes too high in row ${index}`);
	}

	const sparse = report.measurements.sparseControl;
	if (
		sparse.base.flushesPerWrite < 0.95 ||
		sparse.patched.flushesPerWrite < 0.95
	)
		fail("sparse control must keep one flush per write on both sides");
	if (sparse.patched.copyupDeltaMiB > sparse.base.copyupDeltaMiB * 1.05)
		fail("sparse control shows more than 5% additional copy-up memory");

	if (report.correctness.targetedExercise !== "exercise-ok")
		fail("targeted exercise did not pass");
	if (!report.correctness.freezeTests.includes("0 failed"))
		fail("freeze tests did not pass");
	if (
		!report.correctness.memorySuite.startsWith("127 passed; 1 failed") ||
		!report.correctness.memorySuite.includes(
			"reproduced with the unpatched base module",
		)
	)
		fail(
			"memory suite result is not the disclosed 127/128 plus base-reproduced environmental failure",
		);
	if (!report.correctness.regressionTest.includes("ok"))
		fail("density regression test did not pass");

	const root = dirname(artifactPath);
	for (const file of report.evidenceFiles) {
		const path = join(root, file.path);
		if (statSync(path).size !== file.bytes)
			fail(`${file.path}: byte count differs`);
		if (sha256(path) !== file.sha256) fail(`${file.path}: SHA-256 differs`);
	}
}

const path = process.argv[2];
if (!path) {
	console.error("usage: tsx scripts/check-virtax-copyup.ts <report.json>");
	process.exit(2);
}
try {
	const report = JSON.parse(readFileSync(path, "utf8")) as CopyupReport;
	checkCopyupReport(report, path);
	const rows = report.measurements.nativeParallel.rows.map((row) => ({
		cpus: row.cpus,
		baseSeconds: row.base.writeSeenSeconds,
		patchedSeconds: row.patched.writeSeenSeconds,
		speedup: Number(
			(row.base.writeSeenSeconds / row.patched.writeSeenSeconds).toFixed(2),
		),
		baseFlushes: row.base.flushesPerPage,
		patchedFlushes: row.patched.flushesPerPage,
	}));
	console.table(rows);
	console.log(`Copy-up zap-batch evidence accepted: ${path}`);
} catch (error) {
	console.error("Inconclusive:", (error as Error).message);
	process.exitCode = 1;
}
