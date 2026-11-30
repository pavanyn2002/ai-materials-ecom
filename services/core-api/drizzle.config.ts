import { defineConfig } from 'drizzle-kit';

// Generates SQL migrations from src/db/schema.ts and each product's tables beside its builder
// (editions.md §4.2). Applied by migrateService (ADR-0003).
export default defineConfig({
  dialect: 'postgresql',
  schema: ['./src/db/schema.ts', './src/editions/*/schema.ts'],
  out: './migrations',
});
