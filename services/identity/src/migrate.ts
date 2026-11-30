// `pnpm db:migrate`: applies Identity's migrations as identity_rw (ADR-0003). Run as a one-off
// task before each deploy.
import { fileURLToPath } from 'node:url';
import { createServiceDb, migrateService } from '@platform/db-kit';
import { createLogger } from '@platform/kernel/logger';
import { SERVICE_NAME } from './app';
import { loadConfig } from './config';

const config = loadConfig();
const logger = createLogger({ service: SERVICE_NAME, level: config.LOG_LEVEL });
const service = createServiceDb({ connectionString: config.DATABASE_URL, schema: SERVICE_NAME });
try {
  const applied = await migrateService(service.db, {
    schema: SERVICE_NAME,
    migrationsFolder: fileURLToPath(new URL('../migrations', import.meta.url)),
  });
  logger.info({ applied }, 'migrations applied');
} finally {
  await service.close();
}
