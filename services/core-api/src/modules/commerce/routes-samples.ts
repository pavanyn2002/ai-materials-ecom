// Samples' routes (docs/design/samples.md §4): the seller's sample offer per offer (Seller Hub:
// its price, stock and next-day promise), and the storefront's samples of a variant, read without
// signing in. The sample box in the cart is the cart's (routes-marketplace.ts).
import { Paise, type ZodApp } from '@platform/http';
import type { Clock } from '@platform/kernel';
import { z } from 'zod';
import { actorOf, Id } from './dto';
import { withGst } from './offer-rules';
import type { CommercePorts } from './ports';
import type { SettingsReader } from '../settings';
import { SAMPLE_MAX_STOCK, SAMPLE_OFFER_STATUSES, SAMPLE_UNIT } from './sample-rules';
import type { Samples } from './samples';
import { SAMPLES_PER_ORDER } from './settings';
import type { SampleOffer } from './schema-samples';

const ORG_READ = { auth: { permission: 'org:orders:read', orgScoped: true } } as const;
const ORG_OFFERS = { auth: { permission: 'org:offers:manage', orgScoped: true } } as const;
/** As the buy box's storefront read (offers.md §4). */
const PUBLIC = { auth: { public: true }, rateLimit: { max: 240, timeWindow: '1 minute' } } as const;
const tags = ['samples'];

const OrgParams = z.object({ orgId: Id('org') });

export const SampleOfferDto = z.object({
  id: z.string(),
  offerId: z.string(),
  variantId: z.string(),
  /** Per sample, excluding GST. */
  pricePaise: Paise,
  stock: z.number().int(),
  /** Next working day in the launch city (S4). */
  nextDay: z.boolean(),
  status: z.enum(SAMPLE_OFFER_STATUSES),
  updatedAt: z.iso.datetime(),
});

const sampleOfferOut = (s: SampleOffer): z.infer<typeof SampleOfferDto> => ({
  id: s.id,
  offerId: s.offerId,
  variantId: s.variantId,
  pricePaise: String(s.pricePaise),
  stock: s.stock,
  nextDay: s.nextDay,
  status: s.status,
  updatedAt: s.updatedAt.toISOString(),
});

const SampleBody = z.object({
  /** Per sample, excluding GST: a paisa to ₹5,000. */
  pricePaise: z.string().regex(/^[1-9]\d{0,6}$/, 'paise'),
  stock: z.number().int().min(0).max(SAMPLE_MAX_STOCK),
  nextDay: z.boolean(),
  /** False pauses the samples; the box refuses them until resumed. */
  active: z.boolean(),
});

const PublicSamplesDto = z.object({
  variantId: z.string(),
  /** At most this many samples in one order (D22). */
  maxPerOrder: z.number().int(),
  /** Cheapest first; empty when no seller offers a sample there now. */
  samples: z.array(
    z.object({
      offerId: z.string(),
      sellerOrgId: z.string(),
      sellerName: z.string(),
      /** Per sample, excluding GST; with `gstRateBps` the storefront shows it with GST. */
      pricePaise: Paise,
      gstRateBps: z.number().int().nullable(),
      /** Per sample with GST, as checkout prices it (R2-73); null without a GST rate. */
      priceWithGstPaise: Paise.nullable(),
      nextDay: z.boolean(),
    }),
  ),
});

export function registerSampleRoutes(
  app: ZodApp,
  deps: { samples: Samples; ports: CommercePorts; clock: Clock; settings: SettingsReader },
): void {
  const { samples, ports, clock, settings } = deps;

  app.get(
    '/v1/orgs/:orgId/samples',
    {
      config: ORG_READ,
      schema: {
        operationId: 'sellerSamples',
        tags,
        params: OrgParams,
        response: { 200: z.object({ samples: z.array(SampleOfferDto) }) },
      },
    },
    async (request) => ({
      samples: (await samples.listForSeller(request.params.orgId)).map(sampleOfferOut),
    }),
  );

  app.put(
    '/v1/orgs/:orgId/offers/:offerId/sample',
    {
      config: ORG_OFFERS,
      schema: {
        operationId: 'saveSellerSample',
        tags,
        params: OrgParams.extend({ offerId: Id('cpi') }),
        body: SampleBody,
        response: { 200: SampleOfferDto },
      },
    },
    async (request) =>
      sampleOfferOut(
        await samples.save(
          request.params.orgId,
          request.params.offerId,
          { ...request.body, pricePaise: BigInt(request.body.pricePaise) },
          actorOf(request),
        ),
      ),
  );

  app.get(
    '/v1/commerce/variants/:variantId/samples',
    {
      config: PUBLIC,
      schema: {
        operationId: 'getVariantSamples',
        tags,
        params: z.object({ variantId: Id('var') }),
        querystring: z.object({ city: z.string().trim().min(2).max(100).optional() }),
        response: { 200: PublicSamplesDto },
      },
    },
    async (request) => {
      const { variantId } = request.params;
      const found = await samples.forVariant(variantId, request.query.city ?? null);
      const [variant] = found.length > 0 ? await ports.variants([variantId]) : [];
      const [names, rate] = await Promise.all([
        ports.names([...new Set(found.map((s) => s.sellerOrgId))]),
        variant ? ports.gstRateBps(variant.hsn, clock.now()) : Promise.resolve(undefined),
      ]);
      // R3-16: the levies on a sample's HSN in its unit; its price shown includes them.
      const levies =
        variant && ports.levyCharges
          ? ((await ports.levyCharges(variant.hsn, SAMPLE_UNIT, clock.now())) ?? null)
          : undefined;
      return {
        variantId,
        maxPerOrder: settings.at(SAMPLES_PER_ORDER),
        samples: found.map((s) => ({
          offerId: s.sample.offerId,
          sellerOrgId: s.sellerOrgId,
          sellerName: names.get(s.sellerOrgId) ?? 'A seller',
          pricePaise: String(s.sample.pricePaise),
          gstRateBps: rate ?? null,
          priceWithGstPaise:
            withGst(
              s.sample.pricePaise,
              rate ?? null,
              1,
              levies,
              SAMPLE_UNIT,
            )?.totalPaise.toString() ?? null,
          nextDay: s.sample.nextDay,
        })),
      };
    },
  );
}
