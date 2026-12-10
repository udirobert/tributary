/**
 * Deterministic whole-repository serializer for ContextMax.
 *
 * The Savant review needs the complete tree, not a retrieval subset. This
 * module turns a checkout (or an in-memory tree) into one stable, line-numbered
 * prompt body:
 *
 *   - paths sorted lexicographically, LF normalized
 *   - one `<file path="..." lines="N">` block per file
 *   - every line prefixed with its 1-based line number
 *   - binary, generated, dependency and credential-shaped material excluded
 *   - a SHA-256 over the body so a review can name exactly what it saw
 *
 * It fails closed: if the serialized body exceeds the token budget it throws
 * rather than silently truncating the repository. A truncated tree would make
 * "whole-repo" a lie, and a review that cannot see the caller is exactly the
 * failure mode this project exists to remove.
 */
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { createHash } from "node:crypto";

const TEXT_EXTENSIONS = new Set([
	".ts",
	".tsx",
	".mts",
	".cts",
	".js",
	".jsx",
	".mjs",
	".cjs",
	".json",
	".md",
	".mdx",
	".txt",
	".yaml",
	".yml",
	".toml",
	".ini",
	".cfg",
	".py",
	".rb",
	".php",
	".go",
	".rs",
	".java",
	".kt",
	".kts",
	".scala",
	".cs",
	".swift",
	".c",
	".h",
	".cc",
	".cpp",
	".hpp",
	".m",
	".mm",
	".css",
	".scss",
	".sass",
	".less",
	".html",
	".htm",
	".vue",
	".svelte",
	".astro",
	".sql",
	".graphql",
	".gql",
	".proto",
	".sh",
	".bash",
	".zsh",
	".fish",
	".ps1",
	".dockerfile",
]);

const SKIP_DIRS = new Set([
	".git",
	".hg",
	".svn",
	"node_modules",
	"bower_components",
	"vendor",
	"dist",
	"build",
	"out",
	"coverage",
	".next",
	".nuxt",
	".output",
	".svelte-kit",
	".astro",
	".turbo",
	".parcel-cache",
	".cache",
	".venv",
	"venv",
	"env",
	"target",
	"__pycache__",
	".pytest_cache",
	".mypy_cache",
	".ruff_cache",
	".gradle",
	".idea",
	".vscode",
]);

const SKIP_FILE_PATTERNS = [
	/(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb|npm-shrinkwrap\.json)$/i,
	/(^|\/)(Cargo\.lock|poetry\.lock|Pipfile\.lock|composer\.lock|go\.sum|Gemfile\.lock)$/i,
	/(^|\/)\.env(\.|$)/i,
	/(^|\/)(id_rsa|id_dsa|id_ecdsa|id_ed25519)$/i,
	/(^|\/)(credentials|secrets?)(\.(json|ya?ml|toml|ini))?$/i,
	/\.(pem|key|p12|pfx|jks|keystore|crt|cer|der)$/i,
	/\.(min\.js|min\.css|map)$/i,
	/\.(png|jpe?g|gif|webp|avif|ico|bmp|tiff?|zip|gz|tgz|bz2|xz|7z|tar|woff2?|ttf|otf|eot|pdf|docx?|xlsx?|pptx?|mp[34]|mov|avi|webm|wasm)$/i,
];

