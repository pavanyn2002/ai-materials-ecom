// `pnpm seed:catalogue`: creates the starting category tree (PRD §5.1) where it is missing, and
// the GST rates local quotes need (freight's SAC).
import { createServiceDb } from '@platform/db-kit';
import { systemClock } from '@platform/kernel';
import { z } from 'zod';
import { createCoreSettings, DB_SCHEMA } from './app';
import { createCatalogueService, seedCatalogue } from './modules/catalogue';
import { createPricingService, FREIGHT_SAC, seedTaxRates } from './modules/pricing';

const { DATABASE_URL } = z.object({ DATABASE_URL: z.url() }).parse(process.env);
const service = createServiceDb({ connectionString: DATABASE_URL, schema: DB_SCHEMA });
const settings = createCoreSettings({ db: service.db, clock: systemClock });
try {
  await settings.start();
  // Seeding writes categories only, which never call Pricing or Media.
  const catalogue = createCatalogueService({
    db: service.db,
    clock: systemClock,
    ports: {
      gstRate: async () => undefined,
      publicImages: async () => [],
      productPhotos: async () => new Set(),
      adoptProductPhotos: async () => [],
      discardAdopted: async () => undefined,
      activeTrade: async () => true,
    },
  });
  const created = await seedCatalogue(catalogue, { userId: 'system' });
  // Freight's GST (logistics.md Q6) where none is set, so local carts quote freight on the mock
  // carrier (marketplace-orders.md §6). 18% as the seeded table; the tax adviser confirms it.
  const taxRates = await seedTaxRates(
    createPricingService({ db: service.db, clock: systemClock, settings }),
    [{ code: settings.at(FREIGHT_SAC), rateBps: 1800 }],
    { userId: 'system' },
    systemClock.now(),
  );
  process.stdout.write(`${JSON.stringify({ created, taxRates })}\n`);
} finally {
  settings.stop();
  await service.close();
}
