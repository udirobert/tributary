/**
 * Dependency-free module loader for challenges that must exercise real
 * TypeScript source inside the sandbox.
 *
 * The sandbox image has Node but no `node_modules`, so a challenge cannot
 * import a repo's TS modules with plain `import`. This loader strips types with
 * `node:module`'s `stripTypeScriptTypes` and evaluates each module with
 * `vm.SourceTextModule`, linking relative specifiers to real files. Node
 * built-ins and bare specifiers fall back to host dynamic import.
 *
 * Usage inside a challenge:
 *
 *   import { loadModule } from "./ts-loader.mjs";
 *   const { parse } = await loadModule("src/utils/url.ts");
 *
 * Paths are resolved from `process.cwd()` (the tree root in the sandbox).
 */
import vm from "node:vm";
import { stripTypeScriptTypes } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import { webcrypto } from "node:crypto";

const ROOT = process.cwd();
const EXTENSIONS = [
	".ts",
	".tsx",
	".mts",
	".cts",
	".js",
	".mjs",
	".cjs",
	".json",
];

const globals = {
	console,
	process,
	Buffer,
	crypto: webcrypto,
	CryptoKey,
	btoa,
	atob,
	TextEncoder,
	TextDecoder,
	URL,
	URLSearchParams,
	Request,
	Response,
	Headers,
	FormData,
	Blob,
	File: globalThis.File,
	DOMException,
	AbortController,
	AbortSignal,
	Event,
	EventTarget,
	ReadableStream,
	WritableStream,
	TransformStream,
	fetch,
	structuredClone,
	performance,
	setTimeout,
	clearTimeout,
	setInterval,
	clearInterval,
	setImmediate,
	clearImmediate,
	queueMicrotask,
};

const context = vm.createContext(globals);
const cache = new Map();
const bareCache = new Map();

/**
 * `stripTypeScriptTypes` is strip-only and rejects `enum`. Every enum in the
 * target repo is a flat map of literal members, so rewriting it to an object is
 * equivalent for value positions; type positions are stripped afterwards.
 */
function rewriteEnums(source) {
	return source.replace(
		/(^|\n)([ \t]*)(export\s+)?enum\s+(\w+)\s*\{([^}]*)\}/g,
		(_, lead, indent, exported = "", name, body) =>
			`${lead}${indent}${exported}const ${name} = {${body.replace(/(\w+)\s*=/g, "$1:")}}`,
	);
}

function resolveFile(from, spec) {
	const base = resolve(dirname(from), spec);
	const candidates = extname(base)
		? [base]
		: [
				...EXTENSIONS.map((ext) => base + ext),
				...EXTENSIONS.map((ext) => resolve(base, "index" + ext)),
			];
	for (const candidate of candidates) {
		if (existsSync(candidate)) return candidate;
	}
	throw new Error(`cannot resolve ${spec} from ${from}`);
}

function loadBare(spec) {
	if (!bareCache.has(spec)) {
		bareCache.set(
			spec,
			import(spec).then((namespace) => {
				const keys = Object.keys(namespace).filter((k) => k !== "default");
				return new vm.SyntheticModule(
					[...keys, "default"],
					function () {
						for (const key of keys) this.setExport(key, namespace[key]);
						this.setExport("default", namespace.default);
					},
					{ identifier: spec, context },
				);
			}),
		);
	}
	return bareCache.get(spec);
}

function loadFile(path) {
	if (cache.has(path)) return cache.get(path);
	const source = readFileSync(path, "utf8");
	let module;
	if (path.endsWith(".json")) {
		module = new vm.SyntheticModule(
			["default"],
			function () {
				this.setExport("default", JSON.parse(source));
			},
			{ identifier: path, context },
		);
	} else {
		const isTypeScript = /\.(ts|tsx|mts|cts)$/.test(path);
		const code = isTypeScript
			? stripTypeScriptTypes(rewriteEnums(source), { mode: "strip" })
			: source;
		module = new vm.SourceTextModule(code, {
			identifier: path,
			context,
			importModuleDynamically: async (spec) => resolveModule(path, spec),
		});
	}
	cache.set(path, module);
	return module;
}

function resolveModule(from, spec) {
	if (spec.startsWith(".") || spec.startsWith("/")) {
		return loadFile(spec.startsWith("/") ? spec : resolveFile(from, spec));
	}
	return loadBare(spec);
}

async function link(module) {
	if (module.status === "unlinked") {
		await module.link((spec, referencing) =>
			resolveModule(referencing.identifier, spec),
		);
	}
}

/**
 * Load a repo module by tree-relative path and return its namespace.
 * Every transitive relative import is linked and evaluated.
 */
export async function loadModule(spec) {
	const path = spec.startsWith("/") ? spec : resolve(ROOT, spec);
	const module = loadFile(path);
	await link(module);
	if (module.status === "linked") {
		await module.evaluate();
	}
	return module.namespace;
}

/** Tree-relative path helper for challenges that only need the resolved file. */
export function treePath(spec) {
	return spec.startsWith("/") ? spec : resolve(ROOT, spec);
}

/**
 * Pin the clock inside the module realm. Loaded modules run in their own vm
 * context, so patching the host `Date` has no effect on them.
 */
export function freezeTime(ms) {
	const date = vm.runInContext("Date", context);
	const originalNow = date.now;
	date.now = () => ms;
	return () => {
		date.now = originalNow;
	};
}
