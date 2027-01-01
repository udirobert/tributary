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

// The evidence set is fixed by the artifact schema, not self-declared: a report
// may not drop files it finds inconvenient.
const EXPECTED_EVIDENCE_FILES = [
	"base-first-writes-512.log",
	"base-hooks-removal-test.log",
	"base-native-parallel-128-c2-run2.txt",
	"base-native-parallel-128-c4-run2.txt",
	"base-native-parallel-128-c8-run2.txt",
	"base-sparse-readfirst-run1.txt",
	"base-touch-256-run1.txt",
	"copy-up-zap-batch.patch",
	"patched-dense-copyup-test.log",
	"patched-first-writes-512.log",
	"patched-freeze-tests.log",
	"patched-full-memory-tests.log",
	"patched-native-parallel-128-c2-run1.txt",
	"patched-native-parallel-128-c4-run1.txt",
	"patched-native-parallel-128-c8-run1.txt",
	"patched-sparse-readfirst-run1.txt",
	"patched-touch-256-run1.txt",
	"patched-zapbatch-correctness.txt",
] as const;

function parseNativeWriteSeen(text: string): {
	cpus: number;
	seconds: number;
	flushes: number;
} {
	const header = text.match(/(\d+) vCPUs, (\d+) pages a mapping/);
	if (!header) fail("native log header missing vCPU/page counts");
	const line = text.match(
		/write-seen:\s+guest\s+([\d.]+)s\s+wall\s+[\d.]+s;[^\n]*flushes\s+([\d.]+)/,
	);
	if (!line) fail("native log missing write-seen line");
	return {
		cpus: Number(header[1]),
		seconds: Number(line[1]),
		flushes: Number(line[2]),
	};
}

function parseDenseRows(text: string): { us: number[]; flushes: number[] } {
	const us: number[] = [];
	const flushes: number[] = [];
	for (const line of text.split("\n")) {
		const match = line.match(
			/written after it was read, the third\s+(\d+)\s+([\d.]+)\s+[\d.]+\s+[\d.]+\s+([\d.]+)\s*$/,
		);
		if (match && Number(match[1]) > 100) {
			us.push(Number(match[2]));
			flushes.push(Number(match[3]));
		}
	}
	return { us, flushes };
}

function parseSparse(text: string): {
	usPerWrite: number;
	flushesPerWrite: number;
	copyupDeltaMiB: number;
} {
	const write = text.match(
		/sparse-write after read \(8192 pages, stride 8\): [\d.]+ ms, ([\d.]+) us\/write,[^\n]*flushes=([\d.]+)\/write/,
	);
	if (!write) fail("sparse log missing sparse-write line");
	const delta = text.match(/copyup_delta=([\d.]+) MiB/);
	if (!delta) fail("sparse log missing copyup_delta line");
	return {
		usPerWrite: Number(write[1]),
		flushesPerWrite: Number(write[2]),
		copyupDeltaMiB: Number(delta[1]),
	};
}

