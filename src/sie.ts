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
		const response = await this.fetchImpl(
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
		const text = await response.text();
		let parsed: unknown;
		try {
			parsed = text ? JSON.parse(text) : undefined;
		} catch {
			parsed = { raw: text };
		}
		if (!response.ok) {
			throw new SieError(
				`SIE ${response.status} for ${path}`,
				response.status,
				parsed,
			);
		}
		return parsed;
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
}

function metaFor(
	model: string,
	started: number,
	response: { usage?: unknown; request?: Record<string, unknown> },
): SieCallMeta {
	const request = response.request ?? {};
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
			request.credits_debited_decimal ?? request.credits_debited ?? undefined,
	};
}
