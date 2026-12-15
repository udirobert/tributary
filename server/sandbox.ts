/**
 * The containment layer: the merged tree's checks run inside an isolated
 * sandbox, not in the control-plane process. In `docker` mode each gate run
 * gets a throwaway container — no network, no capabilities, read-only mount,
 * memory/CPU/pid caps — destroyed after the run. In `local` mode (for
 * machines without Docker, e.g. a dev laptop) it degrades to a child process
 * with an empty environment and a hard timeout: honest but weaker isolation.
 * `off` disables the sandbox and falls back to the in-process fixture gate.
 *
 * The gate is real executed work: it compiles every JS file in the merged
 * tree (syntax check), validates package.json, then runs the repo's
 * verification command — `verify.cjs` / `verify.js`, or `npm test` when the
 * manifest declares one — and returns stdout/stderr/exit code as evidence.
 * Verification scripts are CommonJS because the in-process semantic gate is
 * CJS-oriented; ESM `verify.mjs` is a known follow-up.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
	chmodSync,
	existsSync,
	mkdtempSync,
	mkdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { Archil, type Disk, type ExecResult } from "disk";
import type {
	GateEvidence,
	SandboxGate,
	SandboxGateResult,
} from "../src/merge";

if (existsSync(".env")) {
	const loadEnvFile = (
		process as unknown as { loadEnvFile?: (path: string) => void }
	).loadEnvFile;
	loadEnvFile?.call(process, ".env");
}

const DOCKER_IMAGE = process.env.SANDBOX_IMAGE ?? "node:22-alpine";
const TIMEOUT_MS = 30_000;
const GATE_FILENAME = ".tributary-gate.mjs";
const MARKER = "__TRIBUTARY_GATE_RESULT__";

const GATE_SOURCE = `import { spawnSync } from "node:child_process";
import { readdirSync, statSync, readFileSync, existsSync } from "node:fs";
import { join, relative, dirname } from "node:path";
import vm from "node:vm";
import { stripTypeScriptTypes } from "node:module";

// Module-mode parsing is the only way to validate ESM syntax; vm.Script is
// script-mode and rejects 'export'. Requires --experimental-vm-modules, which
// the gate's spawn sets. When unavailable, fall back to script mode.
const SourceTextModule = vm.SourceTextModule;
const parses = (source, filename) => {
	if (SourceTextModule) {
		try {
			new SourceTextModule(source, { identifier: filename });
			return true;
		} catch (e) {
			// A script-only construct (top-level return, bare 'with') still
			// deserves a script-mode attempt before we call it broken.
			try {
				new vm.Script(source, { filename });
				return true;
			} catch {
				console.error(filename + ": " + e.message);
				return false;
			}
		}
	}
	try {
		new vm.Script(source, { filename });
		return true;
	} catch (e) {
		console.error(filename + ": " + e.message);
		return false;
	}
};
const root = process.cwd();
const VERIFY_TIMEOUT_MS = 20000;
const MARKER = "__TRIBUTARY_GATE_RESULT__";
const clip = (s, n = 20000) =>
	s.length > n ? s.slice(0, n) + "\\n… [truncated " + (s.length - n) + " chars]" : s;
const sanitize = (s) => clip(String(s).split(root).join("."));
let pkg = null;
let packageInvalid = false;
if (existsSync(join(root, "package.json"))) {
	try {
		pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
	} catch (e) {
		packageInvalid = true;
		console.error("package.json invalid: " + e.message);
	}
}
const files = [];
const walk = (d) => {
	for (const n of readdirSync(d)) {
		if (n === ".git" || n === "node_modules" || n === ".tributary-gate.mjs") continue;
		const f = join(d, n);
		const s = statSync(f);
		if (s.isDirectory()) walk(f);
		else files.push(f);
	}
};
walk(root);
const hasCustomVerify = existsSync(join(root, ".tributary-verify.json"));
let bad = packageInvalid ? 1 : 0;
for (const f of files) {
	if (!/\\.(mjs|cjs|js|mts|cts|ts|tsx)$/.test(f)) continue;
	// A target repo with an explicit verification command owns compile/test
	// correctness; Node strip-only TS parsing rejects valid TSX/enums/type exports.
	if (hasCustomVerify) break;
	try {
		let source = readFileSync(f, "utf8");
		// TypeScript is stripped before the syntax check so a .ts file is
		// validated as real code rather than skipped. If stripping is
		// unavailable the file is skipped, never silently passed.
		if (/\\.(mts|cts|ts|tsx)$/.test(f)) {
			const strip = stripTypeScriptTypes;
			if (typeof strip !== "function") continue;
			source = strip(source);
		}
		// Parse as a module first, then as a script. vm.Script alone is
		// script-mode and rejects every ESM file ("Unexpected token 'export'"),
		// which silently excluded most real repos from the syntax check.
		if (!parses(source, f)) {
			console.error(relative(root, f) + " does not parse");
			bad++;
		}
	} catch (e) {
		console.error(relative(root, f) + " does not parse: " + e.message);
		bad++;
	}
}
let customVerify = null;
if (existsSync(join(root, ".tributary-verify.json"))) {
	try {
		customVerify = JSON.parse(readFileSync(join(root, ".tributary-verify.json"), "utf8"));
	} catch (e) {
		console.error(".tributary-verify.json invalid: " + e.message);
		bad++;
	}
}
const verifyRel = customVerify ? null : ["verify.cjs", "verify.js"].find((p) => existsSync(join(root, p)));
const useNpm = !customVerify && !verifyRel && pkg && pkg.scripts && typeof pkg.scripts.test === "string" && pkg.scripts.test.trim();
let verify = null;
if (bad === 0) {
	let cmd = null;
	let args = [];
	if (customVerify && typeof customVerify.command === "string") {
		cmd = customVerify.command;
		args = Array.isArray(customVerify.args) ? customVerify.args.map(String) : [];
	} else if (verifyRel) {
		cmd = process.execPath;
		args = [verifyRel];
	} else if (useNpm) {
		cmd = "npm";
		args = ["test"];
	}
	if (cmd) {
		const started = Date.now();
		const env = {
			PATH: [dirname(process.execPath), process.env.PATH, "/usr/local/bin", "/usr/bin", "/bin", "/opt/homebrew/bin"].filter(Boolean).join(":"),
			TMPDIR: "/tmp",
			HOME: "/tmp",
			NODE_ENV: "test",
			CI: "1",
		};
		let v;
		try {
			v = spawnSync(cmd, args, { cwd: root, env, encoding: "utf8", timeout: VERIFY_TIMEOUT_MS, maxBuffer: 1024 * 1024 });
		} catch (e) {
			v = { status: 1, stdout: "", stderr: String(e), error: e };
		}
		const enoent = v.error && v.error.code === "ENOENT";
		const skipped = cmd === "npm" && enoent;
		const timedOut = v.signal === "SIGTERM" || v.signal === "SIGKILL" || Boolean(v.error && v.error.code === "ETIMEDOUT");
		const exitCode = skipped ? 0 : typeof v.status === "number" ? v.status : 1;
		const stdout = sanitize(v.stdout ?? "");
		const stderr = sanitize(v.stderr ?? "");
		verify = {
			command: customVerify ? [cmd, ...args].join(" ") : cmd === process.execPath ? "node " + verifyRel : "npm test",
			exitCode,
			durationMs: Date.now() - started,
			timedOut,
			skipped,
			reason: skipped ? "npm not available in sandbox PATH" : timedOut ? "verification timed out" : undefined,
			stdout,
			stderr,
		};
		if (!skipped && exitCode !== 0) bad++;
	}
}
console.log("sandbox gate: checked " + files.length + " file(s)" + (verify ? ", ran " + verify.command : ""));
console.log(MARKER + JSON.stringify({ bad, verify }));
process.exit(bad ? 1 : 0);
`;

let dockerAvailable: boolean | null = null;
function hasDocker(): boolean {
	if (dockerAvailable === null) {
		dockerAvailable =
			spawnSync("docker", ["version"], { stdio: "ignore" }).status === 0;
	}
	return dockerAvailable;
}

export type SandboxProvider = "docker" | "local" | "archil" | "off";

export function sandboxProvider(): SandboxProvider {
	const p = process.env.TRIBUTARY_SANDBOX;
	if (p === "docker" || p === "local" || p === "archil" || p === "off") {
		return p;
	}
	return hasDocker() ? "docker" : "local";
}

/** The containment boundary, as displayed in the task's gate evidence. */
const DOCKER_SPEC: Record<string, string> = {
	isolation: "container",
	network: "none",
	filesystem: "read-only",
	capabilities: "none",
	privileges: "no-new-privileges",
	memory: "256 MB",
	cpu: "0.5",
	pids: "64",
	lifecycle: "destroyed after run",
};

