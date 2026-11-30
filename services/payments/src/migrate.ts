// `pnpm db:migrate`: applies Payments' migrations as payments_rw (ADR-0003), then seeds the
// account chart (missing accounts only).
import { fileURLToPath } from 'node:url';
import { createServiceDb, migrateService } from '@platform/db-kit';
import { createLogger } from '@platform/kernel/logger';
import { z } from 'zod';
import { SERVICE_NAME } from './app';
import { ensureChart } from './ledger/chart';

const { DATABASE_URL } = z.object({ DATABASE_URL: z.url() }).parse(process.env);
const logger = createLogger({ service: SERVICE_NAME });
const service = createServiceDb({ connectionString: DATABASE_URL, schema: SERVICE_NAME });
try {
  const applied = await migrateService(service.db, {
    schema: SERVICE_NAME,
    migrationsFolder: fileURLToPath(new URL('../migrations', import.meta.url)),
  });
  const accounts = await ensureChart(service.db);
  logger.info({ applied, accountsAdded: accounts }, 'migrations applied and chart seeded');
} finally {
  await service.close();
}
