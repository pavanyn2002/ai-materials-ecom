// `pnpm seed:templates`: creates and publishes the platform templates that are missing, and moves
// those still exactly as an older seed left them onto the new seed (seed-upgrades.ts).
import { createServiceDb } from '@platform/db-kit';
import { parseEdition, systemClock } from '@platform/kernel';
import { z } from 'zod';
import { DB_SCHEMA } from './app';
import { seedPlatformTemplates, upgradePlatformTemplates } from './modules/templates';

const { DATABASE_URL } = z.object({ DATABASE_URL: z.url() }).parse(process.env);
const service = createServiceDb({ connectionString: DATABASE_URL, schema: DB_SCHEMA });
try {
  const actor = { userId: 'system' };
  // The configured edition's templates only (a product's own templates where it is on).
  const edition = parseEdition(process.env.PLATFORM_EDITION);
  const created = await seedPlatformTemplates(service.db, systemClock, actor, edition);
  const upgraded = await upgradePlatformTemplates(service.db, systemClock, actor);
  process.stdout.write(`${JSON.stringify({ created, upgraded })}\n`);
} finally {
  await service.close();
}
