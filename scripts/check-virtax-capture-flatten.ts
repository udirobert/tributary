import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

type EvidenceFile = { path: string; sha256: string; bytes: number };
type ModeKey = "flattenDisabled" | "flattenEnabled";

type MemoryMeasurement = {
	flattenDisabled: number[];
	flattenEnabled: number[];
	meanDisabled: number;
	meanEnabled: number;
	meanReductionMiB: number;
	meanReductionPercent: number;
	memoryRatioDisabledOverEnabled: number;
};

type CaptureFlattenReport = {
	schema: string;
	upstreamIssue: { number: number; url: string };
	upstreamComment: { url: string; maintainerScopingUrl: string };
	patch: {
		commit: string;
		commits: string[];
		baseCommit: string;
		appliesToMainCommit: string;
		branchUrl: string;
		seriesPatchSha256: string;
		combinedPatchSha256: string;
		setting: string;
		defaultEnabled: boolean;
	};
	implementation: {
		callerRequestedCapturesOnly: boolean;
		hibernationExcluded: boolean;
		moveInternalFreezesExcluded: boolean;
		forgetsReplacedFrozenLayer: boolean;
		synchronousPrototype: boolean;
		intentionalTradeoff: string;
	};
	measurements: {
		smallFirstCopyMemoryDeltaMiB: MemoryMeasurement;
		largeFirstCopyMemoryDeltaMiB: MemoryMeasurement;
		largeCaptureReadySeconds: {
			flattenDisabledMeans: number[];
			flattenEnabledMeans: number[];
		};
		largeGuestPauseMilliseconds: {
			flattenDisabledMeans: number[];
			flattenEnabledMeans: number[];
			runs: Record<ModeKey, number[][]>;
		};
		putAwayLargeSmoke: Record<
			ModeKey,
			{
				inMemoryMiB: number;
				putAwayMiB: number;
				totalMiB: number;
				createToRunningSeconds: number;
				secondThirdCaptureReadySeconds: number[];
			}
		>;
		bringOrders: Record<
			"small" | "large",
			Record<ModeKey, { layerCounts: number[]; points: string[] }>
		>;
		storageSegments: Record<
			"small" | "large",
			{
				flattenDisabledPerCapture: number[];
				flattenEnabledPerCapture: number[];
			}
		>;
		postCaseQuiet: string;
	};
	correctness: {
		releaseBackportOwnPointTests: string;
		currentMainOwnPointTests: string;
		liveFirstCopyVerification: string;
		pauseWorkloadVerification: string;
		patchAppliesToCurrentMain: boolean;
		patchCompilesOnCurrentMain: boolean;
	};
	limitations: string[];
	evidenceFiles: EvidenceFile[];
};

function fail(message: string): never {
	throw new Error(message);
}

