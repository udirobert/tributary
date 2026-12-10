/**
 * SubQ Savant client.
 *
 * Savant is OpenAI-compatible, but not a drop-in replacement for the existing
 * `temperature: 0` adapters: temperature is fixed at 1, reasoning is always on,
 * and `max_tokens` is shared by reasoning and the visible answer. This client
 * sends only the knobs Savant documents, captures reasoning-token usage, and
 * treats a length-truncated structured response as a failure rather than
 * parsing a half-written object.
 *
 * API reference: https://docs.subq.ai (Chat Completions, Structured Outputs).
 */

export type SavantReasoningEffort = "low" | "high" | "max";

export interface SavantMessage {
	role: "system" | "user" | "assistant";
	content: string;
}

export interface SavantJsonSchema {
	name: string;
	schema: Record<string, unknown>;
	description?: string;
}

export interface SavantUsage {
	promptTokens: number;
	completionTokens: number;
	totalTokens: number;
	cachedPromptTokens: number;
	reasoningTokens: number;
}

export interface SavantResult {
	content: string;
	reasoning?: string;
	finishReason?: string;
	usage: SavantUsage;
	latencyMs: number;
	attempts: number;
	model: string;
	requestId?: string;
}

export interface SavantChatArgs {
	messages: SavantMessage[];
	reasoningEffort?: SavantReasoningEffort;
	maxTokens?: number;
	schema?: SavantJsonSchema;
	timeoutMs?: number;
	signal?: AbortSignal;
	/** Optional caller-supplied idempotency-style label for logs. */
	label?: string;
}

export interface SavantClientOptions {
	apiKey: string;
	baseUrl?: string;
	model?: string;
	/** Default per-attempt timeout. The full-tree Hono call needs minutes. */
	timeoutMs?: number;
	maxAttempts?: number;
	fetch?: typeof fetch;
	sleep?: (ms: number) => Promise<void>;
}

export class SavantError extends Error {
	readonly status?: number;
	readonly body?: string;
	readonly retryable: boolean;
	readonly requestId?: string;

	constructor(
		message: string,
		options: {
			status?: number;
			body?: string;
			retryable?: boolean;
			requestId?: string;
			cause?: unknown;
		} = {},
	) {
		super(message, { cause: options.cause });
		this.name = "SavantError";
		this.status = options.status;
		this.body = options.body;
		this.retryable = options.retryable ?? false;
		this.requestId = options.requestId;
	}
}

export class SavantTruncatedError extends SavantError {
	readonly finishReason: string;
	readonly usage: SavantUsage;

	constructor(finishReason: string, usage: SavantUsage, requestId?: string) {
		super(
			`Savant response was truncated (finish_reason=${finishReason}); raise max_tokens or reduce the request`,
			{ requestId, retryable: false },
		);
		this.name = "SavantTruncatedError";
		this.finishReason = finishReason;
		this.usage = usage;
	}
}

const RETRYABLE_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504]);
const DEFAULT_TIMEOUT_MS = 300_000;
const DEFAULT_MAX_ATTEMPTS = 4;

function defaultSleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function asNumber(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function requestIdFrom(headers: Headers): string | undefined {
	return (
		headers.get("x-request-id") ??
		headers.get("request-id") ??
		headers.get("cf-ray") ??
		undefined
	);
}

function parseUsage(raw: unknown): SavantUsage {
	const usage = (raw ?? {}) as Record<string, unknown>;
	const promptDetails = (usage.prompt_tokens_details ?? {}) as Record<
		string,
		unknown
	>;
	const completionDetails = (usage.completion_tokens_details ?? {}) as Record<
		string,
		unknown
	>;
	return {
		promptTokens: asNumber(usage.prompt_tokens),
		completionTokens: asNumber(usage.completion_tokens),
		totalTokens: asNumber(usage.total_tokens),
		cachedPromptTokens: asNumber(promptDetails.cached_tokens),
		reasoningTokens: asNumber(completionDetails.reasoning_tokens),
	};
}

function contentFromMessage(message: unknown): string {
	if (!message || typeof message !== "object") return "";
	const content = (message as { content?: unknown }).content;
	if (typeof content === "string") return content;
	if (Array.isArray(content)) {
		return content
			.map((part) => {
				if (typeof part === "string") return part;
				if (part && typeof part === "object") {
					const text = (part as { text?: unknown }).text;
					if (typeof text === "string") return text;
				}
				return "";
			})
			.join("");
	}
	return "";
}

function reasoningFromMessage(message: unknown): string | undefined {
	if (!message || typeof message !== "object") return undefined;
	const record = message as Record<string, unknown>;
	const value = record.reasoning ?? record.reasoning_content;
	return typeof value === "string" ? value : undefined;
}

/** Strip markdown fences and return the JSON object a model wrapped. */
export function parseSavantJson<T>(content: string): T {
	const trimmed = content.trim();
	const candidates: string[] = [trimmed];
	const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
	if (fenced?.[1]) candidates.push(fenced[1].trim());
	const firstBrace = trimmed.indexOf("{");
	const lastBrace = trimmed.lastIndexOf("}");
	if (firstBrace !== -1 && lastBrace > firstBrace) {
		candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
	}
	let lastError: unknown;
	for (const candidate of candidates) {
		try {
			return JSON.parse(candidate) as T;
		} catch (error) {
			lastError = error;
		}
	}
	throw new SavantError(
		`Savant returned content that is not valid JSON: ${(lastError as Error)?.message ?? "parse failed"}`,
		{ body: content.slice(0, 2_000), retryable: false },
	);
}

export class SavantClient {
	private readonly apiKey: string;
	private readonly baseUrl: string;
	private readonly model: string;
	private readonly timeoutMs: number;
	private readonly maxAttempts: number;
	private readonly fetchImpl: typeof fetch;
	private readonly sleep: (ms: number) => Promise<void>;

	constructor(options: SavantClientOptions) {
		if (!options.apiKey) throw new Error("SavantClient requires an apiKey");
		this.apiKey = options.apiKey;
		this.baseUrl = (options.baseUrl ?? "https://api.subq.ai/v1").replace(
			/\/$/,
			"",
		);
		this.model = options.model ?? "subq-savant-1.4";
		this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
		this.maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
		this.fetchImpl = options.fetch ?? fetch;
		this.sleep = options.sleep ?? defaultSleep;
	}

	async chat(args: SavantChatArgs): Promise<SavantResult> {
		const body: Record<string, unknown> = {
			model: this.model,
			messages: args.messages,
			reasoning_effort: args.reasoningEffort ?? "high",
			max_tokens: args.maxTokens ?? 8_192,
			stream: false,
		};
		if (args.schema) {
			body.response_format = {
				type: "json_schema",
				json_schema: {
					name: args.schema.name,
					strict: true,
					schema: args.schema.schema,
					...(args.schema.description
						? { description: args.schema.description }
						: {}),
				},
			};
		}

		const timeoutMs = args.timeoutMs ?? this.timeoutMs;
		let lastError: SavantError | undefined;

		for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
			const startedAt = performance.now();
			try {
				const signal = combineSignals(args.signal, timeoutMs);
				const response = await this.fetchImpl(
					`${this.baseUrl}/chat/completions`,
					{
						method: "POST",
						headers: {
							"Content-Type": "application/json",
							Accept: "application/json",
							Authorization: `Bearer ${this.apiKey}`,
						},
						body: JSON.stringify(body),
						signal,
					},
				);
				const latencyMs = Math.round(performance.now() - startedAt);
				const text = await response.text();
				const requestId = requestIdFrom(response.headers);

				if (!response.ok) {
					const retryable = RETRYABLE_STATUS.has(response.status);
					const error = new SavantError(
						`Savant ${response.status}${args.label ? ` (${args.label})` : ""}: ${text.slice(0, 500)}`,
						{
							status: response.status,
							body: text,
							retryable,
							requestId,
						},
					);
					if (!retryable || attempt === this.maxAttempts) throw error;
					lastError = error;
					await this.sleep(this.backoffMs(attempt, response.headers));
					continue;
				}

				let payload: {
					id?: string;
					model?: string;
					choices?: {
						message?: unknown;
						finish_reason?: string;
					}[];
					usage?: unknown;
				};
				try {
					payload = JSON.parse(text) as typeof payload;
				} catch (error) {
					throw new SavantError(
						`Savant returned non-JSON HTTP body${args.label ? ` (${args.label})` : ""}`,
						{ body: text.slice(0, 2_000), retryable: false, cause: error },
					);
				}

				const choice = payload.choices?.[0];
				const usage = parseUsage(payload.usage);
				const content = contentFromMessage(choice?.message);
				const reasoning = reasoningFromMessage(choice?.message);
				const finishReason = choice?.finish_reason;

				if (finishReason === "length") {
					throw new SavantTruncatedError(
						finishReason,
						usage,
						requestId ?? payload.id,
					);
				}
				if (!content.trim()) {
					throw new SavantError(
						`Savant returned empty content${args.label ? ` (${args.label})` : ""}`,
						{
							body: text.slice(0, 2_000),
							retryable: true,
							requestId: requestId ?? payload.id,
						},
					);
				}

				return {
					content,
					reasoning,
					finishReason,
					usage,
					latencyMs,
					attempts: attempt,
					model: payload.model ?? this.model,
					requestId: requestId ?? payload.id,
				};
			} catch (error) {
				if (error instanceof SavantTruncatedError) throw error;
				if (error instanceof SavantError) {
					if (!error.retryable || attempt === this.maxAttempts) throw error;
					lastError = error;
					await this.sleep(this.backoffMs(attempt));
					continue;
				}
				const isAbort = (error as Error)?.name === "AbortError";
				const wrapped = new SavantError(
					isAbort
						? `Savant request timed out after ${timeoutMs}ms${args.label ? ` (${args.label})` : ""}`
						: `Savant request failed${args.label ? ` (${args.label})` : ""}: ${(error as Error)?.message ?? String(error)}`,
					{ retryable: true, cause: error },
				);
				if (attempt === this.maxAttempts) throw wrapped;
				lastError = wrapped;
				await this.sleep(this.backoffMs(attempt));
			}
		}

		throw (
			lastError ??
			new SavantError("Savant request failed without a recorded error", {
				retryable: false,
			})
		);
	}

	private backoffMs(attempt: number, headers?: Headers): number {
		const retryAfter = headers?.get("retry-after");
		if (retryAfter) {
			const seconds = Number(retryAfter);
			if (Number.isFinite(seconds) && seconds > 0) {
				return Math.min(seconds * 1_000, 120_000);
			}
		}
		const base = Math.min(2 ** attempt * 2_000, 60_000);
		return base + Math.floor(Math.random() * 1_000);
	}
}

function combineSignals(
	caller: AbortSignal | undefined,
	timeoutMs: number,
): AbortSignal {
	const timeout = AbortSignal.timeout(timeoutMs);
	return caller ? AbortSignal.any([caller, timeout]) : timeout;
}

/** Build a client from SUBQ_* environment variables, or return undefined. */
export function savantFromEnv(
	env: Record<string, string | undefined> = process.env,
): SavantClient | undefined {
	const apiKey = env.SUBQ_API_KEY;
	if (!apiKey) return undefined;
	return new SavantClient({
		apiKey,
		baseUrl: env.SUBQ_BASE_URL,
		model: env.SUBQ_MODEL,
		timeoutMs: env.SUBQ_TIMEOUT_MS ? Number(env.SUBQ_TIMEOUT_MS) : undefined,
	});
}
