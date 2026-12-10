/**
 * Human-readable view of one recorded ContextMax repeat, for the demo and for
 * judges: verdict, cited evidence, and the challenge's two-side replay.
 *
 *   npx tsx scripts/contextmax-show.ts --file eval_results/contextmax/runs/<id>/<arm>/<case>/r1.json
 */
import { readFileSync } from "node:fs";

interface Citation {
	path: string;
	startLine: number;
	endLine: number;
	quote: string;
}

interface Finding {
	id: string;
	severity: string;
	title: string;
	detail: string;
	citations: Citation[];
}

interface Side {
	exitCode: number | null;
	durationMs: number;
	stdout: string;
	stderr: string;
}

interface Replay {
	status: string;
	command: string;
	trunk: Side;
	merged: Side;
}

interface Row {
	case: string;
	kind: string;
	repeat: number;
	outcome: string;
	verdict: string;
	effectiveVerdict: string;
	reproduced: boolean;
	usage?: {
		promptTokens?: number;
		completionTokens?: number;
		totalTokens?: number;
	};
	latencyMs?: number;
	treeFiles?: number;
	treeTokens?: number;
}

interface RepeatFile {
	row: Row;
	review?: {
		model?: string;
		review?: { verdict: string; summary: string; findings: Finding[] };
	};
	replays?: Replay[];
}

function arg(name: string): string | undefined {
	const index = process.argv.indexOf(name);
	return index === -1 ? undefined : process.argv[index + 1];
}

const file = arg("--file");
if (!file) throw new Error("usage: --file <repeat json>");
const doc = JSON.parse(readFileSync(file, "utf8")) as RepeatFile;
const { row } = doc;
const review = doc.review?.review;

const seconds = (ms: number | undefined) => ((ms ?? 0) / 1000).toFixed(1);
const wrapParagraphs = (text: string, width: number): string =>
	text
		.trim()
		.split("\n")
		.map((para) => {
			const words = para.trim().split(/\s+/);
			const lines: string[] = [];
			let line = "";
			for (const word of words) {
				if (line && line.length + 1 + word.length > width) {
					lines.push(line);
					line = word;
				} else {
					line = line ? `${line} ${word}` : word;
				}
			}
			if (line) lines.push(line);
			return lines.join("\n");
		})
		.join("\n");
const pad = (text: string, width = 4) =>
	text
		.trim()
		.split("\n")
		.map((line) => `${" ".repeat(width)}${line}`)
		.join("\n");

console.log(`ContextMax · ${row.case} · repeat ${row.repeat ?? "?"}`);
console.log(
	`model: ${doc.review?.model ?? "(unrecorded)"} · tree: ${row.treeFiles ?? "?"} files / ${
		row.treeTokens ?? "?"
	} tokens`,
);
console.log(
	`prompt: ${row.usage?.promptTokens ?? "?"} tokens · ${seconds(row.latencyMs)}s`,
);
console.log();
if (review) {
	console.log(
		`review verdict: ${review.verdict} (authority boundary: ${row.effectiveVerdict})`,
	);
	console.log(
		`summary: ${wrapParagraphs(review.summary, 71).replaceAll("\n", "\n         ")}`,
	);
	for (const finding of review.findings) {
		console.log();
		const titleLines = wrapParagraphs(finding.title, 64).split("\n");
		console.log(`finding [${finding.severity}] ${titleLines[0]}`);
		for (const line of titleLines.slice(1)) console.log(`        ${line}`);
		console.log(pad(wrapParagraphs(finding.detail, 72)));
		for (const citation of finding.citations) {
			console.log(
				`  cite ${citation.path}:${citation.startLine}-${citation.endLine}`,
			);
			console.log(pad(citation.quote));
		}
	}
} else {
	console.log(
		`review verdict: ${row.verdict} (authority boundary: ${row.effectiveVerdict})`,
	);
}
console.log();
for (const replay of doc.replays ?? []) {
	console.log(`challenge: ${replay.command} — ${replay.status}`);
	console.log(
		`  pre-merge trunk:     exit ${replay.trunk.exitCode} (${seconds(replay.trunk.durationMs)}s)`,
	);
	console.log(
		`  merged candidate:    exit ${replay.merged.exitCode} (${seconds(replay.merged.durationMs)}s)`,
	);
	const err = replay.merged.stderr.trim();
	if (err) console.log(pad(wrapParagraphs(err, 72)));
}
console.log();
console.log(
	row.outcome === "block"
		? "decision: trunk refuses — cited finding reproduced on the merged tree."
		: "decision: trunk lands — no reproduced block-eligible finding.",
);
