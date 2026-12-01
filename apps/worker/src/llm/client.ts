export interface LlmCallResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCost: number;
  model: string;
}

export interface AnthropicClientDeps {
  apiKey?: string;
  model?: string;
  fetchFn?: typeof fetch;
}

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';

// Approximate per-1M token pricing (USD) for Haiku-class default; conservative estimate
const INPUT_COST_PER_M = 1.0;
const OUTPUT_COST_PER_M = 5.0;

export function estimateCostUsd(inputTokens: number, outputTokens: number): number {
  const cost =
    (inputTokens / 1_000_000) * INPUT_COST_PER_M +
    (outputTokens / 1_000_000) * OUTPUT_COST_PER_M;
  return Number(cost.toFixed(6));
}

export class AnthropicClient {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly fetchFn: typeof fetch;

  constructor(deps: AnthropicClientDeps = {}) {
    this.apiKey = deps.apiKey ?? process.env.ANTHROPIC_API_KEY ?? '';
    this.model = deps.model ?? process.env.LLM_MODEL ?? 'claude-haiku-5-5';
    this.fetchFn = deps.fetchFn ?? fetch;
  }

  public getModel(): string {
    return this.model;
  }

  public async complete(params: {
    system: string;
    user: string;
    maxTokens: number;
    temperature?: number;
  }): Promise<LlmCallResult> {
    if (!this.apiKey) {
      throw new Error('ANTHROPIC_API_KEY is not configured');
    }

    const maxRetries = 3;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      const res = await this.fetchFn(ANTHROPIC_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': this.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: this.model,
          max_tokens: params.maxTokens,
          temperature: params.temperature ?? 0.1,
          system: params.system,
          messages: [{ role: 'user', content: params.user }],
        }),
      });

      if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
        const delayMs = Math.min(1000 * 2 ** (attempt - 1), 8000);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        throw new Error(`Anthropic API error ${res.status}: ${errBody.slice(0, 300)}`);
      }

      const data = (await res.json()) as {
        content?: Array<{ type: string; text?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };

      const text = data.content?.find((c) => c.type === 'text')?.text ?? '';
      const inputTokens = data.usage?.input_tokens ?? 0;
      const outputTokens = data.usage?.output_tokens ?? 0;

      return {
        text,
        inputTokens,
        outputTokens,
        estimatedCost: estimateCostUsd(inputTokens, outputTokens),
        model: this.model,
      };
    }

    throw new Error('Anthropic API retry limit exceeded');
  }
}
