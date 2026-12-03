/**
 * OpenAI-compatible frontier-model adapter used as the hackathon planner and
 * rapids resolver when OPENAI_API_KEY is present. It deliberately exposes the
 * same tiny AiBinding shape as Workers AI so the pipeline does not care which
 * frontier model is doing bounded reasoning.
 */
export function openAiInference() {
	const base = (
		process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1"
	).replace(/\/$/, "");
	const key = process.env.OPENAI_API_KEY;
	if (!key) throw new Error("OPENAI_API_KEY is not set");
	const model = process.env.OPENAI_MODEL ?? "gpt-4.1-mini";

	return {
		model,
		async run(
			_model: string,
			input: { messages: { role: string; content: string }[] },
		): Promise<{ response?: string }> {
			const res = await fetch(`${base}/chat/completions`, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Authorization: `Bearer ${key}`,
				},
				body: JSON.stringify({
					model,
					messages: input.messages,
					temperature: 0,
					...(process.env.OPENAI_MAX_COMPLETION_TOKENS
						? {
								max_completion_tokens: Number(
									process.env.OPENAI_MAX_COMPLETION_TOKENS,
								),
							}
						: {}),
				}),
			});
			if (!res.ok) {
				throw new Error(`openai inference ${res.status}: ${await res.text()}`);
			}
			const json = (await res.json()) as {
				choices?: { message?: { content?: string } }[];
			};
			return { response: json.choices?.[0]?.message?.content ?? "" };
		},
	};
}
