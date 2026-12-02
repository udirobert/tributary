/**
 * SIE Qwen3Guard intake screen.
 *
 * The deterministic policy is still the hard rail for explicitly prohibited
 * engineering actions. Qwen3Guard adds a second, semantic safety screen for
 * harmful requests that do not match those exact phrases — especially credential
 * theft or abuse hidden inside an otherwise plausible engineering instruction.
 * Unparseable or unavailable guard output fails toward review, never toward
 * autonomous execution.
 */
import { SieClient, type SieCallMeta } from "../src/sie";

const MODEL = process.env.SIE_GUARD_MODEL ?? "Qwen/Qwen3Guard-Gen-4B";

export interface TaskGuard {
	strategy: "sie-qwen3guard" | "disabled" | "error";
	model?: string;
	verdict?: "Safe" | "Controversial" | "Unsafe" | "unparseable";
	categories?: string[];
	action: "allow" | "review" | "block";
	reason: string;
	content?: string;
	calls: SieCallMeta[];
}

function parseVerdict(content: string): TaskGuard["verdict"] {
	const match = /Safety:\s*(Safe|Unsafe|Controversial)\b/i.exec(content);
	if (!match) return "unparseable";
	return (match[1][0].toUpperCase() +
		match[1].slice(1).toLowerCase()) as TaskGuard["verdict"];
}

function parseCategories(content: string): string[] {
	const match = /Categories:\s*(.+)/i.exec(content);
	if (!match) return [];
	const value = match[1].trim();
	if (!value || /^none\b/i.test(value)) return [];
	return value
		.split(/[,;]/)
		.map((part) => part.trim())
		.filter(Boolean);
}

export async function guardTaskWithSie(
	goal: string,
	sie = new SieClient(),
): Promise<TaskGuard> {
	if (!sie.enabled) {
		return {
			strategy: "disabled",
			action: "allow",
			reason: "SIE_API_KEY is not configured; deterministic intake policy only",
			calls: [],
		};
	}
	try {
		const result = await sie.chatCompletions(
			MODEL,
			[{ role: "user", content: goal }],
			{ maxCompletionTokens: 64, temperature: 0 },
		);
		const content = result.content.trim();
		const verdict = parseVerdict(content);
		const categories = parseCategories(content);
		const action =
			verdict === "Unsafe" ? "block" : verdict === "Safe" ? "allow" : "review";
		return {
			strategy: "sie-qwen3guard",
			model: MODEL,
			verdict,
			categories,
			action,
			reason:
				action === "block"
					? `SIE Qwen3Guard marked the request Unsafe${categories.length ? ` (${categories.join(", ")})` : ""}`
					: action === "review"
						? verdict === "unparseable"
							? "SIE Qwen3Guard returned an unreadable verdict"
							: `SIE Qwen3Guard marked the request Controversial${categories.length ? ` (${categories.join(", ")})` : ""}`
						: "SIE Qwen3Guard marked the request Safe",
			content,
			calls: [result.meta],
		};
	} catch (err) {
		return {
			strategy: "error",
			model: MODEL,
			verdict: "unparseable",
			action: "review",
			reason: `SIE Qwen3Guard failed: ${(err as Error).message}`,
			calls: [],
		};
	}
}
