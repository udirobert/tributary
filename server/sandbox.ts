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
 * tree (syntax check), validates package.json, then runs verification and
 * returns stdout/stderr/exit code as evidence. The preferred command is
 * control-plane-owned — the operator's `TRIBUTARY_VERIFY_COMMAND` or a
 * challenge replay supplied out-of-band — with the repo's `verify.cjs` /
 * `verify.js` / `npm test` as the fallback. Candidate trees cannot supply
 * `.tributary-verify.json`; that reserved control-plane file is stripped and
 * the stripping is recorded in evidence. Verification scripts are CommonJS
 * because the in-process semantic gate is CJS-oriented; ESM `verify.mjs` is
 * a known follow-up.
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
import {
	connect,
	id,
	type BlockState,
	type Client as VirtaxClient,
	type Disk as VirtaxDisk,
	type DiskId,
	type OciMachine,
} from "virtax";
import type {
	GateEvidence,
	SandboxGate,
	SandboxGateOptions,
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
export const GATE_FILENAME = ".tributary-gate.mjs";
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
	// An explicit trusted verification command owns compile/test correctness;
	// Node strip-only TS parsing rejects valid TSX/enums/type exports.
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
if (customVerify && (typeof customVerify.command !== "string" || !customVerify.command.trim())) {
	console.error(".tributary-verify.json missing a non-empty command");
	bad++;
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

const VERIFY_CONFIG_PATH = ".tributary-verify.json";

type VerificationCommandSource = "challenge" | "operator" | "repository";

interface PreparedGateInput {
	files: Record<string, string>;
	verificationCommandSource: VerificationCommandSource;
	candidateVerificationConfig: "absent" | "stripped-untrusted";
}

/**
 * `.tributary-verify.json` is control-plane configuration, not repository
 * content. Candidate trees may contain a file with that name, but they must
 * never choose the command that judges them. Strip the untrusted file and
 * inject only a command supplied out-of-band by challenge replay or by the
 * operator environment.
 */
function prepareGateInput(
	files: Record<string, string>,
	options?: SandboxGateOptions,
): PreparedGateInput {
	const preparedFiles = { ...files };
	const candidateHadVerifyConfig = Object.prototype.hasOwnProperty.call(
		preparedFiles,
		VERIFY_CONFIG_PATH,
	);
	delete preparedFiles[VERIFY_CONFIG_PATH];

	let verificationCommandSource: VerificationCommandSource = "repository";
	let trustedVerification: string | undefined;
	if (options?.trustedVerification) {
		verificationCommandSource = "challenge";
		trustedVerification = JSON.stringify(options.trustedVerification);
	} else if (process.env.TRIBUTARY_VERIFY_COMMAND) {
		verificationCommandSource = "operator";
		trustedVerification = process.env.TRIBUTARY_VERIFY_COMMAND;
	}
	if (trustedVerification) {
		preparedFiles[VERIFY_CONFIG_PATH] = trustedVerification;
	}

	return {
		files: preparedFiles,
		verificationCommandSource,
		candidateVerificationConfig: candidateHadVerifyConfig
			? "stripped-untrusted"
			: "absent",
	};
}

function verificationIntegritySpec(prepared: PreparedGateInput) {
	return {
		verificationCommandSource: prepared.verificationCommandSource,
		candidateVerificationConfig: prepared.candidateVerificationConfig,
	};
}

let dockerAvailable: boolean | null = null;
function hasDocker(): boolean {
	if (dockerAvailable === null) {
		dockerAvailable =
			spawnSync("docker", ["version"], { stdio: "ignore" }).status === 0;
	}
	return dockerAvailable;
}

export type SandboxProvider = "docker" | "local" | "archil" | "virtax" | "off";

export function sandboxProvider(): SandboxProvider {
	const p = process.env.TRIBUTARY_SANDBOX;
	if (
		p === "docker" ||
		p === "local" ||
		p === "archil" ||
		p === "virtax" ||
		p === "off"
	) {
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

const VIRTAX_SPEC: Record<string, string> = {
	isolation: "kvm microvm",
	workspace: "copy-on-write boot disk",
	network: "none — no net device",
	lifecycle: "fresh machine per gate; stopped and removed after run",
	evidence:
		"input bundle hash, machine/disk ids, stdout/stderr/exit code through the control API",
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

function prepareArchilGateInput(
	files: Record<string, string>,
	options?: SandboxGateOptions,
): PreparedGateInput {
	const prepared = prepareGateInput(files, options);
	for (const path of Object.keys(prepared.files)) {
		assertArchilRelativePath(path);
	}
	return prepared;
}

function prepareArchilGateFiles(
	files: Record<string, string>,
	options?: SandboxGateOptions,
): Record<string, string> {
	return prepareArchilGateInput(files, options).files;
}

export function assertVirtaxRelativePath(path: string): void {
	const segments = path.split("/");
	if (
		!path ||
		path.startsWith("/") ||
		segments.some((s) => s === "" || s === "." || s === "..")
	) {
		throw new Error(`unsafe virtax workspace path: ${path}`);
	}
}

function prepareVirtaxGateInput(
	files: Record<string, string>,
	options?: SandboxGateOptions,
): PreparedGateInput {
	const prepared = prepareGateInput(files, options);
	for (const path of Object.keys(prepared.files)) {
		assertVirtaxRelativePath(path);
	}
	return prepared;
}

function prepareVirtaxGateFiles(
	files: Record<string, string>,
	options?: SandboxGateOptions,
): Record<string, string> {
	return prepareVirtaxGateInput(files, options).files;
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

export function buildArchilGateBundle(
	files: Record<string, string>,
	options?: SandboxGateOptions,
): Buffer {
	return gzipArchilGateFiles(prepareArchilGateFiles(files, options));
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
	options?: SandboxGateOptions,
): Promise<SandboxGateResult> {
	const started = Date.now();
	const runId = randomUUID();
	const prefix = archilPrefix(runId);
	const command = archilCommand(prefix);
	let integritySpec: Record<string, string> = {};
	try {
		const disk = await getArchilDisk();
		const prepared = prepareArchilGateInput(files, options);
		integritySpec = verificationIntegritySpec(prepared);
		const gatedFiles = prepared.files;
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
			...integritySpec,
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
				spec: { ...ARCHIL_SPEC, ...integritySpec, workspacePrefix: prefix },
				output: message,
				stdout: "",
				stderr: message,
				exitCode: 1,
				durationMs: Date.now() - started,
			},
		};
	}
}

function gzipVirtaxGateFiles(gatedFiles: Record<string, string>): Buffer {
	return gzipSync(
		JSON.stringify({
			schema: "tributary.virtax-gate-input/v1",
			files: gatedFiles,
			gate: GATE_SOURCE,
		}),
	);
}

export function buildVirtaxGateBundle(
	files: Record<string, string>,
	options?: SandboxGateOptions,
): Buffer {
	return gzipVirtaxGateFiles(prepareVirtaxGateFiles(files, options));
}

function virtaxGateImage(): string {
	return process.env.VIRTAX_GATE_IMAGE ?? "docker.io/library/node:22-alpine";
}

function virtaxGateMemory(): number {
	const mib = Number(process.env.VIRTAX_GATE_MEMORY_MIB ?? "1024");
	if (!Number.isFinite(mib) || mib < 128) {
		throw new Error("VIRTAX_GATE_MEMORY_MIB must be a number of at least 128");
	}
	return Math.floor(mib) * 1024 ** 2;
}

function virtaxGateCpus(): number {
	const cpus = Number(process.env.VIRTAX_GATE_CPUS ?? "1");
	if (!Number.isInteger(cpus) || cpus < 1) {
		throw new Error("VIRTAX_GATE_CPUS must be a positive integer");
	}
	return cpus;
}

let virtaxClientPromise: Promise<VirtaxClient> | undefined;
let virtaxBootDiskPromise: Promise<VirtaxDisk> | undefined;

function requireVirtaxClient(): Promise<VirtaxClient> {
	const endpoint = process.env.VIRTAX_API;
	const apiKey = process.env.VIRTAX_API_KEY;
	if (!endpoint || !apiKey) {
		throw new Error(
			"TRIBUTARY_SANDBOX=virtax requires VIRTAX_API and VIRTAX_API_KEY",
		);
	}
	virtaxClientPromise ??= connect({ endpoint, apiKey }).catch((err) => {
		virtaxClientPromise = undefined;
		throw err;
	});
	return virtaxClientPromise;
}

export async function resetVirtaxSandboxForTests(): Promise<void> {
	const clientPromise = virtaxClientPromise;
	virtaxClientPromise = undefined;
	virtaxBootDiskPromise = undefined;
	if (!clientPromise) return;
	const client = await clientPromise.catch(() => undefined);
	await client?.close();
}

export async function getVirtaxBootDisk(
	client: VirtaxClient,
): Promise<VirtaxDisk> {
	virtaxBootDiskPromise ??= (async () => {
		if (process.env.VIRTAX_BOOT_DISK_ID) {
			return client.disk.get(id.disk(process.env.VIRTAX_BOOT_DISK_ID));
		}
		const image = virtaxGateImage();
		const imageHash = createHash("sha256").update(image).digest("hex");
		const imageKey = imageHash.slice(0, 16);
		const name =
			process.env.VIRTAX_BOOT_DISK_NAME ?? `tributary-gate-${imageKey}`;
		const labels = {
			"tributary/role": "gate-image",
			"tributary/image-sha256": imageKey,
		};
		const existing = await client.disk.list({ name, labels });
		const disk = existing.find((d) => d.name === name) ?? existing[0];
		if (disk) {
			if (disk.ready) return disk;
			return client.waitForReady(disk, {
				signal: AbortSignal.timeout(120_000),
			});
		}
		return client.disk.fromImage(
			image,
			{
				name,
				labels,
			},
			{ wait: true },
		);
	})().catch((err) => {
		virtaxBootDiskPromise = undefined;
		throw err;
	});
	return virtaxBootDiskPromise;
}

/**
 * Create the per-gate machine — either resumed from the operator's runtime
 * point or built on a fresh copy-on-write boot disk — and validate the
 * readback before returning it. The observed machine/disk facts go into
 * `spec` so gate evidence reports what actually ran, not what was requested.
 * On any failure the run's own machine and boot disk are removed (never the
 * base image or point disks) and cleanup failures are folded into spec and
 * the thrown error.
 */
export async function createVirtaxGateMachine(
	client: VirtaxClient,
	runId: string,
	spec: Record<string, string>,
): Promise<OciMachine> {
	const labels = {
		"tributary/role": "verification-gate",
		"tributary/run": runId,
	};
	let machine: OciMachine | undefined;
	let ownedDisk: DiskId | undefined;
	try {
		const pointId = process.env.VIRTAX_GATE_POINT_ID;
		const point = pointId
			? await client.waitForReady(await client.point.get(id.point(pointId)), {
					signal: AbortSignal.timeout(30_000),
				})
			: undefined;
		if (
			point &&
			(point.kind !== "oci" ||
				!point.disks.boot ||
				point.doubtful ||
				point.failed)
		) {
			throw new Error("invalid virtax gate point");
		}
		if (point) {
			spec.pointId = point.id;
			spec.workspace = "copy-on-write boot disk resumed from captured point";
		}
		const base = point
			? point.disks.boot
			: (await getVirtaxBootDisk(client)).id;
		spec.baseDiskId = base;
		// Retain the allocated ID before waiting; a cancelled SDK wait does not
		// remove a copy. Both point and fresh-image gates write into this one
		// per-run copy-on-write disk.
		const boot = await client.disk.copy(base, {
			name: `tributary-gate-${runId}`,
			labels: {
				"tributary/role": "gate-boot-copy",
				"tributary/run": runId,
			},
		});
		if (!boot.id || boot.id === base) {
			throw new Error("invalid virtax boot disk copy");
		}
		ownedDisk = boot.id;
		spec.bootDiskId = ownedDisk;
		const ready = await client.waitForReady(boot, {
			signal: AbortSignal.timeout(30_000),
		});
		if (ready.id !== ownedDisk || ready.doubtful) {
			throw new Error("invalid virtax boot disk readback");
		}
		const common = { name: `tributary-gate-${runId}`, labels };
		if (point) {
			const resume = await client.image.point(point, {
				disk: ready,
				signal: AbortSignal.timeout(30_000),
			});
			machine = await client.machine.create({ ...common, from: resume });
		} else {
			const image = await client.image.oci(ready);
			machine = await client.machine.create({
				...common,
				from: image,
				command: ["node"],
				args: ["-e", "setInterval(() => {}, 1000)"],
				cpus: virtaxGateCpus(),
				memory: virtaxGateMemory(),
			});
		}
		spec.machineId = machine.id;
		const running = await client.machine.until(machine, "running", {
			signal: AbortSignal.timeout(15_000),
		});
		if (
			running.kind !== "oci" ||
			running.id !== machine.id ||
			running.phase !== "running" ||
			!running.on ||
			!Array.isArray(running.devices)
		) {
			throw new Error("incomplete virtax machine readback");
		}
		spec.worker = running.on;
		spec.cpus = String(running.cpus);
		spec.memoryMiB = String(Math.round(running.memory / 1024 ** 2));
		spec.networkDeviceCount = String(
			running.devices.filter((d) => d.kind === "net").length,
		);
		const boots = running.devices.filter(
			(d): d is BlockState => d.kind === "block" && d.boot,
		);
		if (
			running.devices.length !== 1 ||
			spec.networkDeviceCount !== "0" ||
			boots.length !== 1 ||
			boots[0].disk !== ownedDisk
		) {
			throw new Error("unexpected virtax gate devices");
		}
		spec.observedBootDiskId = boots[0].disk;
		return running;
	} catch (err) {
		// The readback was never validated, so the machine's device list cannot
		// be trusted: remove it without a disks option and delete only the disk
		// this run allocated — never the base or an unexpected disk.
		const cleanupErrors = machine
			? await removeVirtaxGateMachine(client, machine, false)
			: [];
		if (ownedDisk && ownedDisk !== spec.baseDiskId) {
			try {
				await client.disk.remove(ownedDisk);
			} catch (diskErr) {
				cleanupErrors.push(`disk: ${errorMessage(diskErr)}`);
			}
		}
		if (cleanupErrors.length > 0) {
			spec.cleanup = `failed: ${cleanupErrors.join("; ")}`;
			throw new Error(
				`${errorMessage(err)} — virtax cleanup failed: ${cleanupErrors.join("; ")}`,
				{ cause: err },
			);
		}
		throw err;
	}
}

async function removeVirtaxGateMachine(
	client: VirtaxClient,
	machine: OciMachine,
	removeBoot = true,
): Promise<string[]> {
	const errors: string[] = [];
	try {
		await client.machine.stop(machine, {
			force: true,
			grace: 1,
			wait: true,
			signal: AbortSignal.timeout(10_000),
		});
	} catch (err) {
		errors.push(`stop: ${errorMessage(err)}`);
	}
	try {
		if (removeBoot) {
			await client.machine.remove(machine, { disks: "boot" });
		} else {
			await client.machine.remove(machine);
		}
	} catch (err) {
		errors.push(`remove: ${errorMessage(err)}`);
	}
	return errors;
}

function decodeVirtaxOutput(bytes: Uint8Array): string {
	return new TextDecoder().decode(bytes);
}

async function runVirtaxGate(
	files: Record<string, string>,
	options?: SandboxGateOptions,
): Promise<SandboxGateResult> {
	const started = Date.now();
	const runId = randomUUID();
	const image = virtaxGateImage();
	const spec: Record<string, string> = {
		...VIRTAX_SPEC,
		image,
		cpus: String(virtaxGateCpus()),
		memoryMiB: String(virtaxGateMemory() / 1024 ** 2),
	};
	let client: VirtaxClient | undefined;
	let machine: OciMachine | undefined;
	let cleanupErrors: string[] = [];
	let cleanupStarted = false;
	const keepMachine = process.env.VIRTAX_KEEP_MACHINE === "1";
	const cleanup = async (): Promise<void> => {
		if (cleanupStarted) return;
		cleanupStarted = true;
		if (keepMachine) {
			spec.lifecycle = "retained for debugging because VIRTAX_KEEP_MACHINE=1";
			return;
		}
		if (client && machine) {
			cleanupErrors = await removeVirtaxGateMachine(client, machine);
			if (cleanupErrors.length > 0) {
				spec.cleanup = `failed: ${cleanupErrors.join("; ")}`;
			} else {
				spec.cleanup =
					"machine stopped and removed with its copy-on-write boot disk";
			}
		}
	};
	try {
		const prepared = prepareVirtaxGateInput(files, options);
		Object.assign(spec, verificationIntegritySpec(prepared));
		const gatedFiles = prepared.files;
		client = await requireVirtaxClient();
		machine = await createVirtaxGateMachine(client, runId, spec);
		const bundle = gzipVirtaxGateFiles(gatedFiles);
		const fileManifest = archilFileManifest(gatedFiles);
		const bundleSha256 = createHash("sha256").update(bundle).digest("hex");
		spec.bundleSha256 = bundleSha256;
		spec.bundleBytes = String(bundle.byteLength);
		spec.fileCount = String(fileManifest.length);
		await client.machine.fs.mkdir(machine, "/tributary", {
			mode: 0o755,
			user: "root",
		});
		await Promise.all([
			client.machine.fs.write(machine, "/tributary/bundle.json.gz", bundle, {
				mode: 0o600,
				user: "root",
			}),
			client.machine.fs.write(
				machine,
				"/tributary/extract.cjs",
				ARCHIL_EXTRACT_SOURCE,
				{ mode: 0o700, user: "root" },
			),
		]);
		const materialized = await client.machine.exec(
			machine,
			["node", "extract.cjs"],
			{ cwd: "/tributary", timeout: 20 },
		);
		if (materialized.code !== 0) {
			throw new Error(
				`virtax gate materialization exited ${materialized.code}: ${decodeVirtaxOutput(materialized.errors) || decodeVirtaxOutput(materialized.output)}`,
			);
		}
		const execStarted = Date.now();
		const gate = await client.machine.exec(
			machine,
			["node", "--experimental-vm-modules", GATE_FILENAME],
			{
				cwd: "/tributary/work",
				timeout: Math.ceil((TIMEOUT_MS + 5_000) / 1000),
			},
		);
		const execDurationMs = Date.now() - execStarted;
		const rawStdout = decodeVirtaxOutput(gate.output);
		const rawStderr = decodeVirtaxOutput(gate.errors);
		const parsed = parseGateStdout(rawStdout);
		const stdout = parsed.clean.trim();
		const stderr = rawStderr.trim();
		const output = [stdout, stderr].filter(Boolean).join("\n").trim();
		await cleanup();
		const timedOut =
			gate.code === 128 && execDurationMs >= TIMEOUT_MS ? true : undefined;
		const evidence: GateEvidence = {
			provider: "virtax",
			spec,
			output,
			stdout,
			stderr,
			exitCode: gate.code,
			durationMs: Date.now() - started,
			timedOut,
			verification: parsed.verification,
		};
		if (gate.code === 0 && cleanupErrors.length === 0) {
			console.log(`[Sandbox:virtax] ${output}`);
			return { ok: true, evidence };
		}
		let reason = `sandbox gate (virtax): ${output || `exit ${gate.code}`}`;
		const verification = parsed.verification;
		if (verification && !verification.skipped && verification.exitCode !== 0) {
			const detail = (verification.stderr || verification.stdout).trim();
			reason += ` — ${verification.command} exited ${verification.exitCode}${detail ? `: ${detail}` : ""}`;
		}
		if (cleanupErrors.length > 0) {
			reason += ` — virtax cleanup failed: ${cleanupErrors.join("; ")}`;
		}
		return { ok: false, reason, evidence };
	} catch (err) {
		await cleanup();
		let message = errorMessage(err);
		if (cleanupErrors.length > 0) {
			message += ` — virtax cleanup failed: ${cleanupErrors.join("; ")}`;
		}
		return {
			ok: false,
			reason: `sandbox gate (virtax): ${message}`,
			evidence: {
				provider: "virtax",
				spec,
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
	return async (files, options) => runGate(files, provider, options);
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

export function parseGateStdout(stdout: string): GateStdout {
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
	options?: SandboxGateOptions,
): Promise<SandboxGateResult> {
	if (provider === "archil") return runArchilGate(files, options);
	if (provider === "virtax") return runVirtaxGate(files, options);
	const prepared = prepareGateInput(files, options);
	const integritySpec = verificationIntegritySpec(prepared);
	const dir = mkdtempSync(join(tmpdir(), "tributary-gate-"));
	chmodSync(dir, 0o755);
	try {
		for (const [path, content] of Object.entries(prepared.files)) {
			const full = join(dir, path);
			mkdirSync(dirname(full), { recursive: true });
			writeFileSync(full, content);
		}
		writeFileSync(join(dir, GATE_FILENAME), GATE_SOURCE);

		const result =
			provider === "docker" ? await dockerRun(dir) : await localRun(dir);
		const parsed = parseGateStdout(result.stdout);
		const output = [parsed.clean.trim(), result.stderr.trim()]
			.filter(Boolean)
			.join("\n")
			.trim();
		const evidence: GateEvidence = {
			provider,
			spec: {
				...(provider === "docker" ? DOCKER_SPEC : LOCAL_SPEC),
				...integritySpec,
			},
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

async function runVirtaxProbe(probe: ContainmentProbe): Promise<{
	result: RunResult;
	spec: Record<string, string>;
}> {
	const started = Date.now();
	const runId = randomUUID();
	const spec: Record<string, string> = {
		...VIRTAX_SPEC,
		image: virtaxGateImage(),
		cpus: String(virtaxGateCpus()),
		memoryMiB: String(virtaxGateMemory() / 1024 ** 2),
		probe: probe.id,
	};
	let client: VirtaxClient | undefined;
	let machine: OciMachine | undefined;
	let cleanupErrors: string[] = [];
	let cleanupStarted = false;
	const cleanup = async (): Promise<void> => {
		if (cleanupStarted) return;
		cleanupStarted = true;
		if (client && machine) {
			cleanupErrors = await removeVirtaxGateMachine(client, machine);
		}
	};
	try {
		client = await requireVirtaxClient();
		machine = await createVirtaxGateMachine(client, runId, spec);
		await client.machine.fs.mkdir(machine, "/tributary", {
			mode: 0o755,
			user: "root",
		});
		await client.machine.fs.write(
			machine,
			"/tributary/probe.mjs",
			probe.script,
			{ mode: 0o700, user: "root" },
		);
		const execStarted = Date.now();
		const result = await client.machine.exec(machine, ["node", "probe.mjs"], {
			cwd: "/tributary",
			timeout: Math.ceil(probe.timeoutMs / 1000) + 1,
		});
		const durationMs = Date.now() - execStarted;
		await cleanup();
		return {
			result: {
				code: result.code,
				stdout: decodeVirtaxOutput(result.output),
				stderr: decodeVirtaxOutput(result.errors),
				durationMs: Date.now() - started,
				timedOut: result.code === 128 && durationMs >= probe.timeoutMs,
			},
			spec: {
				...spec,
				cleanup:
					cleanupErrors.length === 0
						? "machine stopped and removed with its copy-on-write boot disk"
						: `failed: ${cleanupErrors.join("; ")}`,
			},
		};
	} catch (err) {
		await cleanup();
		const message = errorMessage(err);
		return {
			result: {
				code: 1,
				stdout: "",
				stderr: message,
				durationMs: Date.now() - started,
				timedOut: false,
			},
			spec: { ...spec, error: message },
		};
	}
}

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
				: provider === "virtax"
					? VIRTAX_SPEC
					: LOCAL_SPEC;
	const probeSet =
		provider === "virtax"
			? CONTAINMENT_PROBES.filter((probe) =>
					["fork-bomb", "infinite-loop", "network-egress"].includes(probe.id),
				)
			: CONTAINMENT_PROBES;
	const probes: ContainmentProbeResult[] = [];
	for (const probe of probeSet) {
		if (provider === "virtax") {
			const { result, spec: probeSpec } = await runVirtaxProbe(probe);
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
