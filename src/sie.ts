/**
 * Minimal typed SIE HTTP client used by the Infer-a-Thon context plane.
 * Every call returns model, latency and usage metadata for the task audit.
 */
export interface SieItem {
	id?: string;
	text: string;
}

export interface SieDenseVector {
	dims: number;
	dtype: string;
	values: number[];
}

export interface SieEncodeResult {
	id?: string;
	dense?: SieDenseVector;
	request?: Record<string, unknown>;
}

export interface SieScoreEntry {
	item_id?: string;
	score: number;
	rank: number;
}

export interface SieExtractResult {
	id?: string;
	entities?: {
		text: string;
		label: string;
		score: number;
		start?: number;
		end?: number;
	}[];
	classifications?: { label: string; score: number }[];
	data?: Record<string, unknown>;
	error?: unknown;
	request?: Record<string, unknown>;
}

export interface SieChatMessage {
	role: "system" | "user" | "assistant";
	content: string;
}

export interface SieCallMeta {
	model: string;
	durationMs: number;
	requestId?: string;
	usage?: unknown;
	credits?: unknown;
}

interface EncodeResponse {
	items?: SieEncodeResult[];
	usage?: unknown;
	request?: Record<string, unknown>;
}

interface ScoreResponse {
	scores?: SieScoreEntry[];
	usage?: unknown;
	request?: Record<string, unknown>;
}

interface ExtractResponse {
	items?: SieExtractResult[];
	usage?: unknown;
	request?: Record<string, unknown>;
}

interface ChatCompletionResponse {
	choices?: { message?: { content?: string } }[];
	usage?: unknown;
	request?: Record<string, unknown>;
}

export class SieError extends Error {
	constructor(
		message: string,
		readonly status?: number,
		readonly body?: unknown,
	) {
		super(message);
	}
}

export class SieClient {
	constructor(
		readonly baseUrl = "https://api.superlinked.com",
		readonly apiKey = process.env.SIE_API_KEY,
		private readonly fetchImpl: typeof fetch = fetch,
	) {}

	get enabled(): boolean {
		return Boolean(this.apiKey);
	}

	private async post(path: string, body: unknown): Promise<unknown> {
		if (!this.apiKey) throw new SieError("SIE_API_KEY is not configured");
		const started = Date.now();
		const maxWaitMs = Number(process.env.SIE_MAX_WAIT_MS ?? 180_000);
		let lastStatus: number | undefined;
		let lastParsed: unknown;
		for (let attempt = 0; attempt < 12; attempt++) {
			let response: Response;
			try {
				response = await this.fetchImpl(
					`${this.baseUrl.replace(/\/$/, "")}${path}`,
					{
						method: "POST",
						headers: {
							Authorization: `Bearer ${this.apiKey}`,
							"Content-Type": "application/json",
							Accept: "application/json",
						},
						body: JSON.stringify(body),
					},
				);
			} catch (err) {
				// Large embedding batches can occasionally hit a reset while the
				// server is streaming a multi-megabyte JSON response. Retry transport
				// failures inside the same bounded provisioning wait.
				lastParsed = { transportError: (err as Error).message };
				const delayMs = Math.min(2 ** attempt * 1000, 10_000);
				if (Date.now() - started + delayMs > maxWaitMs) break;
				await new Promise((resolve) => setTimeout(resolve, delayMs));
				continue;
			}
			const text = await response.text();
			let parsed: unknown;
			try {
				parsed = text ? JSON.parse(text) : undefined;
			} catch {
				parsed = { raw: text };
			}
			if (response.ok) return parsed;
			lastStatus = response.status;
			lastParsed = parsed;
			// Serverless scale-from-zero answers 503/429 with Retry-After while a
			// model lane is provisioned. That is normal operation, not a permanent
			// failure; honor the server-provided delay inside a bounded total wait.
			if (response.status !== 429 && response.status !== 503) break;
			const retryAfterSeconds = Number(
				response.headers.get("retry-after") ?? 0,
			);
			const delayMs = Math.max(
				1000,
				Math.min(
					Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
						? retryAfterSeconds * 1000
						: 2 ** attempt * 1000,
					30_000,
				),
			);
			if (Date.now() - started + delayMs > maxWaitMs) break;
			await new Promise((resolve) => setTimeout(resolve, delayMs));
		}
		throw new SieError(
			`SIE ${lastStatus ?? "request failed"} for ${path}`,
			lastStatus,
			lastParsed,
		);
	}

