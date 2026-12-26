import { spawnSync } from "node:child_process";
import {
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import {
	ARCHIL_EXTRACT_SOURCE,
	assertArchilRelativePath,
	buildArchilGateBundle,
	sandboxProvider,
} from "../server/sandbox";

let failures = 0;

function check(name: string, cond: boolean, detail = "") {
	if (cond) {
		console.log(`  ✅ ${name}`);
	} else {
		failures++;
		console.log(`  ❌ ${name} ${detail}`);
	}
}

function unpackedBundle(files: Record<string, string>) {
	return JSON.parse(
		gunzipSync(buildArchilGateBundle(files)).toString("utf8"),
	) as {
		schema: string;
		files: Record<string, string>;
		gate: string;
	};
}

function materialize(bundleBody: unknown): {
	dir: string;
	code: number;
	stdout: string;
	stderr: string;
} {
	const dir = mkdtempSync(join(tmpdir(), "tributary-archil-payload-"));
	writeFileSync(
		join(dir, "bundle.json.gz"),
		gzipSync(JSON.stringify(bundleBody)),
	);
	writeFileSync(join(dir, "extract.cjs"), ARCHIL_EXTRACT_SOURCE);
	const result = spawnSync(process.execPath, ["extract.cjs"], {
		cwd: dir,
		encoding: "utf8",
	});
	return {
		dir,
		code: result.status ?? 1,
		stdout: result.stdout,
		stderr: result.stderr,
	};
}

function main() {
	console.log("🧪 Archil sandbox payload harness\n");

	console.log("Case: provider selection is explicit");
	const previousProvider = process.env.TRIBUTARY_SANDBOX;
	delete process.env.TRIBUTARY_SANDBOX;
	check(
		"Archil is opt-in, not implicit",
		sandboxProvider() !== "archil",
		sandboxProvider(),
	);
	process.env.TRIBUTARY_SANDBOX = "archil";
	check(
		"TRIBUTARY_SANDBOX=archil selects the Archil provider",
		sandboxProvider() === "archil",
		sandboxProvider(),
	);
	if (previousProvider === undefined) delete process.env.TRIBUTARY_SANDBOX;
	else process.env.TRIBUTARY_SANDBOX = previousProvider;

	console.log(
		"\nCase: compressed bundle carries files, gate, and verify overlay",
	);
	const previousVerify = process.env.TRIBUTARY_VERIFY_COMMAND;
	process.env.TRIBUTARY_VERIFY_COMMAND = JSON.stringify({
		command: "node verify.cjs",
		timeoutMs: 1000,
	});
	const bundle = unpackedBundle({
		"package.json": JSON.stringify({ name: "fixture" }),
		"src/index.js": "exports.x = 1;\n",
		".tributary-verify.json": JSON.stringify({
			command: "node",
			args: ["attacker-verify.cjs"],
		}),
	});
	check(
		"schema is versioned",
		bundle.schema === "tributary.archil-gate-input/v1",
	);
	check(
		"source file is present",
		bundle.files["src/index.js"] === "exports.x = 1;\n",
	);
	check("gate source is present", bundle.gate.includes("walk"));
	check(
		"verification overlay is injected",
		JSON.parse(bundle.files[".tributary-verify.json"]).command ===
			"node verify.cjs",
	);
	if (previousVerify === undefined) delete process.env.TRIBUTARY_VERIFY_COMMAND;
	else process.env.TRIBUTARY_VERIFY_COMMAND = previousVerify;

	delete process.env.TRIBUTARY_VERIFY_COMMAND;
	const fallbackBundle = unpackedBundle({
		"package.json": JSON.stringify({ name: "fixture" }),
		"verify.cjs": "console.log('repository verification');\n",
		".tributary-verify.json": JSON.stringify({
			command: "node",
			args: ["attacker-verify.cjs"],
		}),
	});
	check(
		"candidate verify config is stripped without an operator command",
		fallbackBundle.files[".tributary-verify.json"] === undefined,
		JSON.stringify(fallbackBundle.files),
	);
	if (previousVerify === undefined) delete process.env.TRIBUTARY_VERIFY_COMMAND;
	else process.env.TRIBUTARY_VERIFY_COMMAND = previousVerify;

	console.log("\nCase: uploaded extractor materializes the workspace");
	const extracted = materialize(bundle);
	try {
		check("extractor exits zero", extracted.code === 0, extracted.stderr);
		check(
			"nested source file is written",
			readFileSync(join(extracted.dir, "work/src/index.js"), "utf8") ===
				"exports.x = 1;\n",
		);
		check(
			"gate is written in the workspace",
			existsSync(join(extracted.dir, "work/.tributary-gate.mjs")),
		);
	} finally {
		rmSync(extracted.dir, { recursive: true, force: true });
	}

	console.log(
		"\nCase: path traversal is rejected before upload and extraction",
	);
	let rejected = false;
	try {
		assertArchilRelativePath("../escape.js");
	} catch {
		rejected = true;
	}
	check("bundle builder rejects ../ paths", rejected);
	const malicious = materialize({
		files: { "../escape.js": "bad" },
		gate: "console.log('bad')",
	});
	try {
		check("extractor rejects malicious bundles", malicious.code !== 0);
		check(
			"no escape file is written",
			!existsSync(join(malicious.dir, "escape.js")),
		);
	} finally {
		rmSync(malicious.dir, { recursive: true, force: true });
	}

	console.log("\nCase: extractor source is valid CommonJS");
	const syntaxDir = mkdtempSync(join(tmpdir(), "tributary-extract-syntax-"));
	try {
		const extractor = join(syntaxDir, "extract.cjs");
		writeFileSync(extractor, ARCHIL_EXTRACT_SOURCE);
		const result = spawnSync(process.execPath, ["--check", extractor], {
			encoding: "utf8",
		});
		check(
			"node --check accepts extract.cjs",
			result.status === 0,
			result.stderr,
		);
	} finally {
		rmSync(syntaxDir, { recursive: true, force: true });
	}

	console.log(
		failures === 0 ? "\nAll cases passed." : `\n${failures} case(s) failed.`,
	);
	process.exit(failures === 0 ? 0 : 1);
}

try {
	main();
} catch (err) {
	console.error(err);
	process.exit(1);
}