function closeEnough(a: number, b: number, tolerance: number): boolean {
	return Math.abs(a - b) <= tolerance;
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

	const declared = report.evidenceFiles.map((file) => file.path).sort();
	const expected = [...EXPECTED_EVIDENCE_FILES].sort();
	if (
		declared.length !== expected.length ||
		declared.some((path, index) => path !== expected[index])
	)
		fail("evidenceFiles does not match the fixed schema file set");

	const root = dirname(artifactPath);
	const readEvidence = (name: string) => readFileSync(join(root, name), "utf8");
	for (const file of report.evidenceFiles) {
		const path = join(root, file.path);
		if (statSync(path).size !== file.bytes)
			fail(`${file.path}: byte count differs`);
		if (sha256(path) !== file.sha256) fail(`${file.path}: SHA-256 differs`);
	}

	// Recompute the headline measurements from the raw logs, the same contract
	// the capture-flatten checker already enforced. Values in the report are
	// rounded to three decimals (native) or one decimal (dense/sparse), so the
	// comparison tolerances sit inside that rounding.
	for (const row of report.measurements.nativeParallel.rows) {
		for (const [side, file] of [
			["base", `base-native-parallel-128-c${row.cpus}-run2.txt`],
			["patched", `patched-native-parallel-128-c${row.cpus}-run1.txt`],
		] as const) {
			const parsed = parseNativeWriteSeen(readEvidence(file));
			const expectedRow = row[side];
			if (parsed.cpus !== row.cpus)
				fail(`${file}: log vCPU count ${parsed.cpus} is not ${row.cpus}`);
			if (!closeEnough(parsed.seconds, expectedRow.writeSeenSeconds, 0.001))
				fail(
					`${file}: log write-seen ${parsed.seconds}s does not match report ${expectedRow.writeSeenSeconds}s`,
				);
			if (!closeEnough(parsed.flushes, expectedRow.flushesPerPage, 0.001))
				fail(
					`${file}: log flushes ${parsed.flushes}/page does not match report ${expectedRow.flushesPerPage}/page`,
				);
		}
	}

	for (const [side, file] of [
		["base", "base-touch-256-run1.txt"],
		["patched", "patched-touch-256-run1.txt"],
	] as const) {
		const parsed = parseDenseRows(readEvidence(file));
		const expectedUs = dense.writeAfterReadUsAPage[side];
		const expectedFlushes = dense.flushesAPage[side];
		if (parsed.us.length !== expectedUs.length)
			fail(
				`${file}: log has ${parsed.us.length} dense rows, report has ${expectedUs.length}`,
			);
		for (let index = 0; index < expectedUs.length; index += 1) {
			if (!closeEnough(parsed.us[index], expectedUs[index], 0.05))
				fail(
					`${file}: dense row ${index} log ${parsed.us[index]} µs/page does not match report ${expectedUs[index]}`,
				);
			if (!closeEnough(parsed.flushes[index], expectedFlushes[index], 0.005))
				fail(
					`${file}: dense row ${index} log ${parsed.flushes[index]} flushes/page does not match report ${expectedFlushes[index]}`,
				);
		}
	}

	for (const [side, file] of [
		["base", "base-sparse-readfirst-run1.txt"],
		["patched", "patched-sparse-readfirst-run1.txt"],
	] as const) {
		const parsed = parseSparse(readEvidence(file));
		const expected = report.measurements.sparseControl[side];
		if (!closeEnough(parsed.usPerWrite, expected.usPerWrite, 0.05))
			fail(
				`${file}: sparse ${parsed.usPerWrite} µs/write does not match report ${expected.usPerWrite}`,
			);
		if (!closeEnough(parsed.flushesPerWrite, expected.flushesPerWrite, 0.001))
			fail(
				`${file}: sparse ${parsed.flushesPerWrite} flushes/write does not match report ${expected.flushesPerWrite}`,
			);
		if (!closeEnough(parsed.copyupDeltaMiB, expected.copyupDeltaMiB, 0.05))
			fail(
				`${file}: sparse copy-up delta ${parsed.copyupDeltaMiB} MiB does not match report ${expected.copyupDeltaMiB}`,
			);
	}

	// Correctness claims must be backed by the raw test output, including the
	// base-module reproduction of the one disclosed memory-suite failure.
	if (!readEvidence("patched-freeze-tests.log").includes("9 passed; 0 failed"))
		fail("patched-freeze-tests.log does not show 9 passed; 0 failed");
	if (
		!readEvidence("patched-full-memory-tests.log").includes(
			"127 passed; 1 failed",
		)
	)
		fail("patched-full-memory-tests.log does not show 127 passed; 1 failed");
	if (
		!readEvidence("patched-full-memory-tests.log").includes(
			"removal::nothing_is_left_once_everything_is_removed",
		)
	)
		fail("patched-full-memory-tests.log does not name the removal failure");
	const baseRemoval = readEvidence("base-hooks-removal-test.log");
	if (
		!baseRemoval.includes(
			"removal::nothing_is_left_once_everything_is_removed",
		) ||
		!baseRemoval.includes("FAILED")
	)
		fail(
			"base-hooks-removal-test.log does not reproduce the removal failure with the base module",
		);
	if (
		!readEvidence("patched-dense-copyup-test.log").includes(
			"dense_copy_ups_unmap_their_run_without_copying_its_pages_up",
		) ||
		!readEvidence("patched-dense-copyup-test.log").includes(
			"1 passed; 0 failed",
		)
	)
		fail(
			"patched-dense-copyup-test.log does not show the regression test passing",
		);
	if (
		!readEvidence("patched-zapbatch-correctness.txt").startsWith("exercise-ok")
	)
		fail("patched-zapbatch-correctness.txt does not show exercise-ok");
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
	console.log(
		"Consistency and raw-log recompute passed. Authenticity rests on the git",
	);
	console.log(
		"history of these files and the upstream anchors in docs/VIRTAX_JUDGES.md,",
	);
	console.log("not on this checker alone.");
} catch (error) {
	console.error("Inconclusive:", (error as Error).message);
	process.exitCode = 1;
}
