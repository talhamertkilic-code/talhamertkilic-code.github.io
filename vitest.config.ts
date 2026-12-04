import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // apps/web keeps its logic in lib/ (Next's layout), not src/.
    include: ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts', 'apps/web/lib/**/*.test.ts'],
    environment: 'node',
    /**
     * Tests never reach the live institutional sites (CLAUDE.md, test rules).
     * Adapters are exercised against recorded fixtures instead.
     */
    globals: false,

    /**
     * The live suite is limited by a connection pool, not by this machine.
     *
     * Supabase's pooler allows 15 clients in session mode. Every `*.live.test.ts`
     * file opens its own connection, vitest runs files in parallel across as many
     * workers as there are cores, and past fifteen the extras are refused with
     * `EMAXCONNSESSION` - which surfaces as a dozen unrelated assertions failing
     * at once and passing when re-run alone. Measured on 2026-09-18, with the
     * worker and the API also holding sessions.
     *
     * Four is comfortably under the ceiling with room for a worker, an API and a
     * psql session beside it. The whole suite is a few seconds slower and stops
     * being a coin flip, which is the trade every flaky suite should make.
     */
    maxWorkers: 4,
  },
});
