// `pnpm seed:cities` (local and demo stacks only, D30; docs/design/cities.md §2): the test cities
// and their fake registrations (demo-cities.ts). Never run against production: the owner registers
// the real GSTINs (cities.md §9, owner).
import { createServiceDb } from '@platform/db-kit';
import { systemClock } from '@platform/kernel';
import { z } from 'zod';
import { DB_SCHEMA } from './app';
import { seedTestCities } from './demo-cities';

export { TEST_CITIES, TEST_REGISTRATIONS } from './demo-cities';

const { DATABASE_URL, APP_ENV } = z
  .object({ DATABASE_URL: z.url(), APP_ENV: z.string().optional() })
  .parse(process.env);
if (APP_ENV === 'production') throw new Error('seed:cities is for local and demo stacks only');

const service = createServiceDb({ connectionString: DATABASE_URL, schema: DB_SCHEMA });
try {
  const written = await seedTestCities(service.db, systemClock.now());
  process.stdout.write(`${JSON.stringify(written)}\n`);
} finally {
  await service.close();
}
