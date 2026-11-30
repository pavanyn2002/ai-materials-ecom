import { defineConfig } from 'drizzle-kit';

// Generates SQL migrations from src/db/schema.ts. Applied by migrateService (ADR-0003).
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './migrations',
});
