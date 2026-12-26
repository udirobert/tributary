/**
 * Challenge replay harness.
 *
 * Proves the authority boundary mechanics: a challenge only counts as
 * `reproduced` when it passes on the pre-merge trunk and fails on the merged
 * candidate. Also smoke-tests the dependency-free TS loader against the pinned
 * Hono checkout when it is present.
 */
import { replayChallenge, type ChallengeSpec } from "../server/challenge";

process.env.TRIBUTARY_SANDBOX = "local";

let failures = 0;
function check(name: string, cond: boolean, detail = "") {
	if (cond) {
		console.log(`  ✅ ${name}`);
	} else {
		failures++;
		console.log(`  ❌ ${name} ${detail}`);
	}
}

const LIB = "exports.add = (a, b) => a + b;\n";
const BROKEN = "exports.add = (a, b) => a - b;\n";

const CHALLENGE: ChallengeSpec = {
	command: "node",
	args: ["challenge.cjs"],
	files: {
		"challenge.cjs": `const { add } = require("./lib.cjs");
if (add(2, 2) !== 4) {
	console.error("add(2, 2) = " + add(2, 2));
	process.exit(1);
}
console.log("add ok");
`,
	},
};

async function main() {
	console.log("🧪 Tributary challenge-replay harness\n");

	console.log("Case: merged candidate breaks an invariant trunk satisfies");
	const reproduced = await replayChallenge({
		trunk: { "lib.cjs": LIB },
		merged: { "lib.cjs": BROKEN },
		challenge: CHALLENGE,
	});
	check(
		"status is reproduced",
		reproduced.status === "reproduced",
		JSON.stringify(reproduced),
	);
	check(
		"trunk run passed",
		reproduced.trunk?.exitCode === 0,
		JSON.stringify(reproduced.trunk),
	);
	check(
		"merged run failed",
		(reproduced.merged?.exitCode ?? 0) !== 0,
		JSON.stringify(reproduced.merged),
	);
	check(
		"merged stderr captured",
		(reproduced.merged?.stderr ?? "").includes("add(2, 2) = 0"),
		JSON.stringify(reproduced.merged),
	);

	console.log(
		"\nCase: trusted challenge wins over the ambient operator verify command",
	);
	const previousVerify = process.env.TRIBUTARY_VERIFY_COMMAND;
	process.env.TRIBUTARY_VERIFY_COMMAND = JSON.stringify({
		command: "node",
		args: ["operator-verify.cjs"],
	});
	let challengedWhileOperatorConfigured;
	try {
		challengedWhileOperatorConfigured = await replayChallenge({
			trunk: { "lib.cjs": LIB },
			merged: { "lib.cjs": BROKEN },
			challenge: CHALLENGE,
		});
	} finally {
		if (previousVerify === undefined)
			delete process.env.TRIBUTARY_VERIFY_COMMAND;
		else process.env.TRIBUTARY_VERIFY_COMMAND = previousVerify;
	}
	check(
		"status is reproduced",
		challengedWhileOperatorConfigured?.status === "reproduced",
		JSON.stringify(challengedWhileOperatorConfigured),
	);
	check(
		"recorded command is the trusted challenge",
		challengedWhileOperatorConfigured?.command === "node challenge.cjs",
		JSON.stringify(challengedWhileOperatorConfigured),
	);

	console.log(
		"\nCase: challenge fails on trunk too — invalid, measures nothing",
	);
	const invalid = await replayChallenge({
		trunk: { "lib.cjs": "exports.add = () => 0;\n" },
		merged: { "lib.cjs": BROKEN },
		challenge: CHALLENGE,
	});
	check(
		"status is invalid",
		invalid.status === "invalid",
		JSON.stringify(invalid),
	);
	check(
		"reason names the trunk",
		(invalid.reason ?? "").includes("trunk"),
		String(invalid.reason),
	);

	console.log(
		"\nCase: merged candidate preserves the invariant — advisory only",
	);
	const unvalidated = await replayChallenge({
		trunk: { "lib.cjs": "exports.add = (a, b) => a + b;\n" },
		merged: { "lib.cjs": "exports.add = (a, b) => b + a;\n" },
		challenge: CHALLENGE,
	});
	check(
		"status is unvalidated",
		unvalidated.status === "unvalidated",
		JSON.stringify(unvalidated),
	);
	check(
		"both runs passed",
		unvalidated.trunk?.exitCode === 0 && unvalidated.merged?.exitCode === 0,
		JSON.stringify(unvalidated),
	);

	console.log("\nCase: provider off — skipped, never blocks");
	const prev = process.env.TRIBUTARY_SANDBOX;
	process.env.TRIBUTARY_SANDBOX = "off";
	const skipped = await replayChallenge({
		trunk: { "lib.cjs": LIB },
		merged: { "lib.cjs": BROKEN },
		challenge: CHALLENGE,
	});
	process.env.TRIBUTARY_SANDBOX = prev;
	check(
		"status is skipped",
		skipped.status === "skipped",
		JSON.stringify(skipped),
	);

	if (failures) {
		console.log(`\n${failures} failure(s)`);
		process.exit(1);
	}
	console.log("\nAll challenge-replay checks passed.");
}

main().catch((error) => {
	console.error(error);
	process.exit(1);
});
