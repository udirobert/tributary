/**
 * Two-stage SIE context retrieval for large repositories.
 *
 * Dense embeddings produce recall over file chunks; a cross-encoder reranks the
 * shortlist against the engineering goal. The point is not a demo search box —
 * it is making the coding agent operate on a 50k+ line repository without
 * stuffing the whole tree into the planner prompt.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, posix } from "node:path";
import { SieClient, type SieCallMeta } from "../src/sie";

export interface ContextSelectionEvidence {
	strategy: "sie-two-stage" | "lexical-fallback";
	indexedFiles: number;
	candidateCount: number;
	cacheHit?: boolean;
	cachedFiles?: number;
	embeddingModel?: string;
	rerankModel?: string;
	selected: {
		path: string;
		denseScore?: number;
		rerankScore?: number;
		chars: number;
	}[];
	/** Deterministic local-import files added after SIE picks the seed files. */
	expanded?: {
		path: string;
		source: string;
		chars: number;
	}[];
	calls: SieCallMeta[];
	warning?: string;
}

export interface ContextSelection {
	files: Record<string, string>;
	evidence: ContextSelectionEvidence;
}

export interface ContextRetriever {
	select(goal: string, tree: Record<string, string>): Promise<ContextSelection>;
}

interface IndexedFile {
	path: string;
	text: string;
	chars: number;
	chunkHash: string;
	embedding?: number[];
}

const EMBED_MODEL =
	process.env.SIE_EMBEDDING_MODEL ?? "Qwen/Qwen3-Embedding-4B";
const RERANK_MODEL = process.env.SIE_RERANK_MODEL ?? "Qwen/Qwen3-Reranker-4B";
const MAX_INDEX_FILES = Number(process.env.TRIBUTARY_INDEX_FILES ?? 1000);
const INDEX_BATCH_FILES = Number(process.env.TRIBUTARY_INDEX_BATCH ?? 12);
const INDEX_CONCURRENCY = Math.max(
	1,
	Number(process.env.TRIBUTARY_INDEX_CONCURRENCY ?? 3),
);
const FILE_CHARS = Number(process.env.TRIBUTARY_INDEX_FILE_CHARS ?? 5_000);
const SELECT_FILES = Number(process.env.TRIBUTARY_CONTEXT_FILES ?? 7);
const PER_FILE_PROMPT_CHARS = Number(
	process.env.TRIBUTARY_CONTEXT_FILE_CHARS ?? 14_000,
);
const TOTAL_PROMPT_CHARS = Number(
	process.env.TRIBUTARY_CONTEXT_TOTAL_CHARS ?? 55_000,
);
const IMPORT_NEIGHBOR_FILES = Number(
	process.env.TRIBUTARY_CONTEXT_IMPORT_NEIGHBORS ?? 10,
);

