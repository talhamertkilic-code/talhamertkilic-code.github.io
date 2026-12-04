import type { Database } from '@mr/db';
import { describe, expect, it } from 'vitest';
import { getOperations, operationsPreflight, permittedOrigin } from './operations-routes.js';

/**
 * /operasyon from the outside.
 *
 * The endpoint used to echo whatever origin asked. It was never exploitable -
 * the header only rode on a response the token had already unlocked - but it is
 * the first line of any penetration test, and a refusal that explained the
 * server's configuration to a scanner was the second.
 */

const SITE = 'https://mevzudar.com';
const PANEL = 'https://ops.example.vercel.app';
const deps = {
  db: {} as Database, // never reached: every case here is refused before a query
  token: 'x'.repeat(32),
  allowedOrigins: [SITE, PANEL],
  allowLocalhost: false,
};

describe('who may read /operasyon from a browser', () => {
  it('names the site and the configured panel', () => {
    expect(permittedOrigin(SITE, deps.allowedOrigins, false)).toBe(SITE);
    expect(permittedOrigin(PANEL, deps.allowedOrigins, false)).toBe(PANEL);
  });

  it('names nobody else', () => {
    expect(permittedOrigin('https://kotu.example', deps.allowedOrigins, false)).toBeNull();
    // A lookalike is not a match: the comparison is the whole origin.
    expect(permittedOrigin('https://mevzudar.com.kotu.example', deps.allowedOrigins, false)).toBeNull();
    // Sandboxed iframes and file:// pages send the string "null".
    expect(permittedOrigin('null', deps.allowedOrigins, false)).toBeNull();
    expect(permittedOrigin(undefined, deps.allowedOrigins, false)).toBeNull();
  });

  it('allows localhost only in development', () => {
    expect(permittedOrigin('http://localhost:3100', deps.allowedOrigins, false)).toBeNull();
    expect(permittedOrigin('http://localhost:3100', deps.allowedOrigins, true)).toBe('http://localhost:3100');
    // Not a way round it: https, or a host that merely starts with localhost.
    expect(permittedOrigin('http://localhost.kotu.example', deps.allowedOrigins, true)).toBeNull();
  });

  it('answers a foreign preflight without naming it', () => {
    const res = operationsPreflight(deps, 'https://kotu.example');
    expect(res.headers?.['Access-Control-Allow-Origin']).toBeUndefined();
    expect(operationsPreflight(deps, PANEL).headers?.['Access-Control-Allow-Origin']).toBe(PANEL);
  });
});

describe('refusing /operasyon', () => {
  it('tells a scanner nothing about the server', async () => {
    const res = await getOperations(deps, undefined, 'https://kotu.example');
    expect(res.status).toBe(401);
    expect(JSON.parse(res.body)).toEqual({ error: 'Yetkisiz.' });
    expect(res.headers?.['Access-Control-Allow-Origin']).toBeUndefined();
  });

  it('gives the operator who typed a key the hint that fixes it nine times in ten', async () => {
    const res = await getOperations(deps, 'Bearer yanlis-anahtar-yanlis-anahtar', SITE);
    expect(res.status).toBe(401);
    expect(JSON.parse(res.body).ipucuTr).toMatch(/yeniden başlatın/);
    // Readable by the operator's own page, which is where the hint is shown.
    expect(res.headers?.['Access-Control-Allow-Origin']).toBe(SITE);
  });
});
