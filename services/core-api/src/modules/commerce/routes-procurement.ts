// Vendor procurement over HTTP (docs/design/procurement.md §4): the contracted vendor's owners see
// what can be bought for a job at their trade tier, price it, buy it (R1-13's checkout, bought for
// the vendor's business, carrying the project), and see each project's purchases and spend. A
// purchase may be paid from the business's credit line (working-capital-credit.md WC4).
import { idempotent, storedResult } from '@platform/db-kit';
import {
  IdempotencyHeaders,
  idempotencyKeyOf,
  IsoDate,
  Paise,
  SignedPaise,
  type ZodApp,
} from '@platform/http';
import type { Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { z } from 'zod';
import { MILESTONE_STATUSES } from '@platform/contracts/statuses';
import { actorOf, Id } from './dto';
import { CartDto, CheckoutDto, PaymentDto, type MarketplaceViews } from './marketplace-dto';
import type { Checkouts } from './checkouts';
import type { Procurement, Spend } from './procurement';
import { memberOrgIds, ownerOrgIds } from './routes-marketplace';
import { MAX_CART_LINES } from './checkout-rules';
import { LINE_QUANTITY_CEILING } from './rules';

/** Owners only, as money is (pro-app.md Q3). */
const READ = {
  auth: { permission: 'org:money:read', kinds: ['user'], orgScoped: true },
} as const;
const MANAGE = {
  auth: { permission: 'org:money:manage', kinds: ['user'], orgScoped: true },
} as const;
const tags = ['procurement'];

const OrgParams = z.object({ orgId: Id('org') });
const JobParams = OrgParams.extend({ projectId: Id('prj') });

const OrderBody = z.object({
  lines: z
    .array(
      z.object({
        listItemId: Id('mli'),
        quantity: z.number().int().min(1).max(LINE_QUANTITY_CEILING),
        /** Another seller's offer of the line's variant; the buy box's for the site by default. */
        offerId: Id('cpi').optional(),
      }),
    )
    .min(1)
    .max(MAX_CART_LINES),
  /** The goods are wanted by this milestone's start (Q3). */
  milestoneId: Id('pms'),
});

const PlaceBody = OrderBody.extend({
  /** Who takes the goods at the site; the carrier calls this number (V2). */
  contact: z.object({
    name: z.string().trim().min(2).max(100),
    phone: z.string().regex(/^[6-9]\d{9}$/, 'a 10-digit mobile number'),
  }),
  floor: z.string().trim().max(100).optional(),
  note: z.string().trim().max(500).optional(),
  /**
   * WC4, TC3: `trade_credit` has the business's lender pay it from the business's credit line
   * (a contractor's working capital or a trade credit line); the owner pays it otherwise.
   */
  payWith: z.enum(['checkout', 'trade_credit']).optional(),
});

const SpendDto = z.object({
  paidPaise: Paise,
  refundedPaise: Paise,
  netPaise: SignedPaise,
  purchases: z.number().int(),
  /** FG-23 (O-V1): outside orders for the project's site, marked as outside. */
  outsideInvoicedPaise: SignedPaise,
  outsidePaidPaise: Paise,
  outsideOrders: z.number().int(),
});

const spendOut = (s: Spend): z.infer<typeof SpendDto> => ({
  paidPaise: String(s.paidPaise),
  refundedPaise: String(s.refundedPaise),
  netPaise: String(s.netPaise),
  purchases: s.purchases,
  outsideInvoicedPaise: String(s.outsideInvoicedPaise),
  outsidePaidPaise: String(s.outsidePaidPaise),
  outsideOrders: s.outsideOrders,
});

const OptionsDto = z.object({
  /** The vendor buying as its business (trade-accounts.md T1). */
  buyer: z.object({
    legalName: z.string(),
    gstin: z.string().nullable(),
    tier: z.string().nullable(),
  }),
  site: z.object({ city: z.string(), pincode: z.string() }),
  lines: z.array(
    z.object({
      listItemId: z.string(),
      variantId: z.string(),
      sku: z.string().nullable(),
      title: z.string().nullable(),
      productSlug: z.string().nullable(),
      /** On the list, ordered so far by anyone (V3), and what is still to order. */
      quantity: z.number().int(),
      ordered: z.number().int(),
      remaining: z.number().int(),
      /** The buy box's offer for the site, at the vendor's tier; null when none is on sale there. */
      offer: z
        .object({
          offerId: z.string(),
          sellerOrgId: z.string(),
          unit: z.string(),
          unitPricePaise: Paise,
          tierDiscountBps: z.number().int(),
          /** One unit at the tier, before GST. */
          tradeUnitPaise: Paise,
          gstRateBps: z.number().int().nullable(),
          leadDays: z.number().int(),
        })
        .nullable(),
    }),
  ),
  /** The milestones whose work is still to come, each with the date its goods are wanted by. */
  milestones: z.array(
    z.object({
      id: z.string(),
      position: z.number().int(),
      title: z.string(),
      dueOn: IsoDate,
      status: z.enum(MILESTONE_STATUSES),
      wantedBy: IsoDate,
    }),
  ),
});

export interface ProcurementRouteDeps {
  db: Db;
  clock: Clock;
  procurement: Procurement;
  checkouts: Checkouts;
  views: MarketplaceViews;
}

export function registerProcurementRoutes(app: ZodApp, deps: ProcurementRouteDeps): void {
  const { db, clock, procurement, checkouts, views } = deps;
  const base = '/v1/orgs/:orgId/projects/:projectId';

  app.get(
    `${base}/procurement`,
    {
      config: READ,
      schema: {
        operationId: 'jobProcurement',
        tags,
        params: JobParams,
        response: { 200: OptionsDto },
      },
    },
    async (request) => {
      const { orgId, projectId } = request.params;
      const { buyer, site, lines, milestones } = await procurement.options(orgId, projectId);
      return {
        buyer: { legalName: buyer.legalName, gstin: buyer.gstin, tier: buyer.tier },
        site: { city: site.city, pincode: site.pincode },
        lines: lines.map(({ item, variant, remaining, ordered, offer }) => ({
          listItemId: item.id,
          variantId: item.variantId,
          sku: variant?.sku ?? null,
          title: variant?.title ?? null,
          productSlug: variant?.productSlug ?? null,
          quantity: item.quantity,
          ordered,
          remaining,
          offer: offer
            ? {
                offerId: offer.offerId,
                sellerOrgId: offer.sellerOrgId,
                unit: offer.unit,
                unitPricePaise: String(offer.pricePaise),
                tierDiscountBps: offer.tierDiscountBps,
                tradeUnitPaise: String(offer.tradeUnitPaise),
                gstRateBps: offer.gstRateBps,
                leadDays: offer.leadDays,
              }
            : null,
        })),
        milestones: milestones.map((m) => ({
          id: m.id,
          position: m.position,
          title: m.title,
          dueOn: m.dueOn,
          status: m.status,
          wantedBy: m.wantedBy,
        })),
      };
    },
  );

  app.post(
    `${base}/procurement/preview`,
    {
      config: MANAGE,
      schema: {
        operationId: 'previewJobPurchase',
        tags,
        params: JobParams,
        body: OrderBody,
        response: {
          200: z.object({
            cart: CartDto,
            wantedBy: IsoDate,
            /** The offer each list line was priced with: send it back to buy what was checked. */
            lines: z.array(z.object({ listItemId: z.string(), offerId: z.string() })),
          }),
        },
      },
    },
    async (request) => {
      const { orgId, projectId } = request.params;
      const { cart, wantedBy, lines } = await procurement.preview(orgId, projectId, request.body);
      return {
        cart: await views.cartOut(cart),
        wantedBy,
        lines: lines.map((l) => ({ listItemId: l.listItemId!, offerId: l.offerId })),
      };
    },
  );

  app.post(
    `${base}/procurement/orders`,
    {
      config: MANAGE,
      schema: {
        operationId: 'placeJobPurchase',
        tags,
        params: JobParams,
        headers: IdempotencyHeaders,
        body: PlaceBody,
        response: { 201: PaymentDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const { orgId, projectId } = request.params;
      const scope = `placeJobPurchase:${actor.id}:${projectId}`;
      const key = idempotencyKeyOf(request);
      const replayed = await storedResult<z.infer<typeof PaymentDto>>(db, {
        scope,
        key,
        request: request.body,
      });
      if (replayed) return reply.code(201).send(replayed.body);
      const { contact, floor, note, payWith, ...order } = request.body;
      const prepared = await procurement.prepare(
        orgId,
        projectId,
        {
          ...order,
          delivery: {
            contactName: contact.name,
            contactPhone: contact.phone,
            floor: floor || null,
            note: note || null,
          },
          payWith,
          ownerOrgIds: ownerOrgIds(request),
          memberOrgIds: memberOrgIds(request),
        },
        actor,
      );
      try {
        const result = await idempotent(
          db,
          { scope, key, request: request.body, clock },
          async (tx) => {
            const { checkout, orders } = await checkouts.commit(tx, prepared, actor);
            return {
              status: 201,
              body: {
                checkout: await views.checkoutOut(checkout, orders),
                intentId: prepared.intent.intentId,
                expiresAt: prepared.intent.expiresAt.toISOString(),
                payment: prepared.intent.checkout,
              },
            };
          },
        );
        // A duplicate request replays the first purchase: its own holds are let go.
        if (result.replayed) await checkouts.abandon(prepared);
        // A purchase paid from the line: its lender is asked to pay its account (TC4).
        else await checkouts.requestCredit(prepared);
        return reply.code(201).send(result.body);
      } catch (error) {
        await checkouts.abandon(prepared);
        throw error;
      }
    },
  );

  app.get(
    `${base}/purchases`,
    {
      config: READ,
      schema: {
        operationId: 'jobPurchases',
        tags,
        params: JobParams,
        response: { 200: z.object({ purchases: z.array(CheckoutDto), spend: SpendDto }) },
      },
    },
    async (request) => {
      const { orgId, projectId } = request.params;
      const { rows, orders, spend } = await procurement.purchases(orgId, projectId);
      return {
        purchases: await Promise.all(
          rows.map((c) =>
            views.checkoutOut(
              c,
              orders.filter((o) => o.checkoutId === c.id),
            ),
          ),
        ),
        spend: spendOut(spend),
      };
    },
  );

  app.get(
    '/v1/orgs/:orgId/purchases',
    {
      config: READ,
      schema: {
        operationId: 'purchasesByProject',
        tags,
        params: OrgParams,
        response: {
          200: z.object({
            byProject: z.array(SpendDto.extend({ projectId: z.string() })),
          }),
        },
      },
    },
    async (request) => ({
      byProject: (await procurement.spendByProject(request.params.orgId)).map((s) => ({
        projectId: s.projectId,
        ...spendOut(s),
      })),
    }),
  );
}
