import OpenAI from 'openai';
import { z } from 'zod';
import { licenseSchema, sectorSchema, topicSchema } from '@mr/core';
import {
  CLASSIFIER_SYSTEM_PROMPT_TR,
  buildClassifierUserPrompt,
  classificationSchema,
  type Classification,
  type Classifier,
} from './classify.js';

/**
 * Classification on GPT-5.6 Luna.
 *
 * Luna is built for exactly this shape of work - high volume, latency sensitive,
 * classification - and at $0.20/$1.20 per million tokens it is about a fifth the
 * price of the nearest Claude tier. The saving is a couple of dollars a month, so
 * the real reasons to run this step here are using credit already bought and
 * keeping classification alive if Anthropic has an outage.
 *
 * Summarisation stays on Claude Opus 5: that is the step whose output a lawyer
 * puts their name to.
 *
 * Only public legislation text crosses this boundary. No personal data reaches
 * this provider, by construction (CLAUDE.md red line #1).
 */

export const LUNA_MODEL = 'gpt-5.6-luna';

/** JSON Schema mirroring `classificationSchema`, for structured outputs. */
const RESPONSE_FORMAT = {
  type: 'json_schema' as const,
  json_schema: {
    name: 'classification',
    strict: true,
    schema: {
      type: 'object',
      additionalProperties: false,
      required: [
        'audience', 'topics', 'sectors', 'licenses', 'practiceRelevant',
        'urgency', 'effectiveFrom', 'confidence', 'reasonTr',
      ],
      properties: {
        audience: { type: 'string', enum: ['entrepreneur', 'investor', 'both', 'none'] },
        // From the same enums the zod schema validates against, so the two cannot
        // drift: a value the provider is allowed to return is a value we accept.
        topics: { type: 'array', items: { type: 'string', enum: [...topicSchema.options] } },
        sectors: { type: 'array', items: { type: 'string', enum: [...sectorSchema.options] } },
        licenses: { type: 'array', items: { type: 'string', enum: [...licenseSchema.options] } },
        practiceRelevant: { type: 'boolean' },
        urgency: { type: 'string', enum: ['critical', 'high', 'normal', 'info'] },
        effectiveFrom: { type: ['string', 'null'] },
        confidence: { type: 'integer', minimum: 0, maximum: 100 },
        reasonTr: { type: 'string' },
      },
    },
  },
};

export function createOpenAiClassifier(options: {
  apiKey: string;
  model?: string;
}): Classifier {
  const client = new OpenAI({ apiKey: options.apiKey });
  const model = options.model ?? LUNA_MODEL;

  return {
    name: model,

    async classify(input) {
      const completion = await client.chat.completions.create({
        model,
        response_format: RESPONSE_FORMAT,
        messages: [
          { role: 'system', content: CLASSIFIER_SYSTEM_PROMPT_TR },
          { role: 'user', content: buildClassifierUserPrompt(input) },
        ],
      });

      const raw = completion.choices[0]?.message?.content;
      if (!raw) {
        throw new Error('classifier returned no content');
      }

      let classification: Classification;
      try {
        classification = classificationSchema.parse(JSON.parse(raw));
      } catch (error) {
        // Structured outputs should make this impossible, but a schema drift on
        // the provider's side must fail loudly rather than pass a malformed
        // verdict into the pipeline.
        throw new Error(
          `classifier output failed validation: ${
            error instanceof z.ZodError ? error.message : String(error)
          }`,
          // Keep the original: the zod issue list names the field that drifted,
          // and re-deriving that from a flattened message is guesswork.
          { cause: error },
        );
      }

      return {
        classification,
        usage: {
          inputTokens: completion.usage?.prompt_tokens ?? 0,
          outputTokens: completion.usage?.completion_tokens ?? 0,
        },
      };
    },
  };
}