function sha256(path: string): string {
	return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function mean(values: number[]): number {
	return values.reduce((total, value) => total + value, 0) / values.length;
}

function close(actual: number, expected: number, tolerance: number): boolean {
	return Math.abs(actual - expected) <= tolerance;
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function checkMemoryMeasurement(
	name: string,
	measurement: MemoryMeasurement,
	repetitions: number,
	minimumReductionPercent: number,
): void {
	for (const mode of ["flattenDisabled", "flattenEnabled"] as const) {
		if (measurement[mode].length !== repetitions)
			fail(`${name} ${mode} must have ${repetitions} repetitions`);
		const meanName =
			mode === "flattenDisabled" ? "meanDisabled" : "meanEnabled";
		if (!close(mean(measurement[mode]), measurement[meanName], 0.051))
			fail(`${name} ${meanName} does not match its repetitions`);
	}
	const rawDisabled = mean(measurement.flattenDisabled);
	const rawEnabled = mean(measurement.flattenEnabled);
	const rawReduction = rawDisabled - rawEnabled;
	if (!close(rawReduction, measurement.meanReductionMiB, 0.051))
		fail(`${name} mean memory reduction does not match the repetitions`);
	if (
		!close(
			(100 * rawReduction) / rawDisabled,
			measurement.meanReductionPercent,
			0.051,
		)
	)
		fail(`${name} memory reduction percent does not match the repetitions`);
	if (
		!close(
			rawDisabled / rawEnabled,
			measurement.memoryRatioDisabledOverEnabled,
			0.011,
		)
	)
		fail(`${name} memory ratio does not match the repetitions`);
	if (measurement.meanReductionPercent < minimumReductionPercent)
		fail(`${name} memory reduction is below the supported claim`);
}

function checkRawMemoryRuns(report: CaptureFlattenReport, root: string): void {
	for (const shape of ["small", "large"] as const) {
		const measurement =
			report.measurements[
				shape === "small"
					? "smallFirstCopyMemoryDeltaMiB"
					: "largeFirstCopyMemoryDeltaMiB"
			];
		for (const [mode, prefix] of [
			["flattenDisabled", "off"],
			["flattenEnabled", "on"],
		] as const) {
			const expected = measurement[mode];
			const points = report.measurements.bringOrders[shape][mode].points;
			for (let index = 0; index < expected.length; index += 1) {
				const file = `${root}/flatten-${shape}-${prefix}-${index + 1}.log`;
				const log = readFileSync(file, "utf8");
				const delta = Number(
					log.match(/first-copy memory delta: ([0-9.]+) MiB/)?.[1],
				);
				if (!close(delta, expected[index], 0.051))
					fail(
						`${file} delta ${delta} does not match report ${expected[index]}`,
					);
				if (!log.includes(`point3=${points[index]}`))
					fail(`${file} does not name ${points[index]}`);
				if (!log.includes("verify: newest byte correct on every page"))
					fail(`${file} lacks the memory correctness proof`);
			}
		}
	}
}

function checkBringOrders(report: CaptureFlattenReport, root: string): void {
	const journal = readFileSync(
		join(root, "virtax-worker-flatten-journal.log"),
		"utf8",
	).split("\n");
	for (const shape of ["small", "large"] as const) {
		for (const mode of ["flattenDisabled", "flattenEnabled"] as const) {
			const orders = report.measurements.bringOrders[shape][mode];
			orders.points.forEach((point, index) => {
				const line = journal.find(
					(entry) => entry.includes(point) && entry.includes("order=Bring(["),
				);
				if (!line) fail(`journal has no first-copy Bring order for ${point}`);
				const count = (line.match(/MemoryLayerName\(/g) ?? []).length;
				if (count !== orders.layerCounts[index])
					fail(
						`${point} brought ${count} memory layers, expected ${orders.layerCounts[index]}`,
					);
			});
		}
	}
}

function layerSegmentCounts(journal: string[], point: string): number[] {
	const bring = journal.find(
		(entry) => entry.includes(point) && entry.includes("order=Bring(["),
	);
	if (!bring) fail(`journal has no first-copy Bring order for ${point}`);
	const firstLayer = bring.match(/MemoryLayerName\("([^"]+)"\)/)?.[1];
	if (!firstLayer) fail(`Bring order for ${point} names no memory layer`);
	const prefix = firstLayer.split(".")[0];
	const pattern = new RegExp(
		`answered a layer of memory .* layer=(${escapeRegExp(prefix)}\\.\\S+) segments=(\\d+)`,
	);
	const order: string[] = [];
	const values = new Map<string, number>();
	for (const line of journal) {
		const match = line.match(pattern);
		if (!match) continue;
		const [, layer, segmentText] = match;
		const segments = Number(segmentText);
		if (!order.includes(layer)) order.push(layer);
		if (segments !== 0 || !values.has(layer)) values.set(layer, segments);
	}
	return order.map((layer) => values.get(layer) ?? 0);
}

function checkStorageSegments(
	report: CaptureFlattenReport,
	root: string,
): void {
	const journal = readFileSync(
		join(root, "virtax-worker-flatten-journal.log"),
		"utf8",
	).split("\n");
	for (const shape of ["small", "large"] as const) {
		const expected = report.measurements.storageSegments[shape];
		for (const [mode, field] of [
			["flattenDisabled", "flattenDisabledPerCapture"],
			["flattenEnabled", "flattenEnabledPerCapture"],
		] as const) {
			for (const point of report.measurements.bringOrders[shape][mode].points) {
				const actual = layerSegmentCounts(journal, point).join(",");
				if (actual !== expected[field].join(","))
					fail(
						`${point} capture segment shape ${actual}, expected ${expected[field].join(",")}`,
					);
			}
		}
	}
}

function checkCaptureReadyTimes(
	report: CaptureFlattenReport,
	root: string,
): void {
	const expected = report.measurements.largeCaptureReadySeconds;
	for (const [mode, prefix, means] of [
		["flattenDisabled", "off", expected.flattenDisabledMeans],
		["flattenEnabled", "on", expected.flattenEnabledMeans],
	] as const) {
		const captures: number[][] = [[], [], []];
		for (let repetition = 1; repetition <= 2; repetition += 1) {
			const log = readFileSync(
				join(root, `flatten-large-${prefix}-${repetition}.log`),
				"utf8",
			);
			const found = [
				...log.matchAll(
					/capture layer-memory-p\d: call=[0-9.]+s ready=([0-9.]+)s/g,
				),
			].map((match) => Number(match[1]));
			if (found.length !== 3)
				fail(
					`flatten-large-${prefix}-${repetition}.log does not record three capture times`,
				);
			found.forEach((value, index) => captures[index].push(value));
		}
		captures.forEach((values, index) => {
			if (!close(mean(values), means[index], 0.001))
				fail(
					`large capture ${index + 1} ${mode} ready mean ${mean(values)} does not match ${means[index]}`,
				);
		});
	}
}

function checkPauseRuns(report: CaptureFlattenReport, root: string): void {
	const log = readFileSync(join(root, "flatten-pause-repetitions.log"), "utf8");
	const expected = report.measurements.largeGuestPauseMilliseconds.runs;
	for (const [mode, prefix] of [
		["flattenDisabled", "off"],
		["flattenEnabled", "on"],
	] as const) {
		for (let repetition = 1; repetition <= 2; repetition += 1) {
			const block = log.match(
				new RegExp(
					`case flatten-pause-${prefix}-${repetition}[\\s\\S]*?pause-summary p1=([0-9.]+)s p2=([0-9.]+)s p3=([0-9.]+)s`,
				),
			);
			if (!block) fail(`missing pause summary for ${prefix}-${repetition}`);
			const actual = block.slice(1, 4).map((value) => Number(value) * 1000);
			actual.forEach((value, index) => {
				if (!close(value, expected[mode][repetition - 1][index], 0.01))
					fail(
						`pause ${prefix}-${repetition} capture ${index + 1}: ${value} ms does not match report`,
					);
			});
		}
	}
}

function checkPostCaseQuiet(root: string): void {
	const quiet =
		/post-case settle: in_memory=0\.0 MiB put_away=0\.0 MiB layers=0 regions=0/g;
	for (const [file, minimum] of [
		["flatten-small-repetitions.log", 8],
		["flatten-large-repetitions.log", 8],
		["flatten-pause-repetitions.log", 8],
		["flatten-putaway-off-1.log", 2],
		["flatten-putaway-on-1.log", 2],
	] as const) {
		const count = (readFileSync(join(root, file), "utf8").match(quiet) ?? [])
			.length;
		if (count < minimum)
			fail(
				`${file} has ${count} quiet post-case samples, expected at least ${minimum}`,
			);
	}
}

function checkPutAway(report: CaptureFlattenReport, root: string): void {
	for (const [mode, prefix] of [
		["flattenDisabled", "off"],
		["flattenEnabled", "on"],
	] as const) {
		const expected = report.measurements.putAwayLargeSmoke[mode];
		const log = readFileSync(
			join(root, `flatten-putaway-${prefix}-1.log`),
			"utf8",
		);
		const settled = log.match(
			/first copy settled: in_memory=([0-9.]+) MiB put_away=([0-9.]+) MiB layers=\d+/,
		);
		if (!settled) fail(`put-away ${prefix} log lacks the settled memory line`);
		if (!close(Number(settled[1]), expected.inMemoryMiB, 0.051))
			fail(`put-away ${prefix} in-memory value does not match`);
		if (!close(Number(settled[2]), expected.putAwayMiB, 0.051))
			fail(`put-away ${prefix} put-away value does not match`);
		if (
			!close(Number(settled[1]) + Number(settled[2]), expected.totalMiB, 0.051)
		)
			fail(`put-away ${prefix} total does not match in-memory plus put-away`);
		const create = Number(
			log.match(/first copy create-to-running: ([0-9.]+)s/)?.[1],
		);
		if (!close(create, expected.createToRunningSeconds, 0.001))
			fail(`put-away ${prefix} create-to-running value does not match`);
		const captures = [
			...log.matchAll(
				/capture layer-memory-p([23]): call=[0-9.]+s ready=([0-9.]+)s/g,
			),
		];
		if (captures.length !== 2)
			fail(`put-away ${prefix} log lacks second and third capture times`);
		captures.forEach((match, index) => {
			if (
				!close(
					Number(match[2]),
					expected.secondThirdCaptureReadySeconds[index],
					0.001,
				)
			)
				fail(
					`put-away ${prefix} capture ${index + 2} ready time does not match`,
				);
		});
	}
}

export function checkCaptureFlattenReport(
	report: CaptureFlattenReport,
	artifactPath: string,
): void {
	if (report.schema !== "tributary.virtax-capture-flatten/v2")
		fail(`unexpected schema ${report.schema}`);
	if (
		report.upstreamIssue.number !== 2929 ||
		!report.upstreamIssue.url.includes("2929")
	)
		fail("the report is not bound to upstream issue 2929");
	if (!report.upstreamComment.url.includes("issuecomment-8180044564"))
		fail("the report is not bound to the 0.1.26 upstream technical follow-up");
	if (!report.upstreamComment.maintainerScopingUrl.includes("issuecomment-"))
		fail("the maintainer scoping comment is not cited");
	for (const [name, commit] of [
		["patch", report.patch.commit],
		["base", report.patch.baseCommit],
		["current main", report.patch.appliesToMainCommit],
	] as const)
		if (!/^[0-9a-f]{40}$/.test(commit))
			fail(`${name} commit is not a full SHA-1`);
	if (report.patch.commits.length !== 3)
		fail("the public evidence must name the three-commit series");
	if (!report.patch.commits.includes(report.patch.commit))
		fail("the patch head is not in the commit series");
	if (!report.patch.branchUrl.includes("capture-flatten-prototype"))
		fail("branchUrl does not name the public prototype branch");
	if (report.patch.setting !== "flatten_captures")
		fail("patch setting is not flatten_captures");
	if (report.patch.defaultEnabled !== false)
		fail("flattening must remain opt-in by default");
	for (const [field, message] of [
		["callerRequestedCapturesOnly", "caller-requested capture scoping"],
		["hibernationExcluded", "hibernation exclusion"],
		["moveInternalFreezesExcluded", "move-internal freeze exclusion"],
		["forgetsReplacedFrozenLayer", "replaced-layer lifecycle fix"],
		["synchronousPrototype", "synchronous-prototype limitation"],
	] as const)
		if (!report.implementation[field]) fail(`${message} must be explicit`);
	if (!report.implementation.intentionalTradeoff.includes("sharing"))
		fail("the storage-sharing tradeoff is not explicit");

	checkMemoryMeasurement(
		"small",
		report.measurements.smallFirstCopyMemoryDeltaMiB,
		3,
		25,
	);
	checkMemoryMeasurement(
		"large",
		report.measurements.largeFirstCopyMemoryDeltaMiB,
		2,
		35,
	);
	if (
		report.measurements.bringOrders.small.flattenDisabled.layerCounts.join(
			",",
		) !== "3,3,3" ||
		report.measurements.bringOrders.small.flattenEnabled.layerCounts.join(
			",",
		) !== "1,1,1" ||
		report.measurements.bringOrders.large.flattenDisabled.layerCounts.join(
			",",
		) !== "3,3" ||
		report.measurements.bringOrders.large.flattenEnabled.layerCounts.join(
			",",
		) !== "1,1"
	)
		fail(
			"Bring layer counts do not demonstrate three-to-one flattening in every repetition",
		);

	if (report.correctness.releaseBackportOwnPointTests !== "9 passed; 0 failed")
		fail("release-backport own-point tests did not pass");
	if (report.correctness.currentMainOwnPointTests !== "10 passed; 0 failed")
		fail("current-main own-point tests did not pass");
	if (!report.correctness.liveFirstCopyVerification.startsWith("12/12"))
		fail("live first-copy memory correctness verification is incomplete");
	if (!report.correctness.pauseWorkloadVerification.startsWith("4/4"))
		fail("pause workload correctness verification is incomplete");
	if (!report.correctness.patchAppliesToCurrentMain)
		fail("current-main patch application is not affirmed");
	if (!report.correctness.patchCompilesOnCurrentMain)
		fail("current-main compilation is not affirmed");
	if (!report.measurements.postCaseQuiet.startsWith("14/14"))
		fail("post-case host-module lifecycle evidence is incomplete");
	for (const required of [
		"worker-wide",
		"synchronous",
		"put_away",
		"multi-worker",
		"single-node",
	])
		if (!report.limitations.some((limit) => limit.includes(required)))
			fail(`limitation missing required disclosure: ${required}`);

	const root = dirname(artifactPath);
	for (const file of report.evidenceFiles) {
		const path = join(root, file.path);
		if (statSync(path).size !== file.bytes)
			fail(`${file.path}: byte count differs`);
		if (sha256(path) !== file.sha256) fail(`${file.path}: SHA-256 differs`);
	}
	if (
		sha256(join(root, "capture-flatten.patch")) !==
		report.patch.combinedPatchSha256
	)
		fail(
			"capture-flatten.patch does not match the published combined patch SHA-256",
		);
	if (
		sha256(join(root, "capture-flatten-series.patch")) !==
		report.patch.seriesPatchSha256
	)
		fail(
			"capture-flatten-series.patch does not match the published series SHA-256",
		);
	if (
		!readFileSync(join(root, "flatten-own-points-tests.log"), "utf8").includes(
			"9 passed; 0 failed",
		)
	)
		fail("release-backport test log does not contain the pass result");
	if (
		!readFileSync(
			join(root, "flatten-own-points-main-tests.log"),
			"utf8",
		).includes("10 passed; 0 failed")
	)
		fail("current-main test log does not contain the pass result");
	checkRawMemoryRuns(report, root);
	checkBringOrders(report, root);
	checkStorageSegments(report, root);
	checkCaptureReadyTimes(report, root);
	checkPauseRuns(report, root);
	checkPostCaseQuiet(root);
	checkPutAway(report, root);
}

const path = process.argv[2];
if (!path) {
	console.error(
		"usage: tsx scripts/check-virtax-capture-flatten.ts <report.json>",
	);
	process.exit(2);
}
try {
	const report = JSON.parse(readFileSync(path, "utf8")) as CaptureFlattenReport;
	checkCaptureFlattenReport(report, path);
	const small = report.measurements.smallFirstCopyMemoryDeltaMiB;
	const large = report.measurements.largeFirstCopyMemoryDeltaMiB;
	console.table([
		{
			shape: "small",
			mode: "flatten disabled",
			runs: small.flattenDisabled.join(", "),
			meanMiB: small.meanDisabled,
		},
		{
			shape: "small",
			mode: "flatten enabled",
			runs: small.flattenEnabled.join(", "),
			meanMiB: small.meanEnabled,
		},
		{
			shape: "large",
			mode: "flatten disabled",
			runs: large.flattenDisabled.join(", "),
			meanMiB: large.meanDisabled,
		},
		{
			shape: "large",
			mode: "flatten enabled",
			runs: large.flattenEnabled.join(", "),
			meanMiB: large.meanEnabled,
		},
	]);
	console.log(
		`Capture-flatten evidence accepted: small ${small.meanReductionPercent}%, large ${large.meanReductionPercent}% lower mean first-copy memory`,
	);
	console.log(
		"Raw-log recompute passed; authenticity rests on git history and the upstream anchors in docs/VIRTAX_JUDGES.md.",
	);
} catch (error) {
	console.error("Inconclusive:", (error as Error).message);
	process.exitCode = 1;
}
