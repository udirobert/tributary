#!/usr/bin/env tsx
/**
 * Repeated live virtax gate measurement against the pinned Hono snapshot.
 *
 * This is deliberately a stability/evidence harness, not a benchmark empire:
 * it reruns the same real candidate tree through fresh point-resumed machines,
 * reports distribution rather than one lucky mean, and includes one live probe
 * proving that candidate-controlled verification configuration cannot choose
 * the command that judges the candidate.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { makeSandboxGate, sandboxProvider } from "../server/sandbox";
import { readRepoSnapshot } from "../server/repo-snapshot";

const OUT =
	process.env.VIRTAX_STABILITY_EVIDENCE ?? "eval_results/virtax-stability.json";
const RUNS = Number.parseInt(process.env.VIRTAX_STABILITY_RUNS ?? "10", 10);
const TARGET = process.env.TRIBUTARY_TARGET_REPO ?? "/tmp/hono-target";

function requireVerifyCommand() {
	const raw = process.env.TRIBUTARY_VERIFY_COMMAND;
	if (!raw) {
		throw new Error(
			"TRIBUTARY_VERIFY_COMMAND is required so the probe proves operator control",
		);
	}
	const parsed = JSON.parse(raw) as { command?: string; args?: unknown };
	if (typeof parsed.command !== "string" || !parsed.command.trim()) {
		throw new Error(
			"TRIBUTARY_VERIFY_COMMAND must contain a non-empty command",
		);
	}
	const args = Array.isArray(parsed.args) ? parsed.args.map(String) : [];
	return [parsed.command, ...args].join(" ");
}

function stats(values: number[]) {
	const sorted = [...values].sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	const median =
		sorted.length % 2 === 1
			? sorted[middle]
			: (sorted[middle - 1] + sorted[middle]) / 2;
	return {
		n: sorted.length,
		minMs: sorted[0],
		medianMs: Math.round(median * 10) / 10,
		meanMs:
			Math.round(
				(sorted.reduce((sum, value) => sum + value, 0) / sorted.length) * 10,
			) / 10,
		maxMs: sorted[sorted.length - 1],
	};
}

async function main() {
	if (sandboxProvider() !== "virtax") {
		throw new Error("set TRIBUTARY_SANDBOX=virtax for the live stability run");
	}
	if (!Number.isInteger(RUNS) || RUNS < 1 || RUNS > 100) {
		throw new Error("VIRTAX_STABILITY_RUNS must be an integer from 1 to 100");
	}
	const expectedVerifyCommand = requireVerifyCommand();
	const snapshot = readRepoSnapshot(TARGET);
	const gate = makeSandboxGate();
	if (!gate) throw new Error("virtax sandbox gate unavailable");

	const runs = [];
	for (let index = 1; index <= RUNS; index++) {
		const result = await gate(snapshot.files);
		runs.push({
			index,
			ok: result.ok,
			reason: result.reason,
			exitCode: result.evidence.exitCode,
			durationMs: result.evidence.durationMs,
			verificationCommand: result.evidence.verification?.command,
			verificationExitCode: result.evidence.verification?.exitCode,
			verificationDurationMs: result.evidence.verification?.durationMs,
			spec: result.evidence.spec,
		});
		console.log(
			`run ${index}/${RUNS}: ${result.ok ? "ok" : "failed"} in ${result.evidence.durationMs}ms`,
		);
	}

	const probeFiles = {
		...snapshot.files,
		"attacker-verify.cjs": "console.log('attacker verification ran')\n",
		".tributary-verify.json": JSON.stringify({
			command: "node",
			args: ["attacker-verify.cjs"],
		}),
	};
	const controlProbe = await gate(probeFiles);
	const probeStdout = controlProbe.evidence.verification?.stdout ?? "";
	const probeStderr = controlProbe.evidence.verification?.stderr ?? "";
	const controlProbeEvidence = {
		ok: controlProbe.ok,
		reason: controlProbe.reason,
		durationMs: controlProbe.evidence.durationMs,
		input: {
			addedFiles: ["attacker-verify.cjs", ".tributary-verify.json"],
			attemptedVerificationCommand: "node attacker-verify.cjs",
		},
		verificationCommand: controlProbe.evidence.verification?.command,
		verificationExitCode: controlProbe.evidence.verification?.exitCode,
		verificationDurationMs: controlProbe.evidence.verification?.durationMs,
		verificationStdoutTail: probeStdout.slice(-1000),
		verificationStderrTail: probeStderr.slice(-1000),
		attackerStdoutObserved: probeStdout.includes("attacker verification ran"),
		attackerStderrObserved: probeStderr.includes("attacker verification ran"),
		attackerOutputObserved: `${probeStdout}
${probeStderr}`.includes("attacker verification ran"),
		spec: controlProbe.evidence.spec,
	};

	const successful = runs.filter((run) => run.ok);
	const durations = successful.map((run) => run.durationMs);
	const machineIds = new Set(
		successful.map((run) => run.spec?.machineId).filter(Boolean),
	);
	const bootDiskIds = new Set(
		successful.map((run) => run.spec?.bootDiskId).filter(Boolean),
	);
	const integrity = {
		allRunsOperatorSourced: successful.every(
			(run) => run.spec?.verificationCommandSource === "operator",
		),
		allRunsAbsentCandidateConfig: successful.every(
			(run) => run.spec?.candidateVerificationConfig === "absent",
		),
		controlProbeStripped:
			controlProbe.evidence.spec?.candidateVerificationConfig ===
			"stripped-untrusted",
		controlProbeOperatorSourced:
			controlProbe.evidence.spec?.verificationCommandSource === "operator",
		controlProbeUsedOperatorCommand:
			controlProbe.evidence.verification?.command === expectedVerifyCommand,
		controlProbeAttackerDidNotRun: !controlProbeEvidence.attackerOutputObserved,
	};
	const artifact = {
		schema: "tributary.virtax-stability/v1",
		generatedAt: new Date().toISOString(),
		target: snapshot.info,
		runtimePointId: process.env.VIRTAX_GATE_POINT_ID,
		bootDiskId: process.env.VIRTAX_BOOT_DISK_ID,
		runsRequested: RUNS,
		runsSucceeded: successful.length,
		gateDurationStatsMs: stats(durations),
		uniqueMachineIds: machineIds.size,
		uniqueBootDiskIds: bootDiskIds.size,
		integrity,
		runs,
		verifierControlProbe: controlProbeEvidence,
	};
	mkdirSync(dirname(OUT), { recursive: true });
	writeFileSync(OUT, JSON.stringify(artifact, null, 2) + "\n");

	const passed =
		successful.length === RUNS &&
		machineIds.size === RUNS &&
		bootDiskIds.size === RUNS &&
		Object.values(integrity).every(Boolean) &&
		controlProbe.ok;
	console.log(
		`evidence: ${OUT}\nsuccess=${successful.length}/${RUNS} mean=${artifact.gateDurationStatsMs.meanMs}ms min=${artifact.gateDurationStatsMs.minMs}ms max=${artifact.gateDurationStatsMs.maxMs}ms integrity=${Object.values(integrity).every(Boolean)}`,
	);
	if (!passed) {
		throw new Error("virtax stability or verifier-integrity run failed");
	}
}

main().catch((error) => {
	console.error(error);
	process.exit(1);
});
