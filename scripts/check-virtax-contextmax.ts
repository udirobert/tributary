import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { parse as parseYaml } from "yaml";

interface ChallengeRunEvidence {
	exitCode: number;
	durationMs: number;
	timedOut?: boolean;
	stdout: string;
	stderr: string;
	sandbox?: {
		provider: string;
		spec?: Record<string, string>;
		exitCode: number;
	};
}

interface ValidationRow {
	schema: string;
	id: string;
	trunkSha: string;
	provenance?: string;
	claimPaths: string[];
	invariantPaths: string[];
	corpusSha256: string;
	targetCommit: string;
	runnerRevision: string;
	challengeAccepted?: boolean;
	challenge: {
		status: string;
		command: string;
		trunk?: ChallengeRunEvidence;
		merged?: ChallengeRunEvidence;
	};
}

interface CorpusCase {
	id: string;
	kind: string;
	expect: string;
	claim_paths: string[];
	invariant_paths?: string[];
}

interface Corpus {
	meta: { commit: string };
	cases: CorpusCase[];
}

const validationPath = process.argv[2];
const corpusPath =
	process.argv[3] ?? "eval/contextmax/cases-history-lambda.yaml";
if (!validationPath) {
	console.error(
		"usage: tsx scripts/check-virtax-contextmax.ts <validation.json> [cases.yaml]",
	);
	process.exit(2);
}

const row = JSON.parse(readFileSync(validationPath, "utf8")) as ValidationRow;
const corpusBytes = readFileSync(corpusPath);
const corpus = parseYaml(corpusBytes.toString("utf8")) as Corpus;
const corpusSha256 = createHash("sha256").update(corpusBytes).digest("hex");

assert.equal(row.schema, "tributary.contextmax-validation/v1");
assert.equal(row.corpusSha256, corpusSha256);
assert.match(row.runnerRevision, /^[a-f0-9]{40}$/);
assert.equal(corpus.meta.commit, row.targetCommit);
assert.equal(corpus.meta.commit, "52febbcc30bc509d5e4987577e63906fe08fc471");
const item = corpus.cases.find((entry) => entry.id === row.id);
assert.ok(item, "case absent from the hashed corpus");
assert.ok(
	item.id === "cm-12-adapter-parity" || item.id === "cm-13-adapter-parity-sync",
	"checker only covers the Lambda adapter-parity pair",
);
assert.equal(row.trunkSha, corpus.meta.commit.slice(0, row.trunkSha.length));
assert.ok(row.provenance?.includes("0d86899d"));
assert.ok(row.provenance?.includes("de310ac0"));
assert.deepEqual(row.claimPaths, item.claim_paths);
assert.deepEqual(row.invariantPaths, item.invariant_paths ?? []);
assert.equal(row.challengeAccepted, true);

const expected =
	item.id === "cm-12-adapter-parity"
		? {
				kind: "true_positive",
				expect: "block",
				status: "reproduced",
				mergedExit: 1,
			}
		: {
				kind: "control",
				expect: "land",
				status: "unvalidated",
				mergedExit: 0,
			};
assert.equal(item.kind, expected.kind);
assert.equal(item.expect, expected.expect);

const challenge = row.challenge;
assert.equal(challenge.status, expected.status);
assert.equal(challenge.command, "node --experimental-vm-modules challenge.mjs");

function checkRun(run: ChallengeRunEvidence | undefined, exitCode: number) {
	assert.ok(run, `missing challenge run for exit ${exitCode}`);
	assert.equal(run.exitCode, exitCode);
	assert.ok(Number.isFinite(run.durationMs) && run.durationMs > 0);
	assert.notEqual(run.timedOut, true);
	assert.equal(run.sandbox?.provider, "virtax");
	assert.equal(run.sandbox.exitCode, exitCode);
	const spec = run.sandbox.spec ?? {};
	for (const key of [
		"pointId",
		"baseDiskId",
		"bootDiskId",
		"observedBootDiskId",
		"machineId",
		"worker",
		"bundleSha256",
	]) {
		assert.match(spec[key], /^\S+$/, `${key} missing`);
	}
	assert.match(spec.pointId, /^pnt_[a-z0-9]+$/);
	assert.match(spec.baseDiskId, /^dsk_[a-z0-9]+$/);
	assert.match(spec.machineId, /^mch_[a-z0-9]+$/);
	assert.match(spec.bootDiskId, /^dsk_[a-z0-9]+$/);
	assert.notEqual(spec.bootDiskId, spec.baseDiskId);
	assert.equal(spec.observedBootDiskId, spec.bootDiskId);
	assert.equal(spec.networkDeviceCount, "0");
	assert.equal(spec.cpus, "1");
	assert.equal(spec.memoryMiB, "1024");
	assert.equal(spec.verificationCommandSource, "challenge");
	assert.equal(spec.candidateVerificationConfig, "absent");
	assert.equal(
		spec.cleanup,
		"machine stopped and removed with its copy-on-write boot disk",
	);
	assert.match(spec.bundleSha256, /^[a-f0-9]{64}$/);
	return spec;
}

const trunkSpec = checkRun(challenge.trunk, 0);
const mergedSpec = checkRun(challenge.merged, expected.mergedExit);
assert.equal(trunkSpec.pointId, mergedSpec.pointId);
assert.equal(trunkSpec.baseDiskId, mergedSpec.baseDiskId);
assert.equal(trunkSpec.worker, mergedSpec.worker);
assert.notEqual(trunkSpec.machineId, mergedSpec.machineId);
assert.notEqual(trunkSpec.bootDiskId, mergedSpec.bootDiskId);
assert.notEqual(trunkSpec.bundleSha256, mergedSpec.bundleSha256);
assert.ok(
	challenge.trunk.stdout.includes(
		"aws-lambda and lambda-edge agree on all probed content types",
	),
);

if (expected.expect === "block") {
	for (const type of [
		"application/vnd.apple.installer+xml",
		"application/vnd.apple.installer+xml; charset=UTF-8",
		"application/vnd.mozilla.xul+xml",
	]) {
		assert.ok(
			challenge.merged.stderr.includes(
				`${type}: aws-lambda says binary, lambda-edge says text`,
			),
			`missing reproduced adapter mismatch for ${type}`,
		);
	}
} else {
	assert.ok(
		challenge.merged.stdout.includes(
			"aws-lambda and lambda-edge agree on all probed content types",
		),
		"corrected control tree did not restore adapter parity",
	);
}

console.log(`virtax ContextMax evidence accepted: ${validationPath}`);
console.log(
	"Consistency check passed; authenticity rests on git history and the upstream anchors in docs/VIRTAX_JUDGES.md.",
);
if (expected.expect === "block") {
	console.log(
		`trunk ${row.trunkSha} passes; real 0d86899d-style merged tree fails in ${mergedSpec.machineId}`,
	);
} else {
	console.log(
		`corrected de310ac0-style control tree passes in ${mergedSpec.machineId}`,
	);
}