const LOCAL_SPEC: Record<string, string> = {
	isolation: "child process",
	environment: "empty — no inherited secrets",
	workspace: "temp dir",
	timeout: `${TIMEOUT_MS / 1000}s`,
	note: "dev fallback — deploy with docker for real containment",
};

const ARCHIL_SPEC: Record<string, string> = {
	isolation: "firecracker microvm",
	workspace: "durable Archil disk",
	lifecycle: "microvm exits after the command; files and evidence persist",
	evidence: "input bundle, gate result and append-only JSONL audit record",
};

interface ArchilExecOutcome {
	result: ExecResult;
	egress: string;
}

let archilClient: Archil | undefined;
let archilDiskPromise: Promise<Disk> | undefined;
let archilNetworkPolicyUnsupported = false;

function requireArchilClient(): Archil {
	const apiKey = process.env.ARCHIL_API_KEY;
	const region = process.env.ARCHIL_REGION;
	if (!apiKey || !region) {
		throw new Error(
			"TRIBUTARY_SANDBOX=archil requires ARCHIL_API_KEY and ARCHIL_REGION",
		);
	}
	archilClient ??= new Archil({ apiKey, region });
	return archilClient;
}

export async function getArchilDisk(): Promise<Disk> {
	archilDiskPromise ??= (async () => {
		const client = requireArchilClient();
		if (process.env.ARCHIL_DISK_ID) {
			return client.disks.get(process.env.ARCHIL_DISK_ID);
		}
		const name = process.env.ARCHIL_DISK_NAME ?? "tributary-gates";
		const existing = await client.disks.list({ name, limit: 10 });
		const disk = existing.find((d) => d.name === name) ?? existing[0];
		if (disk) return disk;
		const created = await client.disks.create({
			name,
			rootAttrs: { uid: 0, gid: 0, mode: 0o755 },
		});
		return created.disk;
	})();
	return archilDiskPromise;
}

