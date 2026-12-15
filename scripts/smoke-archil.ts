import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { Archil } from "disk";

const OUT =
	process.env.ARCHIL_SMOKE_EVIDENCE ?? "eval_results/archil-smoke.json";

function requiredEnv(name: string): string {
	const value = process.env[name];
	if (!value)
		throw new Error(`${name} is required (put it in .env or export it)`);
	return value;
}

async function main() {
	const { makeSandboxGate } = await import("../server/sandbox");
	requiredEnv("ARCHIL_API_KEY");
	requiredEnv("ARCHIL_REGION");
	process.env.TRIBUTARY_SANDBOX = "archil";
	const gate = makeSandboxGate();
	if (!gate) throw new Error("Archil sandbox gate was not enabled");

	const started = Date.now();
	const result = await gate({
		"package.json": JSON.stringify({ name: "archil-smoke", version: "0.0.0" }),
		"src/index.js": "exports.answer = 42;\n",
		"verify.cjs":
			"const { answer } = require('./src/index.js');\n" +
			"if (answer !== 42) throw new Error('bad answer');\n" +
			"console.log('archil verification ok');\n",
	});
	if (!result.ok) {
		throw new Error(result.reason ?? "Archil gate failed");
	}

	const spec = result.evidence.spec ?? {};
	const diskId = spec.diskId;
	const resultKey = spec.resultKey;
	const auditKey = spec.auditKey;
	const manifestKey = spec.manifestKey;
	if (!diskId || !resultKey || !auditKey || !manifestKey) {
		throw new Error(
			`Archil evidence keys missing from gate spec: ${JSON.stringify(spec)}`,
		);
	}

	const client = new Archil({
		apiKey: requiredEnv("ARCHIL_API_KEY"),
		region: requiredEnv("ARCHIL_REGION"),
	});
	const disk = await client.disks.get(diskId);
	const resultRecord = JSON.parse(
		Buffer.from(await disk.getObject(resultKey)).toString("utf8"),
	) as Record<string, unknown>;
	const manifest = JSON.parse(
		Buffer.from(await disk.getObject(manifestKey)).toString("utf8"),
	) as Record<string, unknown>;
	const auditText = Buffer.from(await disk.getObject(auditKey)).toString(
		"utf8",
	);
	const auditRows = auditText
		.trim()
		.split("\n")
		.filter(Boolean)
		.map((line) => JSON.parse(line) as Record<string, unknown>);
	const auditRecord = auditRows.find((row) => row.runId === resultRecord.runId);
	if (!auditRecord) {
		throw new Error(
			`run ${String(resultRecord.runId)} not found in ${auditKey}`,
		);
	}

	const evidence = {
		schema: "tributary.archil-smoke/v1",
		at: new Date().toISOString(),
		wallTimeMs: Date.now() - started,
		gate: result.evidence,
		readback: {
			diskId,
			resultKey,
			manifestKey,
			auditKey,
			resultRunId: resultRecord.runId,
			resultSchema: resultRecord.schema,
			manifestSchema: manifest.schema,
			manifestFileCount: manifest.fileCount,
			auditRowsRead: auditRows.length,
			auditRecordMatched: true,
			serverTiming: resultRecord.serverTiming,
		},
	};
	mkdirSync(dirname(OUT), { recursive: true });
	writeFileSync(OUT, JSON.stringify(evidence, null, 2));
	console.log(
		JSON.stringify(
			{ ok: true, out: OUT, readback: evidence.readback },
			null,
			2,
		),
	);
}

main().catch((err) => {
	console.error(err instanceof Error ? err.message : err);
	process.exit(1);
});
