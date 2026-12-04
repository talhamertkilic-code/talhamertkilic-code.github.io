import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts'],
    environment: 'node',
    /**
     * Tests never reach the live institutional sites (CLAUDE.md, test rules).
     * Adapters are exercised against recorded fixtures instead.
     */
    globals: false,
  },
});