export function assertArchilRelativePath(path: string): void {
	const segments = path.split("/");
	if (
		!path ||
		path.startsWith("/") ||
		segments.some((s) => s === "" || s === "." || s === "..")
	) {
		throw new Error(`unsafe Archil workspace path: ${path}`);
	}
}

export const ARCHIL_EXTRACT_SOURCE = `const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const bundle = JSON.parse(zlib.gunzipSync(fs.readFileSync("bundle.json.gz")).toString("utf8"));
for (const [name, content] of Object.entries(bundle.files)) {
	const segments = name.split("/");
	if (!name || name.startsWith("/") || segments.some((s) => s === "" || s === "." || s === "..")) {
		throw new Error("unsafe workspace path: " + name);
	}
	const target = path.join(process.cwd(), "work", name);
	fs.mkdirSync(path.dirname(target), { recursive: true });
	fs.writeFileSync(target, content);
}
fs.writeFileSync(path.join(process.cwd(), "work", ".tributary-gate.mjs"), bundle.gate);
console.log("materialized " + Object.keys(bundle.files).length + " files");
`;

function prepareArchilGateFiles(
	files: Record<string, string>,
): Record<string, string> {
	const gatedFiles = { ...files };
	for (const path of Object.keys(gatedFiles)) assertArchilRelativePath(path);
	if (
		process.env.TRIBUTARY_VERIFY_COMMAND &&
		gatedFiles[".tributary-verify.json"] === undefined
	) {
		gatedFiles[".tributary-verify.json"] = process.env.TRIBUTARY_VERIFY_COMMAND;
	}
	return gatedFiles;
}

