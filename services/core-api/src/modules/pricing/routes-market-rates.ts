// Market-rate guidance routes (docs/design/market-rates.md §4): Ops read every band with its
// sample and ask for a refresh; an admin keeps the settings; a vendor reads the shown bands for a
// city's work items beside its quote lines. No route names a vendor or returns one contract's rate.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { z } from 'zod';
import { MarketRateSettingsInput } from './market-rate-rules';
import { publicBand, shownToCustomers } from './price-band-rules';
import type { MarketRateRow, MarketRateRun } from './market-rate-schema';
import type { MarketRates, RefreshSummary } from './market-rates';
import { settingsActorOf } from '../settings';

const READ = { auth: { permission: 'pricing:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'pricing:manage', kinds: ['staff'] } } as const;
const REFRESH = { auth: { permission: 'pricing:market_rates:refresh', kinds: ['staff'] } } as const;
const VENDOR = { auth: { permission: 'org:templates:read', orgScoped: true } } as const;
const tags = ['pricing'];

const City = z.string().trim().min(2).max(80);
const When = z.iso.datetime();
const WorkItemId = z.string().regex(/^wki_[0-9A-HJKMNP-TV-Z]{26}$/);

const SettingsDto = MarketRateSettingsInput.extend({
  /** True while no admin has changed them: the defaults are in force. */
  isDefault: z.boolean(),
});
const RunDto = z.object({
  refreshedAt: When.nullable(),
  trigger: z.enum(['nightly', 'manual']).nullable(),
  /** Signed contracts the last refresh read. */
  contracts: z.number().int(),
  bandsShown: z.number().int(),
  bandsWithheld: z.number().int(),
  /** A refresh holds the lease now. */
  running: z.boolean(),
});
const OpsBandDto = z.object({
  cityKey: z.string(),
  cityName: z.string(),
  workItemId: z.string(),
  unit: z.string(),
  /** The sample: signed contracts and the distinct vendors among them. */
  contracts: z.number().int(),
  vendors: z.number().int(),
  status: z.enum(['shown', 'withheld']),
  withheldReason: z.enum(['too_few_contracts', 'too_few_vendors', 'vendor_dominates']).nullable(),
  p25Paise: z.string().nullable(),
  p50Paise: z.string().nullable(),
  p75Paise: z.string().nullable(),
});
const VendorBandDto = z.object({
  workItemId: z.string(),
  unit: z.string(),
  cityName: z.string(),
  p25Paise: z.string(),
  p50Paise: z.string(),
  p75Paise: z.string(),
  /** TP-02 (fair-price-band.md F5): the sample as a floor from fixed steps, never the count. */
  contractsAtLeast: z.number().int(),
  businessesAtLeast: z.number().int(),
  /** F1, F7: customers comparing quotes see this band beside the vendor's line. */
  shownToCustomers: z.boolean(),
});
const SummaryDto = z.object({
  refreshedAt: When,
  trigger: z.enum(['nightly', 'manual']),
  contracts: z.number().int(),
  bandsShown: z.number().int(),
  bandsWithheld: z.number().int(),
});

const paise = (v: bigint | null) => (v === null ? null : v.toString());

const runOut = (run: MarketRateRun | null, now: Date): z.infer<typeof RunDto> => ({
  refreshedAt: run?.refreshedAt?.toISOString() ?? null,
  trigger: run?.trigger ?? null,
  contracts: run?.contracts ?? 0,
  bandsShown: run?.bandsShown ?? 0,
  bandsWithheld: run?.bandsWithheld ?? 0,
  running: run?.leaseUntil != null && run.leaseUntil > now,
});

const opsBandOut = (b: MarketRateRow): z.infer<typeof OpsBandDto> => ({
  cityKey: b.cityKey,
  cityName: b.cityName,
  workItemId: b.workItemId,
  unit: b.unit,
  contracts: b.contracts,
  vendors: b.vendors,
  status: b.status,
  withheldReason: b.withheldReason,
  p25Paise: paise(b.p25Paise),
  p50Paise: paise(b.p50Paise),
  p75Paise: paise(b.p75Paise),
});

const summaryOut = (s: RefreshSummary): z.infer<typeof SummaryDto> => ({
  refreshedAt: s.refreshedAt.toISOString(),
  trigger: s.trigger,
  contracts: s.contracts,
  bandsShown: s.bandsShown,
  bandsWithheld: s.bandsWithheld,
});

const actorOf = (request: FastifyRequest) => ({
  userId: (requirePrincipal(request) as { userId: string }).userId,
  requestId: request.id,
});

export function registerMarketRateRoutes(app: ZodApp, rates: MarketRates): void {
  app.get(
    '/admin/pricing/market-rates',
    {
      config: READ,
      schema: {
        operationId: 'listMarketRates',
        tags,
        querystring: z.object({ city: City.optional() }),
        response: {
          200: z.object({
            settings: SettingsDto,
            /** What each setting is until an admin changes it. */
            defaults: MarketRateSettingsInput,
            run: RunDto,
            cities: z.array(
              z.object({
                cityKey: z.string(),
                cityName: z.string(),
                shown: z.number().int(),
                withheld: z.number().int(),
              }),
            ),
            bands: z.array(OpsBandDto),
          }),
        },
      },
    },
    async (request) => {
      const [view, run, cities, bands] = await Promise.all([
        rates.settingsView(),
        rates.run(),
        rates.cities(),
        rates.bands(request.query.city),
      ]);
      return {
        settings: view.settings,
        defaults: view.defaults,
        run: runOut(run, rates.now()),
        cities,
        bands: bands.map(opsBandOut),
      };
    },
  );

  app.put(
    '/admin/pricing/market-rates/settings',
    {
      config: MANAGE,
      schema: {
        operationId: 'setMarketRateSettings',
        tags,
        body: MarketRateSettingsInput,
        response: { 200: SettingsDto },
      },
    },
    async (request) => rates.setSettings(request.body, settingsActorOf(request)),
  );

  app.post(
    '/admin/pricing/market-rates/refresh',
    {
      config: REFRESH,
      schema: {
        operationId: 'refreshMarketRates',
        tags,
        response: { 200: SummaryDto },
      },
    },
    async (request) => summaryOut(await rates.refreshNow(actorOf(request))),
  );

  app.get(
    '/v1/orgs/:orgId/market-rates',
    {
      config: VENDOR,
      schema: {
        operationId: 'orgMarketRates',
        tags,
        params: z.object({ orgId: z.string().regex(/^org_[0-9A-HJKMNP-TV-Z]{26}$/) }),
        querystring: z.object({
          city: City,
          workItemIds: z
            .string()
            .transform((v) => v.split(','))
            .pipe(z.array(WorkItemId).min(1).max(100)),
        }),
        response: {
          200: z.object({
            /** When the bands were last computed; null before the first refresh. */
            refreshedAt: When.nullable(),
            /** How far back a signed contract counts (K4), for the band's explanation. */
            lookbackDays: z.number().int(),
            /** K1: only bands with the minimum sample; a work item without one is absent. */
            bands: z.array(VendorBandDto),
          }),
        },
      },
    },
    async (request) => {
      const { city, workItemIds } = request.query;
      const [run, bands, floor] = await Promise.all([
        rates.run(),
        rates.shown(city, workItemIds),
        rates.settings(),
      ]);
      const customers = rates.customerFloor();
      return {
        refreshedAt: run?.refreshedAt?.toISOString() ?? null,
        lookbackDays: floor.lookbackDays,
        bands: bands.flatMap((b) => {
          if (b.p25Paise === null || b.p50Paise === null || b.p75Paise === null) return [];
          // K1: rounded for vendors; exact only in Ops.
          const shown = publicBand({
            ...b,
            p25Paise: b.p25Paise,
            p50Paise: b.p50Paise,
            p75Paise: b.p75Paise,
          });
          return [
            {
              workItemId: shown.workItemId,
              unit: shown.unit,
              cityName: shown.cityName,
              p25Paise: shown.p25Paise.toString(),
              p50Paise: shown.p50Paise.toString(),
              p75Paise: shown.p75Paise.toString(),
              contractsAtLeast: shown.contractsAtLeast,
              businessesAtLeast: shown.businessesAtLeast,
              shownToCustomers: customers.enabled && shownToCustomers(b, customers.minContracts),
            },
          ];
        }),
      };
    },
  );
}
