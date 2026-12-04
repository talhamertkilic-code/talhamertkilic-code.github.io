import Anthropic from '@anthropic-ai/sdk';

/**
 * Anthropic client and the request shape this project standardises on.
 *
 * Opus 5 has a few API rules that differ from earlier models, and getting them
 * wrong costs a 400 rather than a silent degradation:
 *
 * - Thinking is on by default. `budget_tokens` is removed and returns 400;
 *   depth is controlled with `output_config.effort` instead.
 * - Assistant prefill is rejected. Output shape is controlled with structured
 *   outputs (`output_config.format`), not by seeding the reply.
 * - `stop_reason` can be `"refusal"`, so it is checked before reading content.
 */

export interface AiClientConfig {
  apiKey: string;
  summaryModel: string;
  classifyModel: string;
}

export function createAnthropic(apiKey: string): Anthropic {
  return new Anthropic({ apiKey });
}

/**
 * Effort per task.
 *
 * Classification is a cheap yes/no gate over a large volume, so it runs low.
 * Summarising legislation a lawyer will put their name to is exactly the kind of
 * work that repays thinking, so it runs high. Raising it to `max` is a decision
 * to make against measurements, not by default.
 */
export const EFFORT = {
  classify: 'low',
  summarise: 'high',
} as const;

/**
 * A stable prefix is what makes caching work: any byte change invalidates
 * everything after it. Style specifications and the audience lens are identical
 * across every document, so they sit in the cached system prompt, and only the
 * document text varies per request.
 *
 * Cache reads cost roughly a tenth of fresh input, and on this workload the
 * prefix is most of the input.
 */
export function cachedSystem(stableInstructions: string): Anthropic.TextBlockParam[] {
  return [
    {
      type: 'text',
      text: stableInstructions,
      cache_control: { type: 'ephemeral' },
    },
  ];
}

/**
 * Did the model decline this request?
 *
 * Public legislation is not sensitive material, so a refusal here almost
 * certainly means something upstream went wrong - the wrong text was fetched, or
 * a page of something else was scraped. Treated as a pipeline failure worth an
 * operator alert rather than retried blindly.
 */
export function wasRefused(response: Anthropic.Message): boolean {
  return response.stop_reason === 'refusal';
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export function readUsage(response: Anthropic.Message): TokenUsage {
  return {
    inputTokens: response.usage.input_tokens,
    outputTokens: response.usage.output_tokens,
    cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
    cacheWriteTokens: response.usage.cache_creation_input_tokens ?? 0,
  };
}

/** Published rates, USD per million tokens (2026-06). */
const RATES: Record<string, { input: number; output: number }> = {
  'claude-opus-5': { input: 5, output: 25 },
  'claude-sonnet-5': { input: 2, output: 10 },
  'claude-haiku-4-5': { input: 1, output: 5 },
};

/**
 * Cost of one call, in USD.
 *
 * Recorded per document so spend stays attributable. Because summaries are
 * cached globally rather than produced per tenant, this cost is a function of
 * how much the regulators published - not of how many law firms subscribe.
 */
export function estimateCostUsd(model: string, usage: TokenUsage): number {
  const rate = RATES[model];
  if (!rate) return 0;
  const cacheRead = usage.cacheReadTokens * rate.input * 0.1;
  const cacheWrite = usage.cacheWriteTokens * rate.input * 1.25;
  const input = usage.inputTokens * rate.input;
  const output = usage.outputTokens * rate.output;
  return (input + output + cacheRead + cacheWrite) / 1_000_000;
}