	async encode(
		model: string,
		items: SieItem[],
		instruction?: string,
	): Promise<{ items: SieEncodeResult[]; meta: SieCallMeta }> {
		const started = Date.now();
		const response = (await this.post(
			`/v1/encode/${encodeURIComponent(model)}`,
			{
				items,
				params: {
					output_types: ["dense"],
					...(instruction ? { instruction } : {}),
				},
			},
		)) as EncodeResponse;
		return {
			items: response.items ?? [],
			meta: metaFor(model, started, response),
		};
	}

	async score(
		model: string,
		query: SieItem,
		items: SieItem[],
		instruction?: string,
	): Promise<{ scores: SieScoreEntry[]; meta: SieCallMeta }> {
		const started = Date.now();
		const response = (await this.post(
			`/v1/score/${encodeURIComponent(model)}`,
			{
				query,
				items,
				...(instruction ? { instruction } : {}),
			},
		)) as ScoreResponse;
		return {
			scores: response.scores ?? [],
			meta: metaFor(model, started, response),
		};
	}

	async extract(
		model: string,
		items: SieItem[],
		params: {
			labels?: string[];
			outputSchema?: Record<string, unknown>;
			instruction?: string;
			options?: Record<string, unknown>;
		},
	): Promise<{ items: SieExtractResult[]; meta: SieCallMeta }> {
		const started = Date.now();
		const response = (await this.post(
			`/v1/extract/${encodeURIComponent(model)}`,
			{
				items,
				params: {
					...(params.labels ? { labels: params.labels } : {}),
					...(params.outputSchema
						? { output_schema: params.outputSchema }
						: {}),
					...(params.instruction ? { instruction: params.instruction } : {}),
					...(params.options ? { options: params.options } : {}),
				},
			},
		)) as ExtractResponse;
		return {
			items: response.items ?? [],
			meta: metaFor(model, started, response),
		};
	}
	async chatCompletions(
		model: string,
		messages: SieChatMessage[],
		params: { maxCompletionTokens?: number; temperature?: number } = {},
	): Promise<{
		content: string;
		meta: SieCallMeta;
		raw: ChatCompletionResponse;
	}> {
		const started = Date.now();
		const response = (await this.post("/v1/chat/completions", {
			model,
			messages,
			...(params.maxCompletionTokens
				? { max_completion_tokens: params.maxCompletionTokens }
				: {}),
			...(params.temperature !== undefined
				? { temperature: params.temperature }
				: {}),
		})) as ChatCompletionResponse;
		return {
			content: response.choices?.[0]?.message?.content ?? "",
			meta: metaFor(model, started, response),
			raw: response,
		};
	}
}

function metaFor(
	model: string,
	started: number,
	response: { usage?: unknown; request?: Record<string, unknown> },
): SieCallMeta {
	const request = response.request ?? {};
	const usage = (response.usage ?? {}) as Record<string, unknown>;
	return {
		model,
		durationMs: Date.now() - started,
		requestId:
			typeof request.request_id === "string"
				? request.request_id
				: typeof request.id === "string"
					? request.id
					: undefined,
		usage: response.usage,
		credits:
			request.credits_debited_decimal ??
			request.credits_debited ??
			usage.credits_charged_decimal ??
			usage.credits_charged ??
			undefined,
	};
}