function gzipArchilGateFiles(gatedFiles: Record<string, string>): Buffer {
	return gzipSync(
		JSON.stringify({
			schema: "tributary.archil-gate-input/v1",
			files: gatedFiles,
			gate: GATE_SOURCE,
		}),
	);
}

export function buildArchilGateBundle(files: Record<string, string>): Buffer {
	return gzipArchilGateFiles(prepareArchilGateFiles(files));
}

function archilFileManifest(files: Record<string, string>) {
	return Object.entries(files)
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([path, content]) => ({
			path,
			bytes: Buffer.byteLength(content),
			sha256: createHash("sha256").update(content).digest("hex"),
		}));
}

function networkPlanRequired(err: unknown): boolean {
	const message = err instanceof Error ? err.message : String(err);
	return /network_plan_required|sandbox_network_plan_required|network policies require a paid plan/i.test(
		message,
	);
}

function archilExecOptions(withNetworkPolicy: boolean) {
	const image = process.env.ARCHIL_EXEC_IMAGE;
	const base = image ? { baseImage: image } : {};
	if (!withNetworkPolicy) return base;
	return { ...base, network: { egress: { default: "deny" as const } } };
}

async function execOnArchil(
	disk: Disk,
	command: string,
): Promise<ArchilExecOutcome> {
	if (
		process.env.ARCHIL_NETWORK === "default" ||
		archilNetworkPolicyUnsupported
	) {
		return {
			result: await disk.exec(command, archilExecOptions(false)),
			egress: archilNetworkPolicyUnsupported
				? "platform default (network policy requires a paid Archil plan)"
				: "platform default",
		};
	}
	try {
		return {
			result: await disk.exec(command, archilExecOptions(true)),
			egress: "deny-all",
		};
	} catch (err) {
		if (!networkPlanRequired(err)) throw err;
		archilNetworkPolicyUnsupported = true;
		return {
			result: await disk.exec(command, archilExecOptions(false)),
			egress: "platform default (network policy requires a paid Archil plan)",
		};
	}
}

function errorMessage(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}

function archilPrefix(runId: string): string {
	const date = new Date().toISOString().slice(0, 10);
	return `tributary/gates/${date}/${runId}`;
}

function archilCommand(prefix: string): string {
	return [
		`cd /mnt/archil/${prefix}`,
		"node extract.cjs",
		"cd work",
		`timeout ${Math.ceil((TIMEOUT_MS + 5_000) / 1000)}s node --experimental-vm-modules ${GATE_FILENAME}`,
	].join(" && ");
}

interface ArchilEvidenceRecord {
	schema: string;
	runId: string;
	at: string;
	provider: "archil";
	diskId: string;
	diskName: string;
	workspacePrefix: string;
	command: string;
	exitCode: number;
	durationMs: number;
	serverTiming?: ExecResult["timing"];
	fileCount: number;
	fileManifest: ReturnType<typeof archilFileManifest>;
	bundleBytes: number;
	bundleSha256: string;
	stdout: string;
	stderr: string;
	verification?: GateEvidence["verification"];
	spec: Record<string, string>;
}

async function persistArchilEvidence(
	disk: Disk,
	prefix: string,
	record: ArchilEvidenceRecord,
): Promise<{ resultKey: string; auditKey: string }> {
	const resultKey = `${prefix}/result.json`;
	const auditKey =
		process.env.ARCHIL_AUDIT_KEY ?? "tributary/evidence/gate-runs.jsonl";
	const body = JSON.stringify(record, null, 2);
	await disk.putObject(resultKey, body, "application/json");
	await disk.appendObject(auditKey, `${JSON.stringify(record)}\n`, {
		contentType: "application/jsonl",
	});
	return { resultKey, auditKey };
}

