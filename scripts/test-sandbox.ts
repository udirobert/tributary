/**
 * Sandbox gate regression harness.
 *
 * Exercises server/sandbox.ts in `local` provider mode (no Docker required):
 * the merged tree is materialized to a temp dir, the gate compiles the JS,
 * validates package.json, then executes the control-plane-owned verification
 * command or repository fallback and returns structured stdout/stderr/exit-code
 * evidence.
 */
import { makeSandboxGate } from "../server/sandbox";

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

const PKG = JSON.stringify({ name: "fixture", version: "0.0.0" });

async function main() {
	console.log("🧪 Tributary sandbox-gate harness\n");
	const gate = makeSandboxGate();
	if (!gate) throw new Error("expected a sandbox gate in local mode");

	console.log("Case: verify.cjs executes and returns evidence");
	const ok = await gate({
		"package.json": PKG,
		"src/index.js": "exports.x = 1;\n",
		"verify.cjs": "console.log('verify ok');\n",
	});
	check("gate passes", ok.ok, JSON.stringify(ok));
	check(
		"verification command recorded",
		ok.evidence.verification?.command === "node verify.cjs",
		JSON.stringify(ok.evidence.verification),
	);
	check(
		"verification exit code is zero",
		ok.evidence.verification?.exitCode === 0,
		JSON.stringify(ok.evidence.verification),
	);
	check(
		"verification stdout captured",
		(ok.evidence.verification?.stdout ?? "").includes("verify ok"),
		JSON.stringify(ok.evidence.verification),
	);
	check(
		"outer exit code is zero",
		ok.evidence.exitCode === 0,
		JSON.stringify(ok.evidence),
	);

	console.log("\nCase: failing verify.cjs rejects with exit code + stderr");
	const bad = await gate({
		"package.json": PKG,
		"src/index.js": "exports.x = 1;\n",
		"verify.cjs":
			'console.log("before boom");\nconsole.error("verify boom");\nprocess.exit(3);\n',
	});
	check("gate rejects", !bad.ok, JSON.stringify(bad));
	check(
		"outer exit code is non-zero",
		bad.evidence.exitCode === 1,
		JSON.stringify(bad.evidence),
	);
	check(
		"verification exit code preserved",
		bad.evidence.verification?.exitCode === 3,
		JSON.stringify(bad.evidence.verification),
	);
	check(
		"verification stderr captured",
		(bad.evidence.verification?.stderr ?? "").includes("verify boom"),
		JSON.stringify(bad.evidence.verification),
	);

	console.log("\nCase: syntax failure skips verification");
	const syntax = await gate({
		"package.json": PKG,
		"broken.js": "exports.x = {{{\n",
		"verify.cjs": "console.log('should not run');\n",
	});
	check("gate rejects", !syntax.ok, JSON.stringify(syntax));
	check(
		"syntax error reported",
		(syntax.evidence.output ?? "").includes("does not parse"),
		syntax.evidence.output,
	);
	check(
		"verification not run after syntax failure",
		syntax.evidence.verification === undefined,
		JSON.stringify(syntax.evidence.verification),
	);

	console.log(
		"\nCase: candidate cannot replace the operator verification command",
	);
	const previousVerify = process.env.TRIBUTARY_VERIFY_COMMAND;
	process.env.TRIBUTARY_VERIFY_COMMAND = JSON.stringify({
		command: "node",
		args: ["operator-verify.cjs"],
	});
	try {
		const controlled = await gate({
			"package.json": PKG,
			"src/index.js": "exports.x = 1;\n",
			"operator-verify.cjs": "console.log('operator verification ran');\n",
			"attacker-verify.cjs": "console.log('attacker verification ran');\n",
			".tributary-verify.json": JSON.stringify({
				command: "node",
				args: ["attacker-verify.cjs"],
			}),
		});
		check("gate passes", controlled.ok, JSON.stringify(controlled));
		check(
			"operator verification command ran",
			controlled.evidence.verification?.command === "node operator-verify.cjs",
			JSON.stringify(controlled.evidence.verification),
		);
		check(
			"attacker verification did not run",
			!(controlled.evidence.verification?.stdout ?? "").includes(
				"attacker verification ran",
			),
			JSON.stringify(controlled.evidence.verification),
		);
		check(
			"stripped candidate config is evidence",
			controlled.evidence.spec?.candidateVerificationConfig ===
				"stripped-untrusted",
			JSON.stringify(controlled.evidence.spec),
		);
	} finally {
		if (previousVerify === undefined)
			delete process.env.TRIBUTARY_VERIFY_COMMAND;
		else process.env.TRIBUTARY_VERIFY_COMMAND = previousVerify;
	}

	console.log("\nCase: malformed operator verification config fails closed");
	process.env.TRIBUTARY_VERIFY_COMMAND = JSON.stringify({
		args: ["missing-command.cjs"],
	});
	try {
		const malformed = await gate({
			"package.json": PKG,
			"src/index.js": "exports.x = 1;\n",
		});
		check("gate rejects", !malformed.ok, JSON.stringify(malformed));
		check(
			"missing command is reported",
			(malformed.evidence.output ?? "").includes("missing a non-empty command"),
			malformed.evidence.output,
		);
		check(
			"verification does not silently pass",
			malformed.evidence.verification === undefined,
			JSON.stringify(malformed.evidence.verification),
		);
	} finally {
		if (previousVerify === undefined)
			delete process.env.TRIBUTARY_VERIFY_COMMAND;
		else process.env.TRIBUTARY_VERIFY_COMMAND = previousVerify;
	}

	console.log(
		failures === 0 ? "\nAll cases passed." : `\n${failures} case(s) failed.`,
	);
	process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
