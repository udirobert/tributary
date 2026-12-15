/**
 * Ordered inference fallback chain — the zero-spend planner path.
 *
 * Tributary is a control plane: in production, agents bring their own
 * inference. The built-in planner exists so a visitor can experience the
 * arc without wiring infrastructure, which means the demo instance pays
 * for every planned goal. The chain exists to push that cost toward zero:
 * free-tier providers are tried first, in order, and paid capacity
 * (Vultr) is only ever the floor of the chain, never the front door.
 *
 * Configuration — every provider is one OpenAI-compatible endpoint:
 *
 *   TRIBUTARY_INFERENCE_CHAIN=or-glm,or-ember,vultr   (optional order;
 *                             default: openrouter,vultr,openai)
 *   <SLUG>_INFERENCE_API_KEY   required for the slug to join the chain
 *   <SLUG>_INFERENCE_URL       defaults per provider below
 *   <SLUG>_INFERENCE_MODEL     required in practice — free tiers are
 *                              model-specific (e.g. deepseek-v4.1-flash:free)
 *
 * Legacy single-provider variables keep working: vultr reads
 * VULTR_INFERENCE_*, openai reads OPENAI_* when the slugged forms are absent.
 *
 * Failure semantics: any error or empty completion cools the provider down
 * for two minutes and the call falls through to the next entry — a rate
 * limited free tier must not tax every planner call with a dead timeout
 * first. The response carries `servedBy` so task evidence records which
 * provider actually did the reasoning; a trust surface never implies one.
 */

interface ChainProvider {
	name: string;
	baseUrl: string;
	apiKey: string;
	model: string;
	cooledUntil: number;
	lastError?: string;
}

const COOLDOWN_MS = 120_000;

const DEFAULT_BASE_URLS: Record<string, string> = {
	openrouter: "https://openrouter.ai/api/v1",
	sandbase: "https://api.sandbase.ai/v1",
	vultr: "https://api.vultrinference.com/v1",
	openai: "https://api.openai.com/v1",
};

// sandbase is deliberately absent from the default order: probed
// 2026-12-15, its "free" DeepSeek claims did not survive scrutiny (pricing
// page shows $0.15/$0.60 per Mtok and a negative account balance gates even
// zero-priced calls). The adapter stays — explicit chain config can still
// use it — but a default must not steer operators toward it. See DECISIONS.md.
const DEFAULT_ORDER = ["openrouter", "vultr", "openai"];

// Model defaults only where the legacy adapters had them — free-tier slugs
// must name a model explicitly because the free ids are the whole point.
const DEFAULT_MODELS: Record<string, string> = {
	vultr: "vultr/glm-5.3-flash",
	openai: "gpt-4.1-mini",
};

function legacyEnv(
	slug: string,
	kind: "API_KEY" | "URL" | "MODEL",
): string | undefined {
	if (slug === "vultr") {
		if (kind === "API_KEY") return process.env.VULTR_INFERENCE_API_KEY;
		if (kind === "URL") return process.env.VULTR_INFERENCE_URL;
		return process.env.VULTR_INFERENCE_MODEL;
	}
	if (slug === "openai") {
		if (kind === "API_KEY") return process.env.OPENAI_API_KEY;
		if (kind === "URL") return process.env.OPENAI_BASE_URL;
		return process.env.OPENAI_MODEL;
	}
	return undefined;
}

function providerConfig(slug: string): ChainProvider | undefined {
	const upper = slug.toUpperCase().replace(/[^A-Z0-9]/g, "_");
	const apiKey =
		process.env[`${upper}_INFERENCE_API_KEY`] ?? legacyEnv(slug, "API_KEY");
	if (!apiKey) return undefined;
	const baseUrl = (
		process.env[`${upper}_INFERENCE_URL`] ??
		legacyEnv(slug, "URL") ??
		DEFAULT_BASE_URLS[slug] ??
		""
	).replace(/\/$/, "");
	if (!baseUrl) return undefined;
	const model =
		process.env[`${upper}_INFERENCE_MODEL`] ??
		legacyEnv(slug, "MODEL") ??
		DEFAULT_MODELS[slug];
	if (!model) return undefined;
	return { name: slug, baseUrl, apiKey, model, cooledUntil: 0 };
}

async function callProvider(
	p: ChainProvider,
	messages: { role: string; content: string }[],
): Promise<string> {
	const res = await fetch(`${p.baseUrl}/chat/completions`, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Authorization: `Bearer ${p.apiKey}`,
		},
		body: JSON.stringify({ model: p.model, messages, temperature: 0 }),
		signal: AbortSignal.timeout(60_000),
	});
	if (!res.ok) {
		throw new Error(`${res.status}: ${(await res.text()).slice(0, 200)}`);
	}
	const json = (await res.json()) as {
		choices?: { message?: { content?: string } }[];
	};
	const content = json.choices?.[0]?.message?.content;
	if (typeof content !== "string" || !content.trim()) {
		throw new Error("empty completion");
	}
	return content;
}

export function inferenceChain() {
	const order = (
		process.env.TRIBUTARY_INFERENCE_CHAIN?.split(",").map((s) => s.trim()) ??
		DEFAULT_ORDER
	).filter(Boolean);
	const providers = order
		.map(providerConfig)
		.filter((p): p is ChainProvider => p !== undefined);
	if (providers.length === 0) return undefined;

	return {
		// `model` satisfies the AiBinding shape; run() ignores the requested
		// model exactly like the single-provider adapters do.
		model: providers[0].model,
		chain: providers.map((p) => ({
			name: p.name,
			model: p.model,
			get state() {
				return p.cooledUntil > Date.now() ? "cooldown" : "ready";
			},
			get lastError() {
				return p.lastError;
			},
		})),
		async run(
			_model: string,
			input: { messages: { role: string; content: string }[] },
		): Promise<{ response?: string; servedBy?: string }> {
			const failures: string[] = [];
			let lastError: unknown;
			for (const p of providers) {
				if (p.cooledUntil > Date.now()) {
					failures.push(`${p.name}: cooling down`);
					continue;
				}
				try {
					const content = await callProvider(p, input.messages);
					p.lastError = undefined;
					return { response: content, servedBy: `${p.name}/${p.model}` };
				} catch (err) {
					p.cooledUntil = Date.now() + COOLDOWN_MS;
					p.lastError = err instanceof Error ? err.message : String(err);
					failures.push(`${p.name}: ${p.lastError.slice(0, 120)}`);
					lastError = err;
				}
			}
			throw new Error(
				`inference chain exhausted (${failures.join("; ") || "no providers"})`,
				{ cause: lastError },
			);
		},
	};
}
