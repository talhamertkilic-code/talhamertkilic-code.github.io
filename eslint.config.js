import js from '@eslint/js';
import tseslint from 'typescript-eslint';

/**
 * `npm run lint` was in package.json but no config existed, so the command has
 * always failed with "couldn't find an eslint.config.*" - which means it was
 * never part of anyone's loop and the repo has no idea whether it passes.
 *
 * The rules below are narrow on purpose. Type-aware linting on a project this
 * size costs a full type-check per run, and `tsc --build` already does that; the
 * value here is the handful of mistakes the compiler accepts and CLAUDE.md does
 * not.
 */
export default tseslint.config(
  {
    // apps/web is a Next.js app and lints itself with eslint-config-next;
    // the rules here are written for the Node packages and would fight it.
    ignores: ['**/dist/**', '**/node_modules/**', '**/fixtures/**', 'apps/web/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts'],
    languageOptions: {
      parserOptions: { ecmaVersion: 2023, sourceType: 'module' },
    },
    rules: {
      // `any` is forbidden by CLAUDE.md; the escape hatch is `unknown` narrowed
      // with zod. An error rather than a warning, because a warning in a command
      // nobody runs is nothing at all.
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        // A leading underscore is the conventional way to say "required by the
        // signature, deliberately unused".
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
      // Every external boundary in this codebase is async, and a forgotten await
      // there means a fetch or a write that nobody is waiting on.
      'no-return-await': 'error',
      'no-console': ['error', { allow: ['error'] }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'prefer-const': 'error',
      'no-var': 'error',
    },
  },
  {
    // Tests reach for shapes the production code would not, and a stubbed data
    // layer legitimately needs looser typing than the thing it stands in for.
    files: ['**/*.test.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unsafe-function-type': 'off',
    },
  },
  {
    // Scripts print to stdout because printing to stdout is their whole purpose.
    files: ['**/bin/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
);
