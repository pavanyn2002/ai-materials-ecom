// `pnpm seed:demo` (docs/design/adaptability.md §10.4, R3-39; on staging the image's one-off
// task `node dist/seed-demo.js`): staging's synthetic data. Refuses production
// (seed-demo-data.ts). Every step is idempotent, so a rerun changes nothing:
// - the starting catalogue and freight's GST rate (as `seed:catalogue`, with Materials), the test
//   cities with fake GSTINs (as `seed:cities`), today's stage templates as items (as `seed:stages`,
//   with Projects) and approval policies as drafts (as `seed:approvals`): the edition's own data
//   only (`PLATFORM_EDITION`, editions.md §2.2);
// - demo CRM leads made from DEMO_SEED, with emails at demo.example and phone numbers from
//   DEMO_PHONE_BLOCK only (D44: a block the company holds); without a block, none.
// Configuration itself comes from production by `pnpm config:refresh`, never from here.
import { createServiceDb } from '@platform/db-kit';
import { parseEdition, systemClock } from '@platform/kernel';
import { z } from 'zod';
import {
  APPROVAL_POLICY,
  APPROVAL_PROCESSES,
  createCoreCustomise,
  createCoreSettings,
  DB_SCHEMA,
} from './app';
import { crmServiceFor } from './crm-wiring';
import { seedTestCities } from './demo-cities';
import { createCatalogueService, seedCatalogue } from './modules/catalogue';
import { seedApprovalPolicies, type ItemKind } from './modules/customise';
import { createPricingService, FREIGHT_SAC, seedTaxRates } from './modules/pricing';
import { PROJECTS } from './editions/load';
import { mockVideoMeetings } from './modules/scheduling';
import {
  DEMO_EMAIL_DOMAIN,
  DEMO_LEADS,
  DEMO_SEED,
  demoLeads,
  demoSeedParts,
  demoSeedRefusal,
  MAX_DEMO_LEADS,
  PHONE_BLOCK,
} from './seed-demo-data';

const refusal = demoSeedRefusal(process.env);
if (refusal) {
  process.stderr.write(`${refusal}\n`);
  process.exit(2);
}

const Key = z.string().refine((v) => Buffer.from(v, 'base64').length === 32, '32 bytes, base64');
const env = z
  .object({
    DATABASE_URL: z.url(),
    DEMO_SEED: z.coerce.number().int().min(0).default(DEMO_SEED),
    DEMO_LEADS: z.coerce.number().int().min(0).max(MAX_DEMO_LEADS).default(DEMO_LEADS),
    DEMO_PHONE_BLOCK: z.string().regex(PHONE_BLOCK).optional(),
    CORE_API_DATA_KEY: Key.optional(),
    CORE_API_HMAC_KEY: Key.optional(),
  })
  .refine((e) => !e.DEMO_PHONE_BLOCK || (e.CORE_API_DATA_KEY && e.CORE_API_HMAC_KEY), {
    message: 'demo leads are sealed as the CRM seals them: set CORE_API_DATA_KEY and _HMAC_KEY',
  })
  .parse(process.env);

const clock = systemClock;
const service = createServiceDb({ connectionString: env.DATABASE_URL, schema: DB_SCHEMA });
const db = service.db;
const settings = createCoreSettings({ db, clock });
const customise = createCoreCustomise({ db, clock, settings });
const system = { userId: 'system' };
const parts = demoSeedParts(parseEdition(process.env.PLATFORM_EDITION));
try {
  await settings.start();
  await customise.start();
  // Seeding writes categories only, which never call Pricing or Media (as seed-catalogue.ts).
  const catalogue = createCatalogueService({
    db,
    clock,
    ports: {
      gstRate: async () => undefined,
      publicImages: async () => [],
      productPhotos: async () => new Set(),
      adoptProductPhotos: async () => [],
      discardAdopted: async () => undefined,
      activeTrade: async () => true,
    },
  });
  const categories = parts.shop ? await seedCatalogue(catalogue, system) : 0;
  const taxRates = parts.shop
    ? await seedTaxRates(
        createPricingService({ db, clock, settings }),
        [{ code: settings.at(FREIGHT_SAC), rateBps: 1800 }],
        system,
        clock.now(),
      )
    : 0;
  const cities = await seedTestCities(db, clock.now());
  // Stage templates are Projects': none without it, or where it is cut (editions.md §4.2).
  const stageTemplates = parts.stageTemplates
    ? ((await PROJECTS.builder?.seedStageTemplates(customise)) ?? 0)
    : 0;
  const approvalPolicies = await seedApprovalPolicies(
    customise,
    APPROVAL_POLICY as ItemKind,
    APPROVAL_PROCESSES,
  );

  let leads = 0;
  if (env.DEMO_PHONE_BLOCK && env.CORE_API_DATA_KEY && env.CORE_API_HMAC_KEY) {
    const crm = crmServiceFor({
      db,
      clock,
      settings,
      video: mockVideoMeetings(`https://${DEMO_EMAIL_DOMAIN}`),
      crm: {
        dataKey: env.CORE_API_DATA_KEY,
        hmacKey: env.CORE_API_HMAC_KEY,
        conversations: {
          get: async () => {
            throw new Error('the demo seed reads no conversations');
          },
        },
      },
    });
    const made = demoLeads({
      seed: env.DEMO_SEED,
      count: env.DEMO_LEADS,
      phoneBlock: env.DEMO_PHONE_BLOCK,
    });
    for (const lead of made) {
      const { created } = await crm.ingest(lead, { type: 'system' });
      if (created) leads += 1;
    }
  }
  process.stdout.write(
    `${JSON.stringify({
      categories,
      taxRates,
      cities,
      stageTemplates,
      approvalPolicies,
      leads,
      phoneBlock: env.DEMO_PHONE_BLOCK ? 'set' : 'unset (no leads)',
    })}\n`,
  );
} finally {
  customise.stop();
  settings.stop();
  await service.close();
}
