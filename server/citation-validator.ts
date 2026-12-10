/**
 * Citation validation for whole-repo reviews.
 *
 * A review finding is not evidence until its citation points at a real file
 * and a real line range in the exact tree the model saw. Validation is against
 * the serialized tree, not the working copy, so a redacted or normalized line
 * cannot be "confirmed" from the original by accident.
 */
import type { WholeRepoSnapshot } from "./whole-repo";

export interface ReviewCitation {
	path: string;
	startLine: number;
	endLine: number;
	quote: string;
}

export interface CitationCheck {
	citation: ReviewCitation;
	valid: boolean;
	reason?:
		| "missing-path"
		| "unknown-path"
		| "bad-range"
		| "line-out-of-range"
		| "quote-too-short"
		| "quote-not-in-range";
}

const MIN_QUOTE_CHARS = 12;

function normalizePath(path: string): string {
	return path.replaceAll("\\", "/").replace(/^\.\//, "").replace(/^\/+/, "");
}

/**
 * Whitespace-normalized substring check. Models routinely collapse indentation
 * or merge a wrapped expression; that should not defeat an otherwise exact
 * quote. The quote still has to be long enough to be specific.
 */
function normalizeWhitespace(value: string): string {
	return value.replace(/\s+/g, " ").trim();
}

function stripLinePrefixes(value: string): string {
	return value
		.split("\n")
		.map((line) => line.replace(/^\s*\d+\|\s?/, ""))
		.join("\n");
}

export function checkCitation(
	snapshot: WholeRepoSnapshot,
	citation: ReviewCitation,
): CitationCheck {
	const path = normalizePath(String(citation.path ?? ""));
	if (!path) return { citation, valid: false, reason: "missing-path" };
	const file = snapshot.files.find((candidate) => candidate.path === path);
	if (!file) return { citation, valid: false, reason: "unknown-path" };

	const startLine = Number(citation.startLine);
	const endLine = Number(citation.endLine);
	if (
		!Number.isInteger(startLine) ||
		!Number.isInteger(endLine) ||
		startLine < 1 ||
		endLine < startLine
	) {
		return { citation, valid: false, reason: "bad-range" };
	}
	if (endLine > file.lines) {
		return { citation, valid: false, reason: "line-out-of-range" };
	}

	const quote = String(citation.quote ?? "").trim();
	if (quote.length < MIN_QUOTE_CHARS) {
		return { citation, valid: false, reason: "quote-too-short" };
	}

	const sourceLines = file.content.replace(/\r\n?/g, "\n").split("\n");
	if (sourceLines.length > 1 && sourceLines[sourceLines.length - 1] === "") {
		sourceLines.pop();
	}
	const rangeText = sourceLines.slice(startLine - 1, endLine).join("\n");
	const normalizedQuote = normalizeWhitespace(stripLinePrefixes(quote));
	const normalizedRange = normalizeWhitespace(rangeText);
	if (!normalizedRange.includes(normalizedQuote)) {
		return { citation, valid: false, reason: "quote-not-in-range" };
	}

	return { citation, valid: true };
}

export function checkCitations(
	snapshot: WholeRepoSnapshot,
	citations: ReviewCitation[],
): CitationCheck[] {
	return citations.map((citation) => checkCitation(snapshot, citation));
}

export interface FindingLike {
	citations?: ReviewCitation[];
}

export interface FindingCitationReport {
	findings: number;
	citedFindings: number;
	validFindings: number;
	citations: number;
	validCitations: number;
	invalid: CitationCheck[];
}

/**
 * A finding counts as cited only when at least one of its citations is valid.
 * The aggregate metric is deliberately conservative: a finding with one real
 * citation and three invented ones is still a cited finding, but the invalid
 * list records the noise.
 */
export function reportFindingCitations(
	snapshot: WholeRepoSnapshot,
	findings: FindingLike[],
): FindingCitationReport {
	let citedFindings = 0;
	let validFindings = 0;
	let citations = 0;
	let validCitations = 0;
	const invalid: CitationCheck[] = [];

	for (const finding of findings) {
		const checks = checkCitations(snapshot, finding.citations ?? []);
		citations += checks.length;
		const valid = checks.filter((check) => check.valid).length;
		validCitations += valid;
		if (checks.length > 0) citedFindings++;
		if (valid > 0) validFindings++;
		for (const check of checks) {
			if (!check.valid) invalid.push(check);
		}
	}

	return {
		findings: findings.length,
		citedFindings,
		validFindings,
		citations,
		validCitations,
		invalid,
	};
}
