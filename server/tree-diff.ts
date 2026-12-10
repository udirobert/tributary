/**
 * Unified diff between two in-memory trees, for the whole-repo review.
 *
 * The review needs an honest description of what the tributary changed. A
 * placeholder hunk (or a diff that says "line 1 changed to line 1") misleads
 * the model more than no diff at all, so this computes a real line diff:
 * plain LCS, hunks with three lines of context. Files too large to diff
 * exactly fall back to whole-file replacement so the change is still visible.
 */

const CONTEXT_LINES = 3;
const MAX_LCS_LINES = 1_200;
const MAX_DIFF_CHARS = 400_000;

export interface TreeDiff {
	diff: string;
	changedFiles: string[];
	truncated: boolean;
}

type Op = { kind: " " | "-" | "+"; text: string };

function splitLines(content: string): string[] {
	if (content === "") return [];
	const lines = content.replace(/\r\n?/g, "\n").split("\n");
	if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
	return lines;
}

/** LCS edit script. Returns undefined when the inputs are too large. */
function lineOps(before: string[], after: string[]): Op[] | undefined {
	const n = before.length;
	const m = after.length;
	if (n > MAX_LCS_LINES || m > MAX_LCS_LINES) return undefined;
	const width = m + 1;
	const table = new Int32Array((n + 1) * width);
	for (let i = n - 1; i >= 0; i--) {
		for (let j = m - 1; j >= 0; j--) {
			table[i * width + j] =
				before[i] === after[j]
					? table[(i + 1) * width + j + 1] + 1
					: Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
		}
	}
	const ops: Op[] = [];
	let i = 0;
	let j = 0;
	while (i < n && j < m) {
		if (before[i] === after[j]) {
			ops.push({ kind: " ", text: before[i] });
			i++;
			j++;
		} else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
			ops.push({ kind: "-", text: before[i] });
			i++;
		} else {
			ops.push({ kind: "+", text: after[j] });
			j++;
		}
	}
	while (i < n) ops.push({ kind: "-", text: before[i++] });
	while (j < m) ops.push({ kind: "+", text: after[j++] });
	return ops;
}

function wholeFileOp(before: string, after: string): Op[] {
	const ops: Op[] = [];
	for (const text of splitLines(before)) ops.push({ kind: "-", text });
	for (const text of splitLines(after)) ops.push({ kind: "+", text });
	return ops;
}

/** Collapse adjacent changes, add context, and emit unified hunks. */
function renderHunks(ops: Op[], beforePath: string, afterPath: string): string {
	const changed = ops.map((op) => op.kind !== " ");
	const out: string[] = [`--- a/${beforePath}`, `+++ b/${afterPath}`];
	let index = 0;
	while (index < ops.length) {
		if (!changed[index]) {
			index++;
			continue;
		}
		// [start, end) covers context + consecutive changes until two distant
		// change groups stop looking like one hunk.
		const start = Math.max(0, index - CONTEXT_LINES);
		let end = index;
		while (end < ops.length) {
			if (changed[end]) {
				end++;
				continue;
			}
			let gap = end;
			while (gap < ops.length && !changed[gap]) gap++;
			if (gap < ops.length && gap - end <= CONTEXT_LINES * 2) {
				end = gap;
				continue;
			}
			break;
		}
		const hunksEnd = Math.min(ops.length, end + CONTEXT_LINES);
		let oldLine = 0;
		let newLine = 0;
		for (let k = 0; k < start; k++) {
			if (ops[k].kind !== "+") oldLine++;
			if (ops[k].kind !== "-") newLine++;
		}
		const aStart = oldLine + 1;
		const bStart = newLine + 1;
		let aCount = 0;
		let bCount = 0;
		for (let k = start; k < hunksEnd; k++) {
			if (ops[k].kind !== "+") aCount++;
			if (ops[k].kind !== "-") bCount++;
		}
		out.push(`@@ -${aStart},${aCount} +${bStart},${bCount} @@`);
		for (let k = start; k < hunksEnd; k++) {
			out.push(`${ops[k].kind}${ops[k].text}`);
		}
		index = hunksEnd;
	}
	return out.join("\n");
}

export function diffTrees(
	trunk: Record<string, string>,
	merged: Record<string, string>,
	options: { maxChars?: number } = {},
): TreeDiff {
	const maxChars = options.maxChars ?? MAX_DIFF_CHARS;
	const changedFiles = [
		...new Set([
			...Object.keys(trunk).filter((path) => trunk[path] !== merged[path]),
			...Object.keys(merged).filter((path) => !(path in trunk)),
		]),
	].sort();

	const parts: string[] = [];
	let truncated = false;
	let size = 0;
	for (const path of changedFiles) {
		const before = trunk[path] ?? "";
		const after = merged[path] ?? "";
		let part: string;
		if (before === "") {
			part = renderHunks(wholeFileOp("", after), path, path);
		} else if (after === "") {
			part = renderHunks(wholeFileOp(before, ""), path, path);
		} else {
			const ops =
				lineOps(splitLines(before), splitLines(after)) ??
				wholeFileOp(before, after);
			part = renderHunks(ops, path, path);
		}
		if (size + part.length > maxChars) {
			truncated = true;
			parts.push(
				`# diff truncated at ${path}: ${changedFiles.length} files changed`,
			);
			break;
		}
		parts.push(part);
		size += part.length + 2;
	}

	return { diff: parts.join("\n\n"), changedFiles, truncated };
}