function isIndexable(path: string, content: string): boolean {
	if (!/\.(ts|tsx|js|jsx|mjs|cjs|py|md|json|yaml|yml|toml)$/.test(path)) {
		return false;
	}
	if (/\.min\.(js|css)$/.test(path)) return false;
	if (/^(dist|build|coverage|node_modules)\//.test(path)) return false;
	return content.length > 0;
}

function chunkText(path: string, content: string): string {
	return `${path}\n${content.slice(0, FILE_CHARS)}`;
}

function cosine(a: number[], b: number[]): number {
	let dot = 0;
	let aa = 0;
	let bb = 0;
	for (let i = 0; i < Math.min(a.length, b.length); i++) {
		dot += a[i] * b[i];
		aa += a[i] * a[i];
		bb += b[i] * b[i];
	}
	return aa && bb ? dot / Math.sqrt(aa * bb) : 0;
}

function lexicalScore(goal: string, file: IndexedFile): number {
	const terms = new Set(
		goal
			.toLowerCase()
			.split(/[^a-z0-9_]+/)
			.filter((t) => t.length > 2),
	);
	if (terms.size === 0) return 0;
	const haystack = `${file.path}\n${file.text.slice(0, 3000)}`.toLowerCase();
	let score = 0;
	for (const term of terms) {
		if (file.path.toLowerCase().includes(term)) score += 3;
		if (haystack.includes(term)) score += 1;
	}
	return score / terms.size;
}

function treeHash(entries: IndexedFile[]): string {
	const hash = createHash("sha256");
	for (const file of entries) {
		hash.update(file.path);
		hash.update("\0");
		hash.update(file.chunkHash);
		hash.update("\0");
	}
	return hash.digest("hex");
}

interface CacheFile {
	key: string;
	embeddingModel: string;
	/** Legacy whole-tree embedding map, valid only when key matches exactly. */
	embeddings?: Record<string, number[]>;
	/** Content-addressed entries reusable across small trunk changes. */
	files?: Record<string, { hash: string; embedding: number[] }>;
}

function readCache(path: string): CacheFile | null {
	try {
		if (!existsSync(path)) return null;
		const parsed = JSON.parse(readFileSync(path, "utf8")) as CacheFile;
		return parsed.embeddingModel === EMBED_MODEL ? parsed : null;
	} catch {
		return null;
	}
}

type RankedFile = {
	file: IndexedFile;
	denseScore?: number;
	rerankScore?: number;
};

/** Extract relative import/export specifiers in first-use order. */
function relativeImports(source: string): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	const pattern =
		/(?:import|export)\s+(?:[^'";]*?\s+from\s+)?["'](\.{1,2}(?:\/[^"']*)?)["']|import\s*\(\s*["'](\.{1,2}(?:\/[^"']*)?)["']/g;
	for (const match of source.matchAll(pattern)) {
		const spec = match[1] ?? match[2];
		if (spec && !seen.has(spec)) {
			seen.add(spec);
			out.push(spec);
		}
	}
	return out;
}

/** Resolve a TypeScript/JavaScript relative import against the in-memory tree. */
function resolveRelativeImport(
	fromPath: string,
	specifier: string,
	tree: Record<string, string>,
): string | null {
	const base = posix.normalize(posix.join(posix.dirname(fromPath), specifier));
	if (base.startsWith("../") || base === "..") return null;
	const candidates = [base];
	if (/\.jsx?$/.test(base)) {
		candidates.push(
			base.replace(/\.jsx?$/, ".ts"),
			base.replace(/\.jsx?$/, ".tsx"),
		);
	}
	candidates.push(
		`${base}.ts`,
		`${base}.tsx`,
		`${base}.js`,
		`${base}.jsx`,
		`${base}.json`,
		posix.join(base, "index.ts"),
		posix.join(base, "index.tsx"),
		posix.join(base, "index.js"),
		posix.join(base, "index.jsx"),
	);
	for (const candidate of candidates) {
		if (tree[candidate] !== undefined) return candidate;
	}
	return null;
}

function indexedTreeFile(
	path: string,
	tree: Record<string, string>,
): IndexedFile {
	const text = tree[path] ?? "";
	return {
		path,
		text,
		chars: text.length,
		chunkHash: createHash("sha256").update(chunkText(path, text)).digest("hex"),
	};
}

/**
 * SIE chooses seed files semantically; the assembler then follows their local
 * imports so the planner sees implementation/test counterparts that a pure
 * vector ranking often splits apart. This deterministic expansion is recorded
 * separately instead of being credited to the embedding/reranker models.
 */
function expandImportNeighbors(
	ranked: RankedFile[],
	tree: Record<string, string>,
): {
	rows: RankedFile[];
	expanded: NonNullable<ContextSelectionEvidence["expanded"]>;
} {
	const seeds = ranked.slice(0, SELECT_FILES);
	const rows = [...seeds];
	const present = new Set(seeds.map((row) => row.file.path));
	const expanded: NonNullable<ContextSelectionEvidence["expanded"]> = [];
	for (const seed of seeds) {
		for (const specifier of relativeImports(tree[seed.file.path] ?? "")) {
			if (expanded.length >= IMPORT_NEIGHBOR_FILES) break;
			const resolved = resolveRelativeImport(seed.file.path, specifier, tree);
			if (!resolved || present.has(resolved)) continue;
			present.add(resolved);
			rows.push({ file: indexedTreeFile(resolved, tree) });
			expanded.push({
				path: resolved,
				source: seed.file.path,
				chars: tree[resolved]?.length ?? 0,
			});
		}
	}
	return { rows, expanded };
}

function clipFiles(
	ranked: RankedFile[],
	tree: Record<string, string>,
): ContextSelection["files"] {
	const out: Record<string, string> = {};
	let total = 0;
	for (const row of ranked.slice(0, SELECT_FILES + IMPORT_NEIGHBOR_FILES)) {
		const original = tree[row.file.path] ?? "";
		const remaining = TOTAL_PROMPT_CHARS - total;
		if (remaining <= 0) break;
		const clipped = original.slice(
			0,
			Math.min(PER_FILE_PROMPT_CHARS, remaining),
		);
		out[row.file.path] = clipped;
		total += clipped.length;
	}
	return out;
}

/** Build a retriever over the current trunk tree. */
export function makeContextRetriever(opts?: {
	sie?: SieClient;
	cachePath?: string;
}): ContextRetriever {
	const sie = opts?.sie ?? new SieClient();
	const cachePath = opts?.cachePath ?? ".tributary-context-cache.json";
	let indexed:
		| {
				key: string;
				files: IndexedFile[];
				cacheHit: boolean;
				cachedFiles: number;
				calls: SieCallMeta[];
		  }
		| undefined;

	async function indexTree(tree: Record<string, string>) {
		const candidates = Object.entries(tree)
			.filter(([path, content]) => isIndexable(path, content))
			.sort(([a], [b]) => a.localeCompare(b))
			.slice(0, MAX_INDEX_FILES)
			.map(([path, content]) => ({
				path,
				text: content,
				chars: content.length,
				chunkHash: createHash("sha256")
					.update(chunkText(path, content))
					.digest("hex"),
			}));
		const key = treeHash(candidates);
		if (indexed?.key === key) {
			indexed.cacheHit = indexed.files.some((file) => file.embedding?.length);
			indexed.cachedFiles = indexed.files.filter(
				(file) => file.embedding?.length,
			).length;
			return indexed;
		}

		const cached = readCache(cachePath);
		const calls: SieCallMeta[] = [];
		if (cached) {
			for (const file of candidates) {
				const entry = cached.files?.[file.path];
				if (entry?.hash === file.chunkHash) {
					file.embedding = entry.embedding;
				} else if (cached.key === key) {
					// Backward compatibility with the first whole-tree cache format.
					file.embedding = cached.embeddings?.[file.path];
				}
			}
		}
		const reusedFiles = candidates.filter(
			(file) => file.embedding?.length,
		).length;
		const cacheHit = reusedFiles > 0;
		const writePartialCache = () => {
			const files: Record<string, { hash: string; embedding: number[] }> = {};
			for (const file of candidates) {
				if (file.embedding) {
					files[file.path] = {
						hash: file.chunkHash,
						embedding: file.embedding,
					};
				}
			}
			mkdirSync(dirname(cachePath), { recursive: true });
			writeFileSync(
				cachePath,
				JSON.stringify({ key, embeddingModel: EMBED_MODEL, files }),
			);
		};
		if (cached?.embeddings && !cached.files && cached.key === key) {
			// Migrate a valid whole-tree cache without another embedding call so
			// later one-file trunk changes can reuse unchanged files.
			writePartialCache();
		}

		if (sie.enabled) {
			const missing = candidates.filter((file) => !file.embedding?.length);
			const batches: IndexedFile[][] = [];
			for (let i = 0; i < missing.length; i += INDEX_BATCH_FILES) {
				batches.push(missing.slice(i, i + INDEX_BATCH_FILES));
			}
			let nextBatch = 0;
			const workers = Array.from(
				{ length: Math.min(INDEX_CONCURRENCY, batches.length) },
				async () => {
					while (nextBatch < batches.length) {
						const batch = batches[nextBatch++];
						const result = await sie.encode(
							EMBED_MODEL,
							batch.map((file) => ({
								id: file.path,
								text: chunkText(file.path, file.text),
							})),
							"Represent this source file for retrieval by an engineering task:",
						);
						calls.push(result.meta);
						for (const [index, item] of result.items.entries()) {
							const file =
								batch.find(
									(row) =>
										row.path === item.id ||
										row.path === item.id?.replace(/^file:/, ""),
								) ?? batch[index];
							if (file && item.dense?.values)
								file.embedding = item.dense.values;
						}
						// Persist progress after every batch. A transport failure near the end
						// of a 400-file indexing run must not discard the embeddings already
						// successfully measured and paid for.
						writePartialCache();
					}
				},
			);
			await Promise.all(workers);
			if (missing.length > 0) writePartialCache();
		}

		indexed = {
			key,
			files: candidates,
			cacheHit,
			cachedFiles: reusedFiles,
			calls,
		};
		return indexed;
	}

	return {
		async select(goal, tree) {
			const index = await indexTree(tree);
			// Indexing call metadata belongs to the first task that pays for the
			// index. Later cache hits must not duplicate those credits in every
			// task audit; they only pay for their own query embedding and rerank.
			const calls = [...index.calls];
			index.calls = [];
			const useSie =
				sie.enabled && index.files.some((file) => file.embedding?.length);

			let denseRows: {
				file: IndexedFile;
				denseScore?: number;
			}[];
			if (useSie) {
				try {
					const embeddedQuery = await sie.encode(
						EMBED_MODEL,
						[{ id: "query", text: goal }],
						"Represent this engineering task for retrieving relevant source files:",
					);
					calls.push(embeddedQuery.meta);
					const queryVector = embeddedQuery.items[0]?.dense?.values;
					if (!queryVector) throw new Error("SIE returned no query embedding");
					denseRows = index.files
						.filter((file) => file.embedding?.length)
						.map((file) => ({
							file,
							denseScore: cosine(queryVector, file.embedding ?? []),
						}))
						.sort((a, b) => (b.denseScore ?? 0) - (a.denseScore ?? 0));
				} catch (err) {
					return fallback(goal, tree, index, calls, (err as Error).message);
				}
			} else {
				return fallback(
					goal,
					tree,
					index,
					calls,
					sie.enabled
						? "index has no embeddings"
						: "SIE_API_KEY is not configured",
				);
			}

			const candidates = denseRows.slice(0, 24);
			let ranked = candidates;
			try {
				const reranked = await sie.score(
					RERANK_MODEL,
					{ id: "goal", text: goal },
					candidates.map((row) => ({
						id: row.file.path,
						text: chunkText(row.file.path, row.file.text).slice(0, 3500),
					})),
					"Judge whether this file is needed to complete the engineering task.",
				);
				calls.push(reranked.meta);
				const byId = new Map(candidates.map((row) => [row.file.path, row]));
				ranked = reranked.scores
					.map((score) => {
						const row = byId.get(score.item_id ?? "");
						return row ? { ...row, rerankScore: score.score } : undefined;
					})
					.filter((row): row is NonNullable<typeof row> => Boolean(row));
				if (ranked.length === 0) ranked = candidates;
			} catch (err) {
				calls.push({
					model: RERANK_MODEL,
					durationMs: 0,
					usage: { warning: (err as Error).message },
				});
			}

			const expansion = expandImportNeighbors(ranked, tree);
			return {
				files: clipFiles(expansion.rows, tree),
				evidence: {
					strategy: "sie-two-stage",
					indexedFiles: index.files.length,
					candidateCount: candidates.length,
					cacheHit: index.cacheHit,
					cachedFiles: index.cachedFiles,
					embeddingModel: EMBED_MODEL,
					rerankModel: RERANK_MODEL,
					selected: ranked.slice(0, SELECT_FILES).map((row) => ({
						path: row.file.path,
						denseScore: row.denseScore,
						rerankScore: row.rerankScore,
						chars: row.file.chars,
					})),
					expanded: expansion.expanded,
					calls,
				},
			};
		},
	};

	function fallback(
		goal: string,
		tree: Record<string, string>,
		index: NonNullable<typeof indexed>,
		calls: SieCallMeta[],
		warning: string,
	): ContextSelection {
		const ranked = index.files
			.map((file) => ({ file, denseScore: lexicalScore(goal, file) }))
			.sort((a, b) => (b.denseScore ?? 0) - (a.denseScore ?? 0));
		const expansion = expandImportNeighbors(ranked, tree);
		return {
			files: clipFiles(expansion.rows, tree),
			evidence: {
				strategy: "lexical-fallback",
				indexedFiles: index.files.length,
				candidateCount: Math.min(24, ranked.length),
				cacheHit: index.cacheHit,
				cachedFiles: index.cachedFiles,
				selected: ranked.slice(0, SELECT_FILES).map((row) => ({
					path: row.file.path,
					denseScore: row.denseScore,
					chars: row.file.chars,
				})),
				expanded: expansion.expanded,
				calls,
				warning,
			},
		};
	}
}
