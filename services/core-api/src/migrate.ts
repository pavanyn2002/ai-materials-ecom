// `pnpm db:migrate`: applies core-api's migrations as core_api_rw (ADR-0003).
import { fileURLToPath } from 'node:url';
import { createServiceDb, migrateService } from '@platform/db-kit';
import { createLogger } from '@platform/kernel/logger';
import { z } from 'zod';
import { DB_SCHEMA, SERVICE_NAME } from './app';

const { DATABASE_URL } = z.object({ DATABASE_URL: z.url() }).parse(process.env);
const logger = createLogger({ service: SERVICE_NAME });
const service = createServiceDb({ connectionString: DATABASE_URL, schema: DB_SCHEMA });
try {
  const applied = await migrateService(service.db, {
    schema: DB_SCHEMA,
    migrationsFolder: fileURLToPath(new URL('../migrations', import.meta.url)),
  });
  logger.info({ applied }, 'migrations applied');
} finally {
  await service.close();
}