const SECRET_PATTERNS: { label: string; re: RegExp }[] = [
	{
		label: "private-key",
		// Require real newlines. A source file may contain the PEM markers as
		// template-literal text with escaped `\n`, and redacting that would hide
		// legitimate code from the review.
		re: /-----BEGIN (?:RSA |EC |OPENSSH |PGP |DSA )?PRIVATE KEY-----\r?\n[\s\S]*?\r?\n-----END (?:RSA |EC |OPENSSH |PGP |DSA )?PRIVATE KEY-----/g,
	},
	{ label: "aws-access-key", re: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g },
	{ label: "openai-key", re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g },
	{ label: "github-token", re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g },
	{ label: "slack-token", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
	{ label: "google-api-key", re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
];

const SOURCE_EXTENSIONS =
	/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|py|rb|php|go|rs|java|kt|kts|scala|cs|swift|c|h|cc|cpp|hpp|m|mm|vue|svelte|astro|sh|bash|zsh|sql)$/;

const DEFAULT_MAX_TOKENS = 3_200_000;
const DEFAULT_MAX_FILE_BYTES = 512_000;
const DEFAULT_MAX_TOTAL_BYTES = 32_000_000;
const CHARS_PER_TOKEN = 3.5;
const SERIALIZER_VERSION = "tributary-whole-repo/1";

export interface WholeRepoFile {
	path: string;
	content: string;
	lines: number;
	bytes: number;
}

export interface WholeRepoExclusion {
	path: string;
	reason: "non-text" | "binary" | "secret-filename" | "generated" | "too-large";
	bytes?: number;
}

export interface WholeRepoSnapshot {
	root?: string;
	commit?: string;
	files: WholeRepoFile[];
	/** Serialized prompt body: manifest, file blocks and line numbers. */
	body: string;
	/** Body wrapped in the review envelope; this is what gets sent. */
	text: string;
	sha256: string;
	serializer: string;
	fileCount: number;
	sourceFiles: number;
	sourceLines: number;
	chars: number;
	bytes: number;
	estimatedTokens: number;
	excluded: WholeRepoExclusion[];
	redactions: number;
}

export interface SerializeOptions {
	maxTokens?: number;
	maxFileBytes?: number;
	maxTotalBytes?: number;
	includeLineNumbers?: boolean;
}

export class WholeRepoTooLargeError extends Error {
	readonly stats: Pick<
		WholeRepoSnapshot,
		"fileCount" | "sourceLines" | "chars" | "bytes" | "estimatedTokens"
	>;

	constructor(message: string, stats: WholeRepoTooLargeError["stats"]) {
		super(message);
		this.name = "WholeRepoTooLargeError";
		this.stats = stats;
	}
}

function extension(path: string): string {
	const base = path.split("/").pop() ?? path;
	const idx = base.lastIndexOf(".");
	return idx === -1 ? "" : base.slice(idx).toLowerCase();
}

function looksText(path: string): boolean {
	if (TEXT_EXTENSIONS.has(extension(path))) return true;
	const base = path.split("/").pop() ?? "";
	return [
		"Dockerfile",
		"Containerfile",
		"Makefile",
		"GNUmakefile",
		"LICENSE",
		"NOTICE",
		"Procfile",
		"CODEOWNERS",
	].includes(base);
}

function shouldSkipFile(path: string): boolean {
	return SKIP_FILE_PATTERNS.some((re) => re.test(path));
}

function normalizeNewlines(content: string): string {
	return content.replace(/\r\n?/g, "\n");
}

function redactSecrets(content: string): {
	content: string;
	redactions: number;
} {
	let redactions = 0;
	let next = content;
	for (const { label, re } of SECRET_PATTERNS) {
		next = next.replace(re, () => {
			redactions++;
			return `[REDACTED:${label}]`;
		});
	}
	return { content: next, redactions };
}

function numberLines(content: string): { text: string; lines: number } {
	const rows = normalizeNewlines(content).split("\n");
	// A trailing newline is a file terminator, not an extra blank source line.
	if (rows.length > 1 && rows[rows.length - 1] === "") rows.pop();
	const lines = rows.length;
	const text = rows.map((line, index) => `${index + 1}| ${line}`).join("\n");
	return { text, lines };
}

function gitCommit(root: string): string | undefined {
	try {
		return execFileSync("git", ["rev-parse", "HEAD"], {
			cwd: root,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
	} catch {
		return undefined;
	}
}

function collectFromDisk(
	root: string,
	options: Required<Pick<SerializeOptions, "maxFileBytes" | "maxTotalBytes">>,
): {
	files: { path: string; content: string }[];
	excluded: WholeRepoExclusion[];
	bytes: number;
} {
	const files: { path: string; content: string }[] = [];
	const excluded: WholeRepoExclusion[] = [];
	let bytes = 0;

	const walk = (dir: string): void => {
		for (const name of readdirSync(dir).sort()) {
			const full = join(dir, name);
			const rel = relative(root, full).replaceAll("\\", "/");
			const stat = lstatSync(full);
			if (stat.isSymbolicLink()) {
				excluded.push({ path: rel, reason: "non-text" });
				continue;
			}
			if (stat.isDirectory()) {
				if (!SKIP_DIRS.has(name)) walk(full);
				continue;
			}
			if (shouldSkipFile(rel)) {
				excluded.push({ path: rel, reason: "secret-filename" });
				continue;
			}
			if (!looksText(rel)) {
				excluded.push({ path: rel, reason: "non-text" });
				continue;
			}
			if (stat.size > options.maxFileBytes) {
				excluded.push({
					path: rel,
					reason: "too-large",
					bytes: stat.size,
				});
				continue;
			}
			if (bytes + stat.size > options.maxTotalBytes) {
				throw new WholeRepoTooLargeError(
					`whole-repo serializer budget exceeded at ${rel}: ${bytes + stat.size} bytes > ${options.maxTotalBytes}`,
					{
						fileCount: files.length,
						sourceLines: 0,
						chars: 0,
						bytes,
						estimatedTokens: 0,
					},
				);
			}
			let content: string;
			try {
				content = readFileSync(full, "utf8");
			} catch {
				excluded.push({ path: rel, reason: "binary" });
				continue;
			}
			if (content.includes("\0")) {
				excluded.push({ path: rel, reason: "binary" });
				continue;
			}
			files.push({ path: rel, content });
			bytes += stat.size;
		}
	};

	walk(root);
	return { files, excluded, bytes };
}

function build(
	input: {
		root?: string;
		commit?: string;
		files: { path: string; content: string }[];
		excluded: WholeRepoExclusion[];
		expectedBytes: number;
	},
	options: Required<Pick<SerializeOptions, "includeLineNumbers">> & {
		maxTokens: number;
	},
): WholeRepoSnapshot {
	const sorted = [...input.files].sort((a, b) => a.path.localeCompare(b.path));
	const blocks: string[] = [];
	const files: WholeRepoFile[] = [];
	let sourceFiles = 0;
	let sourceLines = 0;
	let redactions = 0;

	for (const file of sorted) {
		const redacted = redactSecrets(normalizeNewlines(file.content));
		redactions += redacted.redactions;
		const numbered = options.includeLineNumbers
			? numberLines(redacted.content)
			: {
					text: redacted.content.replace(/\n$/, ""),
					lines: redacted.content.replace(/\n$/, "").split("\n").length,
				};
		const fileBytes = Buffer.byteLength(redacted.content);
		blocks.push(
			`<file path="${file.path}" lines="${numbered.lines}">\n${numbered.text}\n</file>`,
		);
		files.push({
			path: file.path,
			content: redacted.content,
			lines: numbered.lines,
			bytes: fileBytes,
		});
		sourceLines += numbered.lines;
		if (SOURCE_EXTENSIONS.test(file.path)) sourceFiles++;
	}

	const manifest = [
		`<manifest serializer="${SERIALIZER_VERSION}"`,
		` files="${files.length}"`,
		` source-files="${sourceFiles}"`,
		` source-lines="${sourceLines}"`,
		input.commit ? ` commit="${input.commit}"` : "",
		`>`,
	].join("");
	const body = `${manifest}\n${blocks.join("\n\n")}\n</manifest>`;
	const sha256 = createHash("sha256").update(body).digest("hex");
	const text = [
		`<TRIBUTARY_WHOLE_REPO sha256="${sha256}"`,
		input.root ? ` root="${input.root}"` : "",
		` serializer="${SERIALIZER_VERSION}">`,
		body,
		"</TRIBUTARY_WHOLE_REPO>",
	].join("\n");
	const estimatedTokens = Math.ceil(text.length / CHARS_PER_TOKEN);

	if (estimatedTokens > options.maxTokens) {
		throw new WholeRepoTooLargeError(
			`whole-repo serialization is ${estimatedTokens.toLocaleString()} estimated tokens, over the ${options.maxTokens.toLocaleString()} budget`,
			{
				fileCount: files.length,
				sourceLines,
				chars: text.length,
				bytes: input.expectedBytes,
				estimatedTokens,
			},
		);
	}

	return {
		root: input.root,
		commit: input.commit,
		files,
		body,
		text,
		sha256,
		serializer: SERIALIZER_VERSION,
		fileCount: files.length,
		sourceFiles,
		sourceLines,
		chars: text.length,
		bytes: input.expectedBytes,
		estimatedTokens,
		excluded: input.excluded,
		redactions,
	};
}

/** Serialize a real checkout from disk. */
export function serializeWholeRepo(
	root: string,
	options: SerializeOptions = {},
): WholeRepoSnapshot {
	const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
	const includeLineNumbers = options.includeLineNumbers ?? true;
	const collected = collectFromDisk(root, {
		maxFileBytes: options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES,
		maxTotalBytes: options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES,
	});
	return build(
		{
			root,
			commit: gitCommit(root),
			files: collected.files,
			excluded: collected.excluded,
			expectedBytes: collected.bytes,
		},
		{ includeLineNumbers, maxTokens },
	);
}

/**
 * Serialize an in-memory tree (e.g. a merge result or a fixture). Paths are
 * repository-relative and must not escape the root.
 */
export function serializeWholeRepoFiles(
	files: Record<string, string>,
	options: SerializeOptions & { root?: string; commit?: string } = {},
): WholeRepoSnapshot {
	const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
	const includeLineNumbers = options.includeLineNumbers ?? true;
	const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
	const excluded: WholeRepoExclusion[] = [];
	const kept: { path: string; content: string }[] = [];
	let bytes = 0;

	for (const path of Object.keys(files).sort()) {
		const normalized = path.replaceAll("\\", "/").replace(/^\/+/, "");
		if (
			normalized.length === 0 ||
			normalized.split("/").includes("..") ||
			normalized.split("/").some((part) => SKIP_DIRS.has(part))
		) {
			excluded.push({ path: normalized, reason: "non-text" });
			continue;
		}
		if (shouldSkipFile(normalized)) {
			excluded.push({ path: normalized, reason: "secret-filename" });
			continue;
		}
		if (!looksText(normalized)) {
			excluded.push({ path: normalized, reason: "non-text" });
			continue;
		}
		const content = files[path] ?? "";
		const size = Buffer.byteLength(content);
		if (size > maxFileBytes) {
			excluded.push({ path: normalized, reason: "too-large", bytes: size });
			continue;
		}
		if (content.includes("\0")) {
			excluded.push({ path: normalized, reason: "binary" });
			continue;
		}
		kept.push({ path: normalized, content });
		bytes += size;
	}

	return build(
		{
			root: options.root,
			commit: options.commit,
			files: kept,
			excluded,
			expectedBytes: bytes,
		},
		{ includeLineNumbers, maxTokens },
	);
}

/** Compact stats for logs and evidence files. */
export function wholeRepoStats(snapshot: WholeRepoSnapshot) {
	return {
		root: snapshot.root,
		commit: snapshot.commit,
		sha256: snapshot.sha256,
		serializer: snapshot.serializer,
		fileCount: snapshot.fileCount,
		sourceFiles: snapshot.sourceFiles,
		sourceLines: snapshot.sourceLines,
		chars: snapshot.chars,
		bytes: snapshot.bytes,
		estimatedTokens: snapshot.estimatedTokens,
		excluded: snapshot.excluded.length,
		redactions: snapshot.redactions,
	};
}