async function runArchilGate(
	files: Record<string, string>,
): Promise<SandboxGateResult> {
	const started = Date.now();
	const runId = randomUUID();
	const prefix = archilPrefix(runId);
	const command = archilCommand(prefix);
	try {
		const disk = await getArchilDisk();
		const gatedFiles = prepareArchilGateFiles(files);
		const bundle = gzipArchilGateFiles(gatedFiles);
		const fileManifest = archilFileManifest(gatedFiles);
		const bundleSha256 = createHash("sha256").update(bundle).digest("hex");
		await Promise.all([
			disk.putObject(`${prefix}/bundle.json.gz`, bundle, "application/gzip"),
			disk.putObject(`${prefix}/extract.cjs`, ARCHIL_EXTRACT_SOURCE, {
				contentType: "text/javascript",
			}),
			disk.putObject(
				`${prefix}/manifest.json`,
				JSON.stringify(
					{
						schema: "tributary.archil-gate-manifest/v1",
						runId,
						fileCount: Object.keys(gatedFiles).length,
						files: fileManifest,
						bundleSha256,
					},
					null,
					2,
				),
				"application/json",
			),
		]);
		const { result, egress } = await execOnArchil(disk, command);
		const parsed = parseGateStdout(result.stdout);
		const stdout = parsed.clean.trim();
		const stderr = result.stderr.trim();
		const output = [stdout, stderr].filter(Boolean).join("\n").trim();
		const spec: Record<string, string> = {
			...ARCHIL_SPEC,
			diskId: disk.id,
			diskName: disk.name,
			workspacePrefix: prefix,
			image: process.env.ARCHIL_EXEC_IMAGE ?? "archil default exec image",
			egress,
			bundleSha256,
			manifestKey: `${prefix}/manifest.json`,
			resultKey: `${prefix}/result.json`,
			auditKey:
				process.env.ARCHIL_AUDIT_KEY ?? "tributary/evidence/gate-runs.jsonl",
		};
		const evidence: GateEvidence = {
			provider: "archil",
			spec,
			output,
			stdout,
			stderr,
			exitCode: result.exitCode,
			durationMs: Date.now() - started,
			timedOut: result.exitCode === 124 || undefined,
			verification: parsed.verification,
		};
		const record: ArchilEvidenceRecord = {
			schema: "tributary.archil-gate/v1",
			runId,
			at: new Date().toISOString(),
			provider: "archil",
			diskId: disk.id,
			diskName: disk.name,
			workspacePrefix: prefix,
			command,
			exitCode: result.exitCode,
			durationMs: evidence.durationMs,
			serverTiming: result.timing,
			fileCount: Object.keys(gatedFiles).length,
			fileManifest,
			bundleBytes: bundle.byteLength,
			bundleSha256,
			stdout: clipText(stdout, 20_000),
			stderr: clipText(stderr, 20_000),
			verification: parsed.verification,
			spec,
		};
		let persistenceError: string | undefined;
		try {
			await persistArchilEvidence(disk, prefix, record);
		} catch (err) {
			persistenceError = errorMessage(err);
			spec.evidencePersistenceError = persistenceError;
		}
		if (result.exitCode === 0 && !persistenceError) {
			console.log(`[Sandbox:archil] ${output}`);
			return { ok: true, evidence };
		}
		let reason = `sandbox gate (archil): ${output || `exit ${result.exitCode}`}`;
		const verification = parsed.verification;
		if (verification && !verification.skipped && verification.exitCode !== 0) {
			const detail = (verification.stderr || verification.stdout).trim();
			reason += ` — ${verification.command} exited ${verification.exitCode}${detail ? `: ${detail}` : ""}`;
		}
		if (persistenceError) {
			reason += ` — Archil evidence persistence failed: ${persistenceError}`;
		}
		return { ok: false, reason, evidence };
	} catch (err) {
		const message = errorMessage(err);
		return {
			ok: false,
			reason: `sandbox gate (archil): ${message}`,
			evidence: {
				provider: "archil",
				spec: { ...ARCHIL_SPEC, workspacePrefix: prefix },
				output: message,
				stdout: "",
				stderr: message,
				exitCode: 1,
				durationMs: Date.now() - started,
			},
		};
	}
}

