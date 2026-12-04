import { describe, expect, it } from 'vitest';
import { loggablePath } from './loggable-path.js';

/** Found in the 2026-09-13 security review: request paths were logged whole. */
describe('what a log line may say about a request', () => {
  it('replaces the unsubscribe token with its name', () => {
    expect(loggablePath('/abonelik/Zx9_secret-token-value')).toBe('/abonelik/:token');
  });

  /**
   * The one that does not expire and needs no session: whoever holds it can read
   * the firm's calendar. A rate-limit refusal was enough to log one.
   */
  it('replaces the calendar subscription token with its name', () => {
    expect(loggablePath('/takvim/ics/aBc-123_XYZ')).toBe('/takvim/ics/:token');
    expect(loggablePath('/takvim/ics/aBc-123_XYZ?x=1')).toBe('/takvim/ics/:token');
  });

  it('drops the query string, where OAuth puts its code and state', () => {
    expect(loggablePath('/auth/google/callback?code=4/0AbCdEf&state=s3cr3t')).toBe('/auth/google/callback');
    expect(loggablePath('/taslaklar?durum=pending_review#x')).toBe('/taslaklar');
  });

  it('keeps ordinary paths as they are', () => {
    expect(loggablePath('/taslaklar/44444444-4444-4444-8444-444444444444/onayla')).toBe(
      '/taslaklar/44444444-4444-4444-8444-444444444444/onayla',
    );
    expect(loggablePath(undefined)).toBe('/');
  });
});
