import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/schema/index.ts',
  out: './migrations',
  dialect: 'postgresql',
  dbCredentials: { url: process.env.DATABASE_URL ?? '' },
  // Row-level security policies live in hand-written SQL migrations; drizzle-kit
  // manages table shape only. See migrations/0001_rls.sql.
  strict: true,
  verbose: true,
  // Timestamp prefixes, not sequence numbers: hand-written migrations (RLS, seed)
  // live in this same folder and the numeric counter kept colliding with them.
  migrations: { prefix: 'timestamp' },
});
