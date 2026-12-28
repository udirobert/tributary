/**
 * Challenge replay: the only path from a review finding to a blocking verdict.
 *
 * A finding names an invariant; a challenge is the executable proof that the
 * merged candidate breaks it. The challenge runs twice in the sandbox — first
 * against the pre-merge trunk tree, then against the merged candidate. It only
 * counts as `reproduced` when trunk passes and the merged tree fails. A
 * challenge that fails on trunk measures nothing and is rejected as `invalid`;
 * one that passes on the merged tree is `unvalidated` and stays advisory.
 *
 * The challenge is self-contained: its files are added to a copy of the tree,
 * and its verification command is passed to the sandbox out-of-band. Because
 * `.tributary-verify.json` is control-plane configuration rather than tree
 * content, a candidate cannot replace the command that judges it. No
 * dependency install, no network.
 */
import type { SandboxGate } from "../src/merge";
import { makeSandboxGate } from "./sandbox";

export interface ChallengeSpec {
	/** Executable, resolved inside the sandbox (e.g. `node`). */
	command: string;
	args: string[];
	/** Files added to the tree before the run (challenge.mjs, loader, fixtures). */
	files: Record<string, string>;
}

export interface ChallengeRun {
	exitCode: number;
	durationMs: number;
	timedOut: boolean;
	stdout: string;
	stderr: string;
	sandbox?: {
		provider: string;
		spec?: Record<string, string>;
		exitCode: number;
		durationMs: number;
		timedOut?: boolean;
	};
}

export type ChallengeStatus =
	"reproduced" | "unvalidated" | "invalid" | "skipped";

export interface ChallengeReplay {
	status: ChallengeStatus;
	command: string;
	trunk?: ChallengeRun;
	merged?: ChallengeRun;
	reason?: string;
}

const MAX_TEXT = 8_000;
const clip = (s: string) =>
	s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}\n… [truncated]` : s;

function withChallenge(
	tree: Record<string, string>,
	spec: ChallengeSpec,
): Record<string, string> {
	return {
		...tree,
		...spec.files,
	};
}

async function runOnce(
	gate: SandboxGate,
	tree: Record<string, string>,
	spec: ChallengeSpec,
): Promise<ChallengeRun> {
	const result = await gate(withChallenge(tree, spec), {
		trustedVerification: {
			command: spec.command,
			args: spec.args,
		},
	});
	const verification = result.evidence.verification;
	if (!verification) {
		// The gate never reached the challenge command (syntax sweep, missing
		// interpreter). Report the gate's own evidence so the failure is visible.
		return {
			exitCode: result.evidence.exitCode,
			durationMs: result.evidence.durationMs,
			timedOut: Boolean(result.evidence.timedOut),
			stdout: clip(result.evidence.stdout ?? result.evidence.output),
			stderr: clip(result.evidence.stderr ?? ""),
			sandbox: {
				provider: result.evidence.provider,
				spec: result.evidence.spec,
				exitCode: result.evidence.exitCode,
				durationMs: result.evidence.durationMs,
				timedOut: result.evidence.timedOut,
			},
		};
	}
	return {
		exitCode: verification.exitCode,
		durationMs: verification.durationMs,
		timedOut: verification.timedOut,
		stdout: clip(verification.stdout),
		stderr: clip(verification.stderr),
		sandbox: {
			provider: result.evidence.provider,
			spec: result.evidence.spec,
			exitCode: result.evidence.exitCode,
			durationMs: result.evidence.durationMs,
			timedOut: result.evidence.timedOut,
		},
	};
}

export interface ReplayArgs {
	/** Pre-merge tree (path -> content). */
	trunk: Record<string, string>;
	/** Merged candidate tree. */
	merged: Record<string, string>;
	challenge: ChallengeSpec;
	/** Injected in tests; defaults to the process-wide sandbox gate. */
	gate?: SandboxGate;
}

export async function replayChallenge(
	args: ReplayArgs,
): Promise<ChallengeReplay> {
	const gate = args.gate ?? makeSandboxGate();
	const command = [args.challenge.command, ...args.challenge.args].join(" ");
	if (!gate) {
		return {
			status: "skipped",
			command,
			reason: "sandbox disabled (TRIBUTARY_SANDBOX=off)",
		};
	}
	if (!args.challenge.command.trim() || args.challenge.args.length === 0) {
		return { status: "invalid", command, reason: "challenge has no command" };
	}

	const trunk = await runOnce(gate, args.trunk, args.challenge);
	if (trunk.timedOut) {
		return {
			status: "invalid",
			command,
			trunk,
			reason: "challenge timed out on trunk — it is not measuring the merge",
		};
	}
	if (trunk.exitCode !== 0) {
		return {
			status: "invalid",
			command,
			trunk,
			reason: `challenge exited ${trunk.exitCode} on trunk — it must pass before the merge to isolate the break`,
		};
	}

	const merged = await runOnce(gate, args.merged, args.challenge);
	if (merged.timedOut) {
		// A timeout is a failure, but not a proven break; keep it advisory.
		return {
			status: "unvalidated",
			command,
			trunk,
			merged,
			reason: "challenge timed out on the merged tree",
		};
	}
	if (merged.exitCode !== 0) {
		return { status: "reproduced", command, trunk, merged };
	}
	return {
		status: "unvalidated",
		command,
		trunk,
		merged,
		reason:
			"challenge passed on the merged tree — the finding is advisory only",
	};
}