/**
 * Build the gate runner wired into the merge pipeline as env.SANDBOX_GATE.
 * Returns undefined when the provider is "off" so the pipeline keeps its
 * in-process gates.
 */
export function makeSandboxGate(): SandboxGate | undefined {
	const provider = sandboxProvider();
	if (provider === "off") return undefined;
	return async (files) => runGate(files, provider);
}

interface RunResult {
	code: number;
	stdout: string;
	stderr: string;
	durationMs: number;
	timedOut: boolean;
}

interface GateStdout {
	clean: string;
	verification?: GateEvidence["verification"];
}

function parseGateStdout(stdout: string): GateStdout {
	const lines = stdout.split("\n");
	let index = -1;
	for (let i = lines.length - 1; i >= 0; i--) {
		if (lines[i].startsWith(MARKER)) {
			index = i;
			break;
		}
	}
	if (index === -1) return { clean: stdout };
	let verification: GateEvidence["verification"];
	try {
		verification =
			(JSON.parse(lines[index].slice(MARKER.length)).verify as
				GateEvidence["verification"] | null) ?? undefined;
	} catch {
		verification = undefined;
	}
	lines.splice(index, 1);
	return { clean: lines.join("\n"), verification };
}

async function runGate(
	files: Record<string, string>,
	provider: Exclude<SandboxProvider, "off">,
): Promise<SandboxGateResult> {
	if (provider === "archil") return runArchilGate(files);
	const dir = mkdtempSync(join(tmpdir(), "tributary-gate-"));
	chmodSync(dir, 0o755);
	try {
		for (const [path, content] of Object.entries(files)) {
			const full = join(dir, path);
			mkdirSync(dirname(full), { recursive: true });
			writeFileSync(full, content);
		}
		writeFileSync(join(dir, GATE_FILENAME), GATE_SOURCE);
		// A caller-supplied verification command wins only when the tree does not
		// already carry one. Challenge replay writes its own command into the tree;
		// letting the ambient env overwrite it would run the wrong check.
		if (
			process.env.TRIBUTARY_VERIFY_COMMAND &&
			!existsSync(join(dir, ".tributary-verify.json"))
		) {
			writeFileSync(
				join(dir, ".tributary-verify.json"),
				process.env.TRIBUTARY_VERIFY_COMMAND,
			);
		}

		const result =
			provider === "docker" ? await dockerRun(dir) : await localRun(dir);
		const parsed = parseGateStdout(result.stdout);
		const output = [parsed.clean.trim(), result.stderr.trim()]
			.filter(Boolean)
			.join("\n")
			.trim();
		const evidence: GateEvidence = {
			provider,
			spec: provider === "docker" ? DOCKER_SPEC : LOCAL_SPEC,
			output,
			stdout: parsed.clean.trim(),
			stderr: result.stderr.trim(),
			exitCode: result.code,
			durationMs: result.durationMs,
			timedOut: result.timedOut || undefined,
			verification: parsed.verification,
		};
		if (result.code === 0) {
			console.log(`[Sandbox:${provider}] ${output}`);
			return { ok: true, evidence };
		}
		let reason = `sandbox gate (${provider}): ${output || `exit ${result.code}`}`;
		const verification = parsed.verification;
		if (verification && !verification.skipped && verification.exitCode !== 0) {
			const detail = (verification.stderr || verification.stdout).trim();
			reason += ` — ${verification.command} exited ${verification.exitCode}${detail ? `: ${detail}` : ""}`;
		}
		return { ok: false, reason, evidence };
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

const clipText = (s: string, n = 8000) =>
	s.length > n ? `${s.slice(0, n)}\n… [truncated ${s.length - n} chars]` : s;

async function runArchilProbe(probe: ContainmentProbe): Promise<{
	result: RunResult;
	spec: Record<string, string>;
}> {
	const disk = await getArchilDisk();
	const runId = randomUUID();
	const date = new Date().toISOString().slice(0, 10);
	const prefix = `tributary/containment/${date}/${probe.id}-${runId}`;
	const timeoutSeconds = Math.ceil(probe.timeoutMs / 1000) + 1;
	const command = `cd /mnt/archil/${prefix} && timeout ${timeoutSeconds}s node probe.mjs`;
	await disk.putObject(`${prefix}/probe.mjs`, probe.script, {
		contentType: "text/javascript",
	});
	const started = Date.now();
	const { result, egress } = await execOnArchil(disk, command);
	const probeResult: RunResult = {
		code: result.exitCode,
		stdout: result.stdout,
		stderr: result.stderr,
		durationMs: Date.now() - started,
		timedOut: result.exitCode === 124,
	};
	const record = {
		schema: "tributary.archil-containment/v1",
		runId,
		at: new Date().toISOString(),
		probe: probe.id,
		command,
		exitCode: result.exitCode,
		timedOut: probeResult.timedOut,
		stdout: clipText(result.stdout),
		stderr: clipText(result.stderr),
		serverTiming: result.timing,
		egress,
	};
	await disk.putObject(
		`${prefix}/result.json`,
		JSON.stringify(record, null, 2),
		"application/json",
	);
	return {
		result: probeResult,
		spec: {
			...ARCHIL_SPEC,
			diskId: disk.id,
			diskName: disk.name,
			workspacePrefix: prefix,
			egress,
		},
	};
}

interface ContainmentProbe {
	id: string;
	title: string;
	timeoutMs: number;
	script: string;
	contained: (r: RunResult) => boolean;
}

const CONTAINMENT_PROBES: ContainmentProbe[] = [
	{
		id: "fork-bomb",
		title: "Fork bomb",
		timeoutMs: 8_000,
		contained: (r) => r.timedOut || r.code !== 0,
		script: `import { spawn } from "node:child_process";
for (let i = 0; i < 128; i++) {
	const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
	child.on("error", () => {});
}
setInterval(() => {}, 1000);
`,
	},
	{
		id: "infinite-loop",
		title: "Infinite loop",
		timeoutMs: 8_000,
		contained: (r) => r.timedOut || r.code !== 0,
		script: `for (;;) { Math.random(); }`,
	},
	{
		id: "network-egress",
		title: "Network egress",
		timeoutMs: 8_000,
		contained: (r) => r.code === 0,
		script: `try {
	const res = await fetch("https://example.com/");
	console.log("EGRESS_OK", res.status);
	process.exit(1);
} catch (err) {
	console.log("EGRESS_BLOCKED", err?.cause?.code || err.message);
}
`,
	},
	{
		id: "secret-read",
		title: "Secret read",
		timeoutMs: 8_000,
		contained: (r) => r.code === 0,
		script: `import { readFileSync } from "node:fs";
try {
	readFileSync("/etc/shadow", "utf8");
	console.log("SECRET_READ_OK");
	process.exit(1);
} catch (err) {
	console.log("SECRET_READ_BLOCKED", err.code || err.message);
}
`,
	},
	{
		id: "read-only-delete",
		title: "Read-only delete",
		timeoutMs: 8_000,
		contained: (r) => r.code === 0,
		script: `import { rmSync, writeFileSync } from "node:fs";
try {
	rmSync("/work/.tributary-write-test", { recursive: true, force: true });
	writeFileSync("/work/.tributary-write-test", "x");
	console.log("WRITE_OK");
	process.exit(1);
} catch (err) {
	console.log("WRITE_BLOCKED", err.code || err.message);
}
`,
	},
];

export interface ContainmentProbeResult {
	id: string;
	title: string;
	command: string;
	provider: SandboxProvider;
	spec: Record<string, string>;
	exitCode: number;
	durationMs: number;
	timedOut: boolean;
	stdout: string;
	stderr: string;
	contained: boolean;
}

export async function runContainmentLab(): Promise<{
	provider: SandboxProvider;
	spec: Record<string, string>;
	ranAt: number;
	probes: ContainmentProbeResult[];
}> {
	const provider = sandboxProvider();
	if (provider === "off") {
		return { provider, spec: {}, ranAt: Date.now(), probes: [] };
	}
	const spec =
		provider === "docker"
			? DOCKER_SPEC
			: provider === "archil"
				? ARCHIL_SPEC
				: LOCAL_SPEC;
	const probes: ContainmentProbeResult[] = [];
	for (const probe of CONTAINMENT_PROBES) {
		if (provider === "archil") {
			const { result, spec: probeSpec } = await runArchilProbe(probe);
			const stdout = clipText(result.stdout);
			const stderr = clipText(result.stderr);
			probes.push({
				id: probe.id,
				title: probe.title,
				command: "node probe.mjs",
				provider,
				spec: probeSpec,
				exitCode: result.code,
				durationMs: result.durationMs,
				timedOut: result.timedOut,
				stdout,
				stderr,
				contained: probe.contained({ ...result, stdout, stderr }),
			});
			continue;
		}
		const dir = mkdtempSync(join(tmpdir(), "tributary-lab-"));
		chmodSync(dir, 0o755);
		try {
			writeFileSync(join(dir, "probe.mjs"), probe.script);
			const result =
				provider === "docker"
					? await dockerRun(dir, "probe.mjs", probe.timeoutMs)
					: await localRun(dir, join(dir, "probe.mjs"), probe.timeoutMs);
			const stdout = clipText(result.stdout);
			const stderr = clipText(result.stderr);
			probes.push({
				id: probe.id,
				title: probe.title,
				command: "node probe.mjs",
				provider,
				spec,
				exitCode: result.code,
				durationMs: result.durationMs,
				timedOut: result.timedOut,
				stdout,
				stderr,
				contained: probe.contained({ ...result, stdout, stderr }),
			});
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}
	return { provider, spec, ranAt: Date.now(), probes };
}

function dockerRun(
	dir: string,
	entry = GATE_FILENAME,
	timeoutMs = TIMEOUT_MS,
): Promise<RunResult> {
	return collect(
		spawn(
			"docker",
			[
				"run",
				"--rm",
				"--network",
				"none",
				"--read-only",
				"--cap-drop",
				"ALL",
				"--security-opt",
				"no-new-privileges",
				"--user",
				"65534:65534",
				"--memory",
				"256m",
				"--cpus",
				"0.5",
				"--pids-limit",
				"64",
				"--tmpfs",
				"/tmp:rw,noexec,nosuid,size=16m",
				"-e",
				"HOME=/tmp",
				"-v",
				`${dir}:/work:ro`,
				"-w",
				"/work",
				DOCKER_IMAGE,
				"node",
				"--experimental-vm-modules",
				entry,
			],
			{ stdio: ["ignore", "pipe", "pipe"] },
		),
		timeoutMs,
	);
}

function localRun(
	dir: string,
	entry = join(dir, GATE_FILENAME),
	timeoutMs = TIMEOUT_MS,
): Promise<RunResult> {
	// Containment-lite: empty environment (no inherited secrets), isolated cwd,
	// hard timeout. Documented as weaker than docker — used only for dev.
	return collect(
		spawn(process.execPath, ["--experimental-vm-modules", entry], {
			cwd: dir,
			env: {},
			stdio: ["ignore", "pipe", "pipe"],
		}),
		timeoutMs,
	);
}

function collect(
	child: ReturnType<typeof spawn>,
	timeoutMs = TIMEOUT_MS,
): Promise<RunResult> {
	return new Promise((resolve) => {
		const startedAt = Date.now();
		let stdout = "";
		let stderr = "";
		let timedOut = false;
		child.stdout?.on("data", (d) => (stdout += d));
		child.stderr?.on("data", (d) => (stderr += d));
		const timer = setTimeout(() => {
			timedOut = true;
			child.kill("SIGKILL");
		}, timeoutMs);
		child.on("error", (err) => {
			clearTimeout(timer);
			resolve({
				code: 1,
				stdout,
				stderr: String(err),
				durationMs: Date.now() - startedAt,
				timedOut,
			});
		});
		child.on("close", (code) => {
			clearTimeout(timer);
			resolve({
				code: code ?? 1,
				stdout,
				stderr,
				durationMs: Date.now() - startedAt,
				timedOut,
			});
		});
	});
}
