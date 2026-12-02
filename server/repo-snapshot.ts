/**
 * Reads a real repository into the local Artifacts seed format.
 *
 * This is intentionally a source snapshot, not a copy of `.git` or dependency
 * directories: the merged tree should be small enough for MemoryFS and the
 * sandbox, while still being the real repository's source at a real commit.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { execSync } from "node:child_process";

const TEXT_EXTENSIONS = new Set([
	".ts",
	".tsx",
	".js",
	".jsx",
	".mjs",
	".cjs",
	".json",
	".md",
	".txt",
	".yaml",
	".yml",
	".toml",
	".py",
	".css",
	".html",
	".sql",
]);
const SKIP_DIRS = new Set([
	".git",
	"node_modules",
	"dist",
	"build",
	"coverage",
	".next",
	".venv",
	"venv",
	"target",
	"__pycache__",
]);
const SKIP_FILES = new Set(["pnpm-lock.yaml", "package-lock.json", "uv.lock"]);
const MAX_FILE_BYTES = 256_000;
const MAX_TOTAL_BYTES = 24_000_000;

export interface RepoSnapshot {
	files: Record<string, string>;
	info: {
		path: string;
		commit?: string;
		sourceFiles: number;
		sourceLines: number;
		snapshottedFiles: number;
		snapshottedBytes: number;
	};
}

function extension(path: string): string {
	const base = path.split("/").pop() ?? path;
	const idx = base.lastIndexOf(".");
	return idx === -1 ? "" : base.slice(idx);
}

function looksText(path: string): boolean {
	if (TEXT_EXTENSIONS.has(extension(path))) return true;
	return ["Dockerfile", "Makefile", "LICENSE", "NOTICE"].includes(
		path.split("/").pop() ?? "",
	);
}

export function readRepoSnapshot(root: string): RepoSnapshot {
	if (!existsSync(root))
		throw new Error(`target repository does not exist: ${root}`);
	const files: Record<string, string> = {};
	let sourceFiles = 0;
	let sourceLines = 0;
	let bytes = 0;

	const walk = (dir: string) => {
		for (const name of readdirSync(dir).sort()) {
			const full = join(dir, name);
			const rel = relative(root, full).replaceAll("\\", "/");
			const stat = statSync(full);
			if (stat.isDirectory()) {
				if (!SKIP_DIRS.has(name)) walk(full);
				continue;
			}
			if (SKIP_FILES.has(name) || !looksText(rel)) continue;
			if (/\.(png|jpg|jpeg|gif|webp|ico|zip|gz|woff2?)$/i.test(name)) continue;
			if (stat.size > MAX_FILE_BYTES || bytes + stat.size > MAX_TOTAL_BYTES)
				continue;
			let content: string;
			try {
				content = readFileSync(full, "utf8");
			} catch {
				continue;
			}
			if (content.includes("\0")) continue;
			files[rel] = content;
			bytes += stat.size;
			if (/\.(ts|tsx|js|jsx|py|mjs|cjs)$/.test(rel)) {
				sourceFiles++;
				sourceLines += content.split("\n").length;
			}
		}
	};
	walk(root);

	let commit: string | undefined;
	try {
		commit = execSync("git rev-parse --short HEAD", {
			cwd: root,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
	} catch {
		commit = undefined;
	}

	return {
		files,
		info: {
			path: root,
			commit,
			sourceFiles,
			sourceLines,
			snapshottedFiles: Object.keys(files).length,
			snapshottedBytes: bytes,
		},
	};
}
