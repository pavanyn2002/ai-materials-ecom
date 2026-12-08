// `pnpm seed:demo` (docs/design/adaptability.md §10.4, R3-39; on staging the image's one-off
// task `node dist/seed-demo.js`): staging's synthetic data. Refuses production
// (seed-demo-data.ts). Every step is idempotent, so a rerun changes nothing:
// - a default commission (10%) where none is set, so releases and splits can be priced;
// - the starting catalogue and freight's GST rate (as `seed:catalogue`, with Materials), the test
//   cities with fake GSTINs (as `seed:cities`), today's stage templates as items (as `seed:stages`,
//   with Projects) and approval policies as drafts (as `seed:approvals`): the edition's own data
//   only (`PLATFORM_EDITION`, editions.md §2.2);
// - with Projects, three starter services (tiling, painting, plumbing) under seeded trades, each
//   with its SAC rate at 18% and two work items, so a customer can ask for a service at once;
//   no vendor and no person, and no staff calendar (it names a staff user, whom Identity makes);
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
import { createCatalogueService, seedCatalogue, seedServices } from './modules/catalogue';
import { seedApprovalPolicies, type ItemKind } from './modules/customise';
import { isActiveTrade } from './modules/network';
import {
  createPricingService,
  FREIGHT_SAC,
  seedDefaultCommission,
  seedTaxRates,
} from './modules/pricing';
import { PROJECTS } from './editions/load';
import {
  createSchedulingService,
  mockVideoMeetings,
  seedConsultCalendar,
} from './modules/scheduling';
import {
  DEMO_COMMISSION_BPS,
  DEMO_EMAIL_DOMAIN,
  DEMO_LEADS,
  DEMO_SEED,
  DEMO_SERVICES,
  demoLeads,
  demoSeedParts,
  demoServiceTaxRates,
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
    /** A member of staff (Identity's user id) who takes the demo's consultation calls (FI-18). */
    DEMO_STAFF_USER_ID: z
      .string()
      .regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/)
      .optional(),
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
  const pricing = createPricingService({ db, clock, settings });
  // Categories never call Pricing or Media (as seed-catalogue.ts); a service's checks do read
  // its trade and its SAC rate, so those two ports are the real ones, as the API wires them.
  const catalogue = createCatalogueService({
    db,
    clock,
    ports: {
      gstRate: pricing.hsnRate,
      publicImages: async () => [],
      productPhotos: async () => new Set(),
      adoptProductPhotos: async () => [],
      discardAdopted: async () => undefined,
      activeTrade: (code) => isActiveTrade(db, code),
    },
  });
  const categories = parts.shop ? await seedCatalogue(catalogue, system) : 0;
  // Freight's SAC with the shop; the starter services' SAC codes with Projects, before the
  // services themselves, which are refused without a rate (SAC_RATE_MISSING).
  const taxRates = await seedTaxRates(
    pricing,
    [
      ...(parts.shop ? [{ code: settings.at(FREIGHT_SAC), rateBps: 1800 }] : []),
      ...(parts.services ? demoServiceTaxRates() : []),
    ],
    system,
    clock.now(),
  );
  const services = parts.services
    ? await seedServices(catalogue.services, DEMO_SERVICES, system)
    : 0;
  // Releases, splits and a milestone's completion all price the platform's commission: with no
  // rule at all they stop (PRICING_RULE_MISSING), so the demo starts with a default.
  const commission = await seedDefaultCommission(pricing, DEMO_COMMISSION_BPS, system);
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

  // Consultations are booked on a member of staff's calendar; core-api cannot know who the
  // install's staff are, so the calendar is made only where the caller names one.
  const consultCalendar = env.DEMO_STAFF_USER_ID
    ? await seedConsultCalendar(
        createSchedulingService({
          db,
          clock,
          video: mockVideoMeetings(`https://${DEMO_EMAIL_DOMAIN}`),
        }).calendars,
        env.DEMO_STAFF_USER_ID,
        { type: 'system' },
      )
    : false;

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
      services,
      commission,
      cities,
      stageTemplates,
      approvalPolicies,
      consultCalendar,
      leads,
      phoneBlock: env.DEMO_PHONE_BLOCK ? 'set' : 'unset (no leads)',
    })}\n`,
  );
} finally {
  customise.stop();
  settings.stop();
  await service.close();
}
