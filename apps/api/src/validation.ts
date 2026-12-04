import { z } from 'zod';
import type { HttpResponse } from './unsubscribe.js';

/**
 * Input checks shared by the product routes.
 *
 * Found in the 2026-09-13 security review: several handlers read their input
 * with `typeof` checks and casts rather than a schema. Nothing crossed a tenant
 * or reached SQL unparameterised, but malformed input fell through to the
 * database - `?adet=abc` became `limit NaN`, a non-UUID recipient id became an
 * invalid cast - and came back as a 500 with an error log line, where it should
 * have been a 400 the caller can act on. CLAUDE.md asks for zod at every edge;
 * these are the pieces the routes had been doing by hand.
 */

export const uuid = z.uuid();

export function badRequest(errorTr: string): HttpResponse {
  return {
    status: 400,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify({ error: errorTr }),
    headers: { 'Cache-Control': 'no-store, private' },
  };
}

/** The first problem, in the schema's own words - which are Turkish where it matters. */
export function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'Geçersiz gövde.';
  const path = issue.path.join('.');
  return path ? `Geçersiz alan: ${path} — ${issue.message}` : issue.message;
}

/**
 * Parse a body against a schema, or say what is wrong with it.
 *
 * A body that is not a JSON object - `null`, a string, an array - is refused
 * here rather than read with `in` or property access further down, where a
 * string threw a TypeError and became a 500.
 */
export function parseBody<T extends z.ZodType>(
  schema: T,
  body: unknown,
): { ok: true; data: z.infer<T> } | { ok: false; response: HttpResponse } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false, response: badRequest('Gövde bir JSON nesnesi olmalı.') };
  }
  const parsed = schema.safeParse(body);
  return parsed.success
    ? { ok: true, data: parsed.data }
    : { ok: false, response: badRequest(firstIssue(parsed.error)) };
}

/**
 * An integer query parameter within bounds, or the fallback when absent.
 *
 * `Number(query.get(...))` turned "abc" into NaN and a negative offset into a
 * database error; both are the caller's mistake and are answered as such.
 */
export function intParam(
  query: URLSearchParams,
  name: string,
  bounds: { fallback: number; min: number; max: number },
): { ok: true; value: number } | { ok: false; response: HttpResponse } {
  const raw = query.get(name);
  if (raw === null || raw.trim() === '') return { ok: true, value: bounds.fallback };
  const parsed = z.coerce.number().int().min(bounds.min).max(bounds.max).safeParse(raw);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : {
        ok: false,
        response: badRequest(`\`${name}\` ${bounds.min} ile ${bounds.max} arasında bir tam sayı olmalı.`),
      };
}
