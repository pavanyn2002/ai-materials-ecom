// RFQs over HTTP (docs/design/rfqs.md §4): the buyer posts, follows and orders an RFQ; sellers see
// the RFQs they may bid on and their own bid only (R2); Ops see every RFQ with its bids and may
// cancel one. Posting and ordering carry an Idempotency-Key (ADR-0023).
//
// TD-03 (§10): an RFQ made from a BOQ is the BOQ owner's: a person's, or a business's, read by its
// members (`org:purchases:read`), cancelled by those who prepare its purchases and ordered for the
// business by one who places them (`org:purchases:place`, purchasing.md P5); anyone else is told
// it does not exist (404). Its lines
// carry their BOQ rows for the buyer, never for sellers.
import { requirePrincipal } from '@platform/authz';
import { idempotent, storedResult } from '@platform/db-kit';
import { IdempotencyHeaders, idempotencyKeyOf, IsoDate, Paise, type ZodApp } from '@platform/http';
import type { Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { z } from 'zod';
import type { Checkouts } from './checkouts';
import { actorOf, Id } from './dto';
import { PaymentDto, type MarketplaceViews } from './marketplace-dto';
import { ownerFor } from './boq-owners';
import type { BoqLineSource } from './boq-source-rules';
import type { BoqRfqs } from './rfq-boq';
import type { RfqComparison } from './rfq-comparison';
import { MAX_RFQ_LINES, RFQ_BID_STATUSES, RFQ_STATUSES } from './rfq-rules';
import { LINE_QUANTITY_CEILING } from './rules';
import type { PreparedRfq, Rfqs } from './rfqs';
import { registerRfqCompareRoutes } from './routes-rfq-compare';
import { withAccess } from './routes-boqs';
import type { Rfq, RfqBid, RfqLine } from './schema-rfqs';
import { placeFilterOf } from '../cities';
import type { SettingsReader } from '../settings';
import { registerPrivateQuoteRoutes } from './routes-private-quotes';
import type { SupplierLinks } from './supplier-links';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const ORG_READ = { auth: { permission: 'org:orders:read', orgScoped: true } } as const;
const ORG_BID = { auth: { permission: 'org:offers:manage', orgScoped: true } } as const;
const STAFF_READ = { auth: { permission: 'commerce:read', kinds: ['staff'] } } as const;
const STAFF_MANAGE = { auth: { permission: 'commerce:manage', kinds: ['staff'] } } as const;
const tags = ['rfqs'];

const When = z.iso.datetime();
const RfqParams = z.object({ id: Id('rfq') });
const OrgParams = z.object({ orgId: Id('org') });
const OrgRfqParams = OrgParams.extend({ id: Id('rfq') });

export const RfqBody = z.object({
  addressId: Id('adr'),
  wantedBy: IsoDate,
  note: z.string().trim().max(1000).optional(),
  lines: z
    .array(
      z.object({
        sku: z.string().trim().min(1).max(64).optional(),
        description: z.string().trim().min(3).max(300).optional(),
        categoryId: Id('cat').optional(),
        quantity: z.number().int().min(1).max(LINE_QUANTITY_CEILING),
        unit: z.string().trim().max(30).optional(),
      }),
    )
    .min(1)
    .max(MAX_RFQ_LINES),
});

const BidBody = z.object({
  validUntil: When,
  note: z.string().trim().max(1000).optional(),
  lines: z
    .array(
      z.object({
        lineNo: z.number().int().min(1).max(MAX_RFQ_LINES),
        offerId: Id('cpi'),
        /** Per unit, before GST. */
        unitPricePaise: z.string().regex(/^[1-9]\d{0,12}$/),
        deliveryBy: IsoDate,
      }),
    )
    .min(1)
    .max(MAX_RFQ_LINES),
});

const OrderBody = z.object({
  choices: z
    .array(
      z.object({
        lineNo: z.number().int().min(1),
        bidId: Id('rfb'),
        /** TD-03: the bid's `version` as compared; a bid changed since is 409 `BID_CHANGED`. */
        bidVersion: z.number().int().min(1).optional(),
      }),
    )
    .min(1)
    .max(MAX_RFQ_LINES),
  contact: z.object({
    name: z.string().trim().min(2).max(100),
    phone: z.string().regex(/^[6-9]\d{9}$/, 'a 10-digit mobile number'),
  }),
  floor: z.string().trim().max(100).optional(),
  note: z.string().trim().max(500).optional(),
  /** What the page showed the buyer to pay; another price is 409 `PRICE_CHANGED`. */
  expectedPayPaise: z
    .string()
    .regex(/^[1-9]\d{0,14}$/)
    .optional(),
});

const LineDto = z.object({
  lineNo: z.number().int(),
  variantId: z.string().nullable(),
  categoryId: z.string(),
  description: z.string(),
  quantity: z.number().int(),
  unit: z.string().nullable(),
});

const BidDto = z.object({
  id: z.string(),
  /** TD-03: changes with every change of the bid; ordering may name the version compared. */
  version: z.number().int(),
  sellerOrgId: z.string(),
  sellerName: z.string(),
  status: z.enum(RFQ_BID_STATUSES),
  validUntil: When,
  /** Past its validity: it cannot be accepted (R4). */
  expired: z.boolean(),
  note: z.string().nullable(),
  lines: z.array(
    z.object({
      lineNo: z.number().int(),
      offerId: z.string(),
      variantId: z.string(),
      unitPricePaise: Paise,
      /** The unit price times the line's quantity, before GST. */
      linePaise: Paise,
      deliveryBy: IsoDate,
    }),
  ),
  updatedAt: When,
});

const RfqBase = {
  id: z.string(),
  status: z.enum(RFQ_STATUSES),
  city: z.string(),
  pincode: z.string(),
  wantedBy: IsoDate,
  note: z.string().nullable(),
  closesAt: When,
  createdAt: When,
};

/** TD-03: a BOQ row a line asks for, in the line's selling unit (boq.md B8's shape). */
export const RfqSourceDto = z.object({
  boqId: z.string(),
  rowNo: z.number().int(),
  quantity: z.number().int(),
});

export const RfqDto = z.object({
  ...RfqBase,
  /** The checkout ordering it, once accepted. */
  checkoutId: z.string().nullable(),
  /** TD-03, purchasing.md P1, P2: the business that owns it and its site; null for a person's. */
  buyerOrgId: z.string().nullable(),
  procurementContextId: z.string().nullable(),
  /** The BOQ it was made from; null when typed in. */
  boqId: z.string().nullable(),
  /** TD-27: a private quotation's one supplier; null when open to every approved seller. */
  privateSellerOrgId: z.string().nullable(),
  /** Each line with the BOQ rows it asks for (none for a line typed in). */
  lines: z.array(LineDto.extend({ sources: z.array(RfqSourceDto) })),
  bids: z.array(BidDto),
});

/** A seller's view (R2): the site's city and pincode only, and its own bid. */
export const SellerRfqDto = z.object({
  ...RfqBase,
  /** Bids are taken now. */
  open: z.boolean(),
  /** TD-27: asked of this supplier alone, by a business it joined. */
  private: z.boolean(),
  lines: z.array(LineDto),
  bid: BidDto.nullable(),
});

export interface RfqRouteDeps {
  db: Db;
  clock: Clock;
  rfqs: Rfqs;
  boqRfqs: BoqRfqs;
  comparison: RfqComparison;
  checkouts: Checkouts;
  views: MarketplaceViews;
  names: (orgIds: readonly string[]) => Promise<Map<string, string>>;
  /** TD-27: a business's suppliers, asked for private quotations (routes-private-quotes.ts). */
  links?: SupplierLinks | undefined;
  settings?: SettingsReader | undefined;
}

export function registerRfqRoutes(app: ZodApp, deps: RfqRouteDeps): void {
  const { db, clock, rfqs, checkouts, views, names } = deps;
  const noSources = new Map<number, readonly BoqLineSource[]>();

  const lineOut = (l: RfqLine) => ({
    lineNo: l.lineNo,
    variantId: l.variantId,
    categoryId: l.categoryId,
    description: l.description,
    quantity: l.quantity,
    unit: l.unit,
  });
  const bidOut = (b: RfqBid, lines: readonly RfqLine[], nameOf: Map<string, string>) => {
    const quantityOf = new Map(lines.map((l) => [l.lineNo, l.quantity]));
    return {
      id: b.id,
      version: b.version,
      sellerOrgId: b.sellerOrgId,
      sellerName: nameOf.get(b.sellerOrgId) ?? 'A seller',
      status: b.status,
      validUntil: b.validUntil.toISOString(),
      expired: b.validUntil <= clock.now(),
      note: b.note,
      lines: b.lines.map((l) => ({
        ...l,
        linePaise: String(BigInt(l.unitPricePaise) * BigInt(quantityOf.get(l.lineNo) ?? 0)),
      })),
      updatedAt: b.updatedAt.toISOString(),
    };
  };
  const base = (r: Rfq) => ({
    id: r.id,
    status: r.status,
    city: r.city,
    pincode: r.pincode,
    wantedBy: r.wantedBy,
    note: r.note,
    closesAt: r.closesAt.toISOString(),
    createdAt: r.createdAt.toISOString(),
  });
  const viewOut = (
    {
      rfq,
      lines,
      bids,
      sources,
    }: {
      rfq: Rfq;
      lines: RfqLine[];
      bids: RfqBid[];
      sources: ReadonlyMap<number, readonly BoqLineSource[]>;
    },
    nameOf: Map<string, string>,
  ): z.infer<typeof RfqDto> => ({
    ...base(rfq),
    checkoutId: rfq.checkoutId,
    buyerOrgId: rfq.buyerOrgId,
    procurementContextId: rfq.procurementContextId,
    boqId: rfq.boqId,
    privateSellerOrgId: rfq.privateSellerOrgId,
    lines: lines.map((l) => ({ ...lineOut(l), sources: [...(sources.get(l.lineNo) ?? [])] })),
    bids: bids.map((b) => bidOut(b, lines, nameOf)),
  });
  /** A new RFQ as written in the transaction still open: from what was prepared, no bids yet. */
  const newRfqOut = (rfq: Rfq, prepared: PreparedRfq): z.infer<typeof RfqDto> =>
    viewOut(
      {
        rfq,
        lines: prepared.lines.map((l) => ({ ...l, rfqId: rfq.id })),
        bids: [],
        sources: prepared.sources ?? noSources,
      },
      new Map(),
    );
  async function rfqOut(rfq: Rfq): Promise<z.infer<typeof RfqDto>> {
    const seen = await rfqs.view(rfq);
    return viewOut(seen, await names(seen.bids.map((b) => b.sellerOrgId)));
  }
  /** A page of RFQs: their lines, bids and sellers' names read once. */
  async function listOut(list: readonly Rfq[]) {
    const seen = await rfqs.viewMany(list);
    const nameOf = await names(seen.flatMap((s) => s.bids.map((b) => b.sellerOrgId)));
    return seen.map((s) => ({ ...viewOut(s, nameOf), customerId: s.rfq.customerId }));
  }
  async function sellerOut(
    orgId: string,
    seen: { rfq: Rfq; lines: RfqLine[]; bid: RfqBid | null },
  ): Promise<z.infer<typeof SellerRfqDto>> {
    const nameOf = seen.bid ? await names([orgId]) : new Map<string, string>();
    return {
      ...base(seen.rfq),
      open: seen.rfq.status === 'open' && seen.rfq.closesAt > clock.now(),
      private: seen.rfq.privateSellerOrgId !== null,
      lines: seen.lines.map(lineOut),
      bid: seen.bid ? bidOut(seen.bid, seen.lines, nameOf) : null,
    };
  }

  // The buyer.
  app.post(
    '/v1/rfqs',
    {
      config: USER,
      schema: {
        operationId: 'postRfq',
        tags,
        headers: IdempotencyHeaders,
        /** R1: 422 `RFQ_INVALID`, `SKU_UNKNOWN`. */
        body: RfqBody,
        response: { 201: RfqDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const scope = `postRfq:${actor.id}`;
      const key = idempotencyKeyOf(request);
      const replayed = await storedResult<z.infer<typeof RfqDto>>(db, {
        scope,
        key,
        request: request.body,
      });
      if (replayed) return reply.code(201).send(replayed.body);
      const prepared = await rfqs.prepare(actor.id, request.body);
      const result = await idempotent(
        db,
        { scope, key, request: request.body, clock },
        async (tx) => {
          const rfq = await rfqs.commit(tx, prepared, actor);
          return {
            status: 201,
            body: newRfqOut(rfq, prepared),
          };
        },
      );
      return reply.code(201).send(result.body);
    },
  );

  app.get(
    '/v1/rfqs',
    {
      config: USER,
      schema: {
        operationId: 'myRfqs',
        tags,
        /**
         * TD-03: with `orgId` the business's RFQs, for its members while it is the session's
         * active organisation (403 otherwise); without, the buyer's own.
         */
        querystring: z.object({ orgId: Id('org').optional() }),
        response: { 200: z.object({ rfqs: z.array(RfqDto) }) },
      },
    },
    async (request) =>
      withAccess(request, async (access) => ({
        rfqs: (
          await listOut(await rfqs.listFor(ownerFor(access, request.query.orgId, 'read')))
        ).map(({ customerId: _customerId, ...rfq }) => rfq),
      })),
  );

  app.get(
    '/v1/rfqs/:id',
    {
      config: USER,
      schema: { operationId: 'myRfq', tags, params: RfqParams, response: { 200: RfqDto } },
    },
    async (request) =>
      withAccess(request, async (access) =>
        rfqOut(await rfqs.ofAccess(access, request.params.id, 'read')),
      ),
  );

  app.post(
    '/v1/rfqs/:id/cancel',
    {
      config: USER,
      schema: { operationId: 'cancelMyRfq', tags, params: RfqParams, response: { 200: RfqDto } },
    },
    async (request) =>
      withAccess(request, async (access) =>
        rfqOut(await rfqs.cancel(request.params.id, actorOf(request), access)),
      ),
  );

  app.post(
    '/v1/rfqs/:id/checkout',
    {
      config: USER,
      schema: {
        operationId: 'orderRfq',
        tags,
        params: RfqParams,
        headers: IdempotencyHeaders,
        /**
         * R4–R6: 409 `BID_EXPIRED`, `BID_WITHDRAWN`, `BID_CHANGED`, `RFQ_NOT_OPEN`,
         * `PRICE_CHANGED`. TD-03, TD-04: a business's RFQ is ordered for the business by a
         * member who places its purchases (403 otherwise), verified for trade buying (422
         * `BUYER_NOT_VERIFIED`).
         */
        body: OrderBody,
        response: { 201: PaymentDto },
      },
    },
    async (request, reply) =>
      withAccess(request, async (access) => {
        const actor = actorOf(request);
        const scope = `orderRfq:${actor.id}:${request.params.id}`;
        const key = idempotencyKeyOf(request);
        const replayed = await storedResult<z.infer<typeof PaymentDto>>(db, {
          scope,
          key,
          request: request.body,
        });
        if (replayed) return reply.code(201).send(replayed.body);
        const place = requirePrincipal(request).permissions.includes('org:purchases:place');
        const prepared = await rfqs.prepareCheckout(
          { access, place },
          request.params.id,
          request.body,
          actor,
        );
        try {
          const result = await idempotent(
            db,
            { scope, key, request: request.body, clock },
            async (tx) => {
              const { checkout, orders } = await rfqs.commitCheckout(tx, prepared, actor);
              return {
                status: 201,
                body: {
                  checkout: await views.checkoutOut(checkout, orders),
                  intentId: prepared.checkout.intent.intentId,
                  expiresAt: prepared.checkout.intent.expiresAt.toISOString(),
                  payment: prepared.checkout.intent.checkout,
                },
              };
            },
          );
          if (result.replayed) await checkouts.abandon(prepared.checkout);
          return reply.code(201).send(result.body);
        } catch (error) {
          await checkouts.abandon(prepared.checkout);
          throw error;
        }
      }),
  );

  // TD-03: an RFQ from a BOQ, its bids compared row by row, and a combination's landed cost.
  registerRfqCompareRoutes(app, { ...deps, newRfqOut, rfqDto: RfqDto });
  // TD-27: a private quotation asked of one supplier the business joined.
  if (deps.links && deps.settings) {
    registerPrivateQuoteRoutes(app, {
      db,
      clock,
      rfqs,
      links: deps.links,
      settings: deps.settings,
      newRfqOut,
      rfqDto: RfqDto,
      rfqBody: RfqBody,
    });
  }

  // Sellers (Seller Hub).
  app.get(
    '/v1/orgs/:orgId/rfqs',
    {
      config: ORG_READ,
      schema: {
        operationId: 'sellerRfqs',
        tags,
        params: OrgParams,
        response: { 200: z.object({ rfqs: z.array(SellerRfqDto) }) },
      },
    },
    async (request) => {
      const { orgId } = request.params;
      const seen = await rfqs.inbox(orgId);
      return { rfqs: await Promise.all(seen.map((s) => sellerOut(orgId, s))) };
    },
  );

  app.get(
    '/v1/orgs/:orgId/rfqs/:id',
    {
      config: ORG_READ,
      schema: {
        operationId: 'sellerRfq',
        tags,
        params: OrgRfqParams,
        response: { 200: SellerRfqDto },
      },
    },
    async (request) => {
      const { orgId, id } = request.params;
      return sellerOut(orgId, await rfqs.forSeller(orgId, id));
    },
  );

  app.put(
    '/v1/orgs/:orgId/rfqs/:id/bid',
    {
      config: ORG_BID,
      schema: {
        operationId: 'bidOnRfq',
        tags,
        params: OrgRfqParams,
        /** R3, R4: 422 `BID_INVALID` with each line's `problem`; 409 `RFQ_NOT_OPEN`. */
        body: BidBody,
        response: { 200: SellerRfqDto },
      },
    },
    async (request) => {
      const { orgId, id } = request.params;
      const { validUntil, note, lines } = request.body;
      await rfqs.bid(
        orgId,
        id,
        {
          validUntil: new Date(validUntil),
          note,
          lines: lines.map((l) => ({ ...l, unitPricePaise: BigInt(l.unitPricePaise) })),
        },
        actorOf(request),
      );
      return sellerOut(orgId, await rfqs.forSeller(orgId, id));
    },
  );

  app.post(
    '/v1/orgs/:orgId/rfqs/:id/bid/withdraw',
    {
      config: ORG_BID,
      schema: {
        operationId: 'withdrawRfqBid',
        tags,
        params: OrgRfqParams,
        response: { 200: SellerRfqDto },
      },
    },
    async (request) => {
      const { orgId, id } = request.params;
      await rfqs.withdraw(orgId, id, actorOf(request));
      return sellerOut(orgId, await rfqs.forSeller(orgId, id));
    },
  );

  // Ops.
  const OpsRfqDto = RfqDto.extend({ customerId: z.string() });
  app.get(
    '/admin/rfqs',
    {
      config: STAFF_READ,
      schema: {
        operationId: 'listRfqs',
        tags,
        querystring: z.object({ status: z.enum(RFQ_STATUSES).optional() }),
        response: { 200: z.object({ rfqs: z.array(OpsRfqDto) }) },
      },
    },
    async (request) => ({
      rfqs: await listOut(await rfqs.listForOps(request.query.status, placeFilterOf(request))),
    }),
  );

  app.get(
    '/admin/rfqs/:id',
    {
      config: STAFF_READ,
      schema: { operationId: 'getRfq', tags, params: RfqParams, response: { 200: OpsRfqDto } },
    },
    async (request) => {
      const rfq = await rfqs.get(request.params.id);
      return { ...(await rfqOut(rfq)), customerId: rfq.customerId };
    },
  );

  app.post(
    '/admin/rfqs/:id/cancel',
    {
      config: STAFF_MANAGE,
      schema: { operationId: 'cancelRfq', tags, params: RfqParams, response: { 200: RfqDto } },
    },
    async (request) => rfqOut(await rfqs.cancel(request.params.id, actorOf(request))),
  );
}
