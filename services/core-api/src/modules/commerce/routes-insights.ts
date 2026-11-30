// Seller analytics over HTTP (docs/design/seller-analytics.md §4): the storefront's server reports
// what shoppers were shown (service only, A3), and a seller reads its period: counts for members
// and owners, money for owners (A1, A2).
import { IsoDate, Paise, SignedPaise, type ZodApp } from '@platform/http';
import { z } from 'zod';
import { Id } from './dto';
import type { Insights } from './insights';
import { LINE_QUANTITY_CEILING } from './rules';

const SIGNALS = { auth: { permission: 'storefront:signals', kinds: ['service'] } } as const;
const COUNTS = { auth: { permission: 'org:orders:read', orgScoped: true } } as const;
const MONEY = { auth: { permission: 'org:money:read', orgScoped: true } } as const;
const tags = ['insights'];

/** One report's most signals, and the most products a listing page shows. */
const MAX_SIGNALS = 20;
const MAX_LISTED = 60;

const Signal = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('listed'),
    productIds: z.array(Id('prd')).min(1).max(MAX_LISTED),
    /** Search results rather than a category or collection page. */
    search: z.boolean(),
  }),
  z.object({
    kind: z.literal('viewed'),
    variantId: Id('var'),
    quantity: z.number().int().min(1).max(LINE_QUANTITY_CEILING),
    city: z.string().trim().min(2).max(60),
    /** The offer the page showed first for the visitor's place; null when none. */
    shownOfferId: Id('cpi').nullable(),
  }),
  z.object({
    kind: z.literal('carted'),
    variantId: Id('var'),
    offerId: Id('cpi'),
    quantity: z.number().int().min(1).max(LINE_QUANTITY_CEILING),
  }),
]);

const OrgParams = z.object({ orgId: Id('org') });
const PeriodQuery = z.object({ from: IsoDate.optional(), to: IsoDate.optional() });
const Period = z.object({ from: IsoDate, to: IsoDate });
const Bps = z.number().int().nullable();

const Counts = {
  orders: z.number().int(),
  units: z.number().int(),
  cancelled: z.number().int(),
  returns: z.number().int(),
  returnedUnits: z.number().int(),
};

const OverviewDto = z.object({
  period: Period,
  totals: z.object({
    listed: z.number().int(),
    searched: z.number().int(),
    viewed: z.number().int(),
    shown: z.number().int(),
    carted: z.number().int(),
    cartedUnits: z.number().int(),
    ...Counts,
    stockoutViews: z.number().int(),
    refusedShoppers: z.number().int(),
    refusedUnits: z.number().int(),
    /** Orders over views where the seller's offer was shown first (Q3). */
    conversionBps: Bps,
  }),
  days: z.array(
    z.object({
      day: IsoDate,
      viewed: z.number().int(),
      shown: z.number().int(),
      carted: z.number().int(),
      orders: z.number().int(),
      units: z.number().int(),
    }),
  ),
  products: z.array(
    z.object({
      productId: z.string(),
      title: z.string().nullable(),
      listed: z.number().int(),
      searched: z.number().int(),
      viewed: z.number().int(),
      shown: z.number().int(),
      carted: z.number().int(),
      cartedUnits: z.number().int(),
      stockoutViews: z.number().int(),
      ...Counts,
      conversionBps: Bps,
    }),
  ),
  areas: z.array(
    z.object({
      stateCode: z.string(),
      city: z.string(),
      orders: z.number().int(),
      units: z.number().int(),
    }),
  ),
  fulfilment: z.object({
    /** Accepted, or cancelled for want of acceptance: the base of accepted on time. */
    acceptDue: z.number().int(),
    accepted: z.number().int(),
    acceptedOnTime: z.number().int(),
    acceptedOnTimeBps: Bps,
    delivered: z.number().int(),
    deliveredPromised: z.number().int(),
    deliveredOnTime: z.number().int(),
    deliveredOnTimeBps: Bps,
    cancelledUnaccepted: z.number().int(),
    cancelledBySeller: z.number().int(),
    cancelledByCustomer: z.number().int(),
  }),
  lostSales: z.array(
    z.object({
      offerId: z.string(),
      productId: z.string().nullable(),
      title: z.string().nullable(),
      sku: z.string().nullable(),
      city: z.string().nullable(),
      stockoutViews: z.number().int(),
      refusedShoppers: z.number().int(),
      refusedUnits: z.number().int(),
      /** Null when the offer does not track stock. */
      availableNow: z.number().int().nullable(),
    }),
  ),
  prices: z.array(
    z.object({
      offerId: z.string(),
      productId: z.string().nullable(),
      title: z.string().nullable(),
      sku: z.string().nullable(),
      city: z.string(),
      /** Before GST, as offers hold it. */
      pricePaise: Paise,
      lowestOtherPaise: Paise.nullable(),
      otherSellers: z.number().int(),
      cheapest: z.boolean(),
      /** How far above (positive) or below the lowest other price. */
      gapBps: z.number().int().nullable(),
    }),
  ),
});

const SalesDto = z.object({
  period: Period,
  totals: z.object({
    grossPaise: Paise,
    cancelledPaise: Paise,
    refundedPaise: Paise,
    netPaise: SignedPaise,
    /** Units refused for want of stock at today's price before GST (Q5). */
    lostPaise: Paise,
  }),
  days: z.array(z.object({ day: IsoDate, grossPaise: Paise, netPaise: SignedPaise })),
  products: z.array(
    z.object({
      productId: z.string(),
      title: z.string().nullable(),
      grossPaise: Paise,
      netPaise: SignedPaise,
    }),
  ),
  areas: z.array(z.object({ stateCode: z.string(), city: z.string(), grossPaise: Paise })),
});

export function registerInsightRoutes(app: ZodApp, deps: { insights: Insights }): void {
  const { insights } = deps;

  app.post(
    '/internal/storefront/signals',
    {
      config: SIGNALS,
      schema: {
        operationId: 'recordStorefrontSignals',
        tags,
        body: z.object({ signals: z.array(Signal).min(1).max(MAX_SIGNALS) }),
        response: { 202: z.object({ counted: z.number().int() }) },
      },
    },
    async (request, reply) => {
      const counted = await insights.record(request.body.signals);
      return reply.code(202).send({ counted });
    },
  );

  app.get(
    '/v1/orgs/:orgId/insights',
    {
      config: COUNTS,
      schema: {
        operationId: 'sellerInsights',
        tags,
        params: OrgParams,
        querystring: PeriodQuery,
        response: { 200: OverviewDto },
      },
    },
    async (request) => insights.overview(request.params.orgId, insights.period(request.query)),
  );

  app.get(
    '/v1/orgs/:orgId/insights/sales',
    {
      config: MONEY,
      schema: {
        operationId: 'sellerInsightSales',
        tags,
        params: OrgParams,
        querystring: PeriodQuery,
        response: { 200: SalesDto },
      },
    },
    async (request) => insights.sales(request.params.orgId, insights.period(request.query)),
  );
}
