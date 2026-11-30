// Supplier statements, performance and distribution over HTTP (docs/design/
// supplier-statements.md §4; plan TD-18). A supplier's owners read its account
// (`org:money:read`, as Seller Hub's payouts) and distribution; its members its figures and their
// evidence (`org:orders:read`), its managers ask corrections (`org:orders:manage`); a buying
// business reads a supplier's figures over its own orders only (`org:purchases:read`); Ops read a
// supplier's account and figures (`commerce:read`) and decide corrections (`commerce:manage`).
// Nothing here moves money, and no buyer's data is answered.
import { cityScopeOf } from '@platform/authz';
import { IsoDate, Paise, SignedPaise, type FastifyRequest, type ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { actorOf, Id, Reason, When } from './dto';
import { BookTotalsDto, bookTotalsOut } from './routes-supplier-credit';
import type { Insights } from './insights';
import type { PerformanceCorrection } from './schema-supplier-account';
import { BREAK_KINDS, type SupplierAccount, type SupplierStatement } from './supplier-account';
import { ENTRY_KINDS, type KindTotals } from './supplier-account-rules';
import type { SupplierDistribution } from './supplier-distribution';
import type { Performance, SupplierPerformance } from './supplier-performance';
import { CORRECTION_STATUSES, EXCLUSIONS, METRIC_KEYS } from './supplier-performance-rules';

const MONEY = { auth: { permission: 'org:money:read', orgScoped: true, kinds: ['user'] } } as const;
const SELLER_READ = { auth: { permission: 'org:orders:read', orgScoped: true } } as const;
const SELLER_MANAGE = {
  auth: { permission: 'org:orders:manage', orgScoped: true, kinds: ['user'] },
} as const;
const BUYER_READ = {
  auth: { permission: 'org:purchases:read', orgScoped: true, kinds: ['user'] },
} as const;
const READ = { auth: { permission: 'commerce:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'commerce:manage', kinds: ['staff'] } } as const;
const tags = ['marketplace'];

/**
 * A supplier's account, figures and corrections span every city it sells in and carry no city:
 * staff scoped to cities (cities.md C7) are refused them, as they are the automations' run log.
 */
function requireEveryCity(request: FastifyRequest): void {
  if (cityScopeOf(request.principal) !== null) {
    throw new AppError(
      'SUPPLIER_ACCOUNT_SCOPED',
      403,
      'A supplier’s account, figures and corrections cover every city: staff who work in every city read and decide them.',
    );
  }
}

const OrgParams = z.object({ orgId: Id('org') });
const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const StatementQuery = z.object({
  month: Month.optional(),
  from: IsoDate.optional(),
  to: IsoDate.optional(),
  locationId: Id('slo').optional(),
});
const FilterQuery = z.object({
  locationId: Id('slo').optional(),
  categoryId: Id('cat').optional(),
});

const Totals = z.object(
  Object.fromEntries(ENTRY_KINDS.map((k) => [k, SignedPaise])) as Record<
    (typeof ENTRY_KINDS)[number],
    typeof SignedPaise
  >,
);

export const SupplierStatementDto = z.object({
  orgId: z.string(),
  from: IsoDate,
  to: IsoDate,
  locationId: z.string().nullable(),
  /** What {Brand} kept for the supplier's orders when the period began. */
  openingPaise: SignedPaise,
  /** Each kind's signed total in the period: a sale adds, every other kind takes away. */
  totals: Totals,
  /** opening + every total. */
  closingPaise: SignedPaise,
  /** What the closing balance is made of; the three add up to it. */
  closing: z.object({
    heldPaise: SignedPaise,
    awaitingPayoutPaise: SignedPaise,
    unexplainedPaise: SignedPaise,
  }),
  /** What the supplier owes back for returns refunded after it was paid: shown, not deducted. */
  owedBack: z.object({
    openingPaise: Paise,
    raisedPaise: Paise,
    recoveredPaise: Paise,
    waivedPaise: Paise,
    closingPaise: Paise,
    deducted: z.literal(false),
  }),
  netPositionPaise: SignedPaise,
  byOrigin: z.array(
    z.object({
      locationId: z.string().nullable(),
      name: z.string().nullable(),
      openingPaise: SignedPaise,
      totals: Totals,
      closingPaise: SignedPaise,
    }),
  ),
  lines: z.array(
    z.object({
      id: z.string(),
      orderId: z.string(),
      locationId: z.string().nullable(),
      kind: z.enum(ENTRY_KINDS),
      amountPaise: SignedPaise,
      occurredAt: When,
      /** The record it comes from: a hold, a refund or a payout at Payments. */
      ref: z.string(),
    }),
  ),
  linesOmitted: z.number().int(),
  breaks: z.array(
    z.object({
      kind: z.enum(BREAK_KINDS),
      orderId: z.string(),
      amountPaise: SignedPaise.nullable(),
      code: z.string().nullable(),
      since: When.nullable(),
    }),
  ),
  /** The oldest reading among open orders: the account is complete up to it. */
  asOf: When.nullable(),
  unposted: z.number().int(),
  /**
   * supplier-credit.md §12 (CB5): what buyers owe the supplier on its credit, a book of its own
   * that is never added to the balance above; null for one pickup address or without credit.
   */
  credit: z
    .object({
      openingPaise: SignedPaise,
      totals: BookTotalsDto,
      closingPaise: SignedPaise,
      byBuyer: z.array(
        z.object({
          accountId: z.string(),
          buyerOrgId: z.string(),
          buyerName: z.string().nullable(),
          openingPaise: SignedPaise,
          totals: BookTotalsDto,
          closingPaise: SignedPaise,
        }),
      ),
    })
    .nullable(),
});

const MetricDto = z.object({
  key: z.enum(METRIC_KEYS),
  unit: z.enum(['share', 'hours']),
  counts: z.enum(['orders', 'units', 'disputes']),
  /** Basis points of the denominator, or tenths of an hour (a median); null without enough history. */
  value: z.number().int().nullable(),
  numerator: z.number().int(),
  denominator: z.number().int(),
  /** Orders counted. */
  sample: z.number().int(),
  insufficient: z.boolean(),
  exclusions: z.array(z.object({ reason: z.enum(EXCLUSIONS), orders: z.number().int() })),
  /** Orders counted whose correction waits for Ops. */
  disputed: z.number().int(),
});

export const PerformanceDto = z.object({
  sellerOrgId: z.string(),
  window: z.object({ from: IsoDate, to: IsoDate, days: z.number().int() }),
  minSample: z.number().int(),
  orders: z.number().int(),
  truncated: z.boolean(),
  metrics: z.array(MetricDto),
});

const EvidenceDto = z.object({
  metric: z.enum(METRIC_KEYS),
  page: z.number().int(),
  total: z.number().int(),
  rows: z.array(
    z.object({
      orderId: z.string(),
      excluded: z.enum(EXCLUSIONS).nullable(),
      numerator: z.number().int(),
      denominator: z.number().int(),
      hours: z.array(z.number()),
      disputed: z.boolean(),
      paidAt: When,
      locationId: z.string().nullable(),
      promisedDate: IsoDate.nullable(),
      deliveredAt: When.nullable(),
      confirmedAt: When.nullable(),
      cancelledBy: z.string().nullable(),
      ordered: z.number().int(),
      accepted: z.number().int(),
      short: z.number().int(),
      notShipped: z.number().int(),
      damaged: z.number().int(),
      rejected: z.number().int(),
      qualityReturned: z.number().int(),
      disputes: z.array(
        z.object({
          ref: z.string(),
          kind: z.string(),
          openedAt: When,
          resolvedAt: When.nullable(),
        }),
      ),
      match: z.string().nullable(),
    }),
  ),
});

const CorrectionDto = z.object({
  id: z.string(),
  sellerOrgId: z.string(),
  orderId: z.string(),
  metric: z.enum(METRIC_KEYS),
  reason: z.string(),
  status: z.enum(CORRECTION_STATUSES),
  requestedAt: When,
  decidedAt: When.nullable(),
  decisionNote: z.string().nullable(),
});
const CorrectionsDto = z.object({ corrections: z.array(CorrectionDto) });

const RollupDto = z.object({
  orders: z.number().int(),
  units: z.number().int(),
  cancelled: z.number().int(),
  returns: z.number().int(),
  returnedUnits: z.number().int(),
  grossPaise: Paise,
  cancelledPaise: Paise,
  refundedPaise: Paise,
});

export const DistributionDto = z.object({
  period: z.object({ from: IsoDate, to: IsoDate }),
  /** Seller analytics' totals of the period: the origins add up to them. */
  totals: RollupDto,
  byOrigin: z.array(
    z.object({ locationId: z.string().nullable(), name: z.string().nullable(), totals: RollupDto }),
  ),
  /** Distinct buyers of the period, and those who had bought from the supplier before. */
  buyers: z.object({ buyers: z.number().int(), repeat: z.number().int() }),
  discounts: z.object({
    sellerPaise: Paise,
    platformPaise: Paise,
    tierLines: z.number().int(),
    orders: z.number().int(),
  }),
  slowStock: z.object({
    days: z.number().int(),
    offers: z.number().int(),
    units: z.number().int(),
    valuePaise: Paise,
    listed: z.array(
      z.object({
        offerId: z.string(),
        variantId: z.string(),
        locationId: z.string().nullable(),
        units: z.number().int(),
        valuePaise: Paise,
      }),
    ),
  }),
});

const iso = (d: Date | null) => d?.toISOString() ?? null;

const totalsOut = (t: KindTotals) =>
  Object.fromEntries(ENTRY_KINDS.map((k) => [k, String(t[k])])) as z.infer<typeof Totals>;

export const statementOut = (s: SupplierStatement): z.infer<typeof SupplierStatementDto> => ({
  orgId: s.orgId,
  from: s.from,
  to: s.to,
  locationId: s.locationId,
  openingPaise: String(s.openingPaise),
  totals: totalsOut(s.totals),
  closingPaise: String(s.closingPaise),
  closing: {
    heldPaise: String(s.closing.heldPaise),
    awaitingPayoutPaise: String(s.closing.awaitingPayoutPaise),
    unexplainedPaise: String(s.closing.unexplainedPaise),
  },
  owedBack: {
    openingPaise: String(s.owedBack.openingPaise),
    raisedPaise: String(s.owedBack.raisedPaise),
    recoveredPaise: String(s.owedBack.recoveredPaise),
    waivedPaise: String(s.owedBack.waivedPaise),
    closingPaise: String(s.owedBack.closingPaise),
    deducted: false,
  },
  netPositionPaise: String(s.netPositionPaise),
  byOrigin: s.byOrigin.map((o) => ({
    locationId: o.locationId,
    name: o.name,
    openingPaise: String(o.openingPaise),
    totals: totalsOut(o.totals),
    closingPaise: String(o.closingPaise),
  })),
  lines: s.lines.map((l) => ({
    id: l.id,
    orderId: l.orderId,
    locationId: l.locationId,
    kind: l.kind,
    amountPaise: String(l.amountPaise),
    occurredAt: l.occurredAt.toISOString(),
    ref: l.ref,
  })),
  linesOmitted: s.linesOmitted,
  breaks: s.breaks.map((b) => ({
    kind: b.kind,
    orderId: b.orderId,
    amountPaise: b.amountPaise === null ? null : String(b.amountPaise),
    code: b.code,
    since: iso(b.since),
  })),
  asOf: iso(s.asOf),
  unposted: s.unposted,
  credit: s.credit
    ? {
        openingPaise: String(s.credit.openingPaise),
        totals: bookTotalsOut(s.credit.totals),
        closingPaise: String(s.credit.closingPaise),
        byBuyer: s.credit.byBuyer.map((b) => ({
          accountId: b.accountId,
          buyerOrgId: b.buyerOrgId,
          buyerName: b.buyerName,
          openingPaise: String(b.openingPaise),
          totals: bookTotalsOut(b.totals),
          closingPaise: String(b.closingPaise),
        })),
      }
    : null,
});

const performanceOut = (p: Performance): z.infer<typeof PerformanceDto> => ({
  sellerOrgId: p.sellerOrgId,
  window: p.window,
  minSample: p.minSample,
  orders: p.orders,
  truncated: p.truncated,
  metrics: p.metrics,
});

const correctionOut = (c: PerformanceCorrection): z.infer<typeof CorrectionDto> => ({
  id: c.id,
  sellerOrgId: c.sellerOrgId,
  orderId: c.orderId,
  metric: c.metric,
  reason: c.reason,
  status: c.status,
  requestedAt: c.requestedAt.toISOString(),
  decidedAt: iso(c.decidedAt),
  decisionNote: c.decisionNote,
});

const rollupOut = (r: {
  orders: number;
  units: number;
  cancelled: number;
  returns: number;
  returnedUnits: number;
  grossPaise: bigint;
  cancelledPaise: bigint;
  refundedPaise: bigint;
}): z.infer<typeof RollupDto> => ({
  orders: r.orders,
  units: r.units,
  cancelled: r.cancelled,
  returns: r.returns,
  returnedUnits: r.returnedUnits,
  grossPaise: String(r.grossPaise),
  cancelledPaise: String(r.cancelledPaise),
  refundedPaise: String(r.refundedPaise),
});

export function registerSupplierStatementRoutes(
  app: ZodApp,
  deps: {
    account: SupplierAccount;
    performance: SupplierPerformance;
    distribution: SupplierDistribution;
    insights: Pick<Insights, 'period'>;
  },
): void {
  const { account, performance, distribution, insights } = deps;

  app.get(
    '/v1/orgs/:orgId/supplier-account/statement',
    {
      config: MONEY,
      schema: {
        operationId: 'supplierAccountStatement',
        tags,
        params: OrgParams,
        querystring: StatementQuery,
        response: { 200: SupplierStatementDto },
      },
    },
    async (request) => {
      const { locationId, ...when } = request.query;
      return statementOut(
        await account.statementFor(request.params.orgId, account.period(when), locationId),
      );
    },
  );

  app.get(
    '/v1/orgs/:orgId/supplier-performance',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'supplierPerformance',
        tags,
        params: OrgParams,
        querystring: FilterQuery,
        response: { 200: PerformanceDto },
      },
    },
    async (request) =>
      performanceOut(await performance.forSupplier(request.params.orgId, request.query)),
  );

  app.get(
    '/v1/orgs/:orgId/supplier-performance/:metric/evidence',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'supplierPerformanceEvidence',
        tags,
        params: OrgParams.extend({ metric: z.enum(METRIC_KEYS) }),
        querystring: FilterQuery.extend({
          page: z.coerce.number().int().min(1).max(1000).optional(),
        }),
        response: { 200: EvidenceDto },
      },
    },
    async (request) => {
      const { metric, orgId } = request.params;
      const found = await performance.evidenceOf(orgId, metric, request.query);
      return {
        metric,
        page: found.page,
        total: found.total,
        rows: found.rows.map((r) => ({
          orderId: r.orderId,
          excluded: r.excluded,
          numerator: r.numerator,
          denominator: r.denominator,
          hours: [...r.hours],
          disputed: r.disputed,
          paidAt: r.paidAt.toISOString(),
          locationId: r.locationId,
          promisedDate: r.promisedDate,
          deliveredAt: iso(r.deliveredAt),
          confirmedAt: iso(r.confirmedAt),
          cancelledBy: r.cancelledBy,
          ordered: r.ordered,
          accepted: r.accepted,
          short: r.short,
          notShipped: r.notShipped,
          damaged: r.damaged,
          rejected: r.rejected,
          qualityReturned: r.qualityReturned,
          disputes: r.disputes.map((d) => ({
            ref: d.ref,
            kind: d.kind,
            openedAt: d.openedAt.toISOString(),
            resolvedAt: iso(d.resolvedAt),
          })),
          match: r.match,
        })),
      };
    },
  );

  app.get(
    '/v1/orgs/:orgId/supplier-performance/corrections',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'supplierPerformanceCorrections',
        tags,
        params: OrgParams,
        response: { 200: CorrectionsDto },
      },
    },
    async (request) => ({
      corrections: (await performance.corrections(request.params.orgId)).map(correctionOut),
    }),
  );

  app.post(
    '/v1/orgs/:orgId/supplier-performance/corrections',
    {
      config: SELLER_MANAGE,
      schema: {
        operationId: 'requestSupplierPerformanceCorrection',
        tags,
        params: OrgParams,
        body: z.object({ orderId: Id('mto'), metric: z.enum(METRIC_KEYS), reason: Reason }),
        response: { 200: CorrectionDto },
      },
    },
    async (request) =>
      correctionOut(
        await performance.requestCorrection(request.params.orgId, request.body, actorOf(request)),
      ),
  );

  app.get(
    '/v1/orgs/:orgId/suppliers/:sellerOrgId/performance',
    {
      config: BUYER_READ,
      schema: {
        operationId: 'orgSupplierPerformance',
        tags,
        params: OrgParams.extend({ sellerOrgId: Id('org') }),
        response: { 200: PerformanceDto },
      },
    },
    async (request) => {
      const view = await performance.forBuyer(request.params.orgId, request.params.sellerOrgId);
      // Off, or never bought there: absent either way.
      if (!view) throw new AppError('NOT_FOUND', 404, 'Nothing to show for this supplier.');
      return performanceOut(view);
    },
  );

  app.get(
    '/v1/orgs/:orgId/insights/distribution',
    {
      config: MONEY,
      schema: {
        operationId: 'sellerInsightDistribution',
        tags,
        params: OrgParams,
        querystring: z.object({ from: IsoDate.optional(), to: IsoDate.optional() }),
        response: { 200: DistributionDto },
      },
    },
    async (request) => {
      const d = await distribution.distribution(
        request.params.orgId,
        insights.period(request.query),
      );
      return {
        period: d.period,
        totals: rollupOut(d.totals),
        byOrigin: d.byOrigin.map((o) => ({
          locationId: o.locationId,
          name: o.name,
          totals: rollupOut(o.totals),
        })),
        buyers: d.buyers,
        discounts: {
          sellerPaise: String(d.discounts.sellerPaise),
          platformPaise: String(d.discounts.platformPaise),
          tierLines: d.discounts.tierLines,
          orders: d.discounts.orders,
        },
        slowStock: {
          days: d.slowStock.days,
          offers: d.slowStock.offers,
          units: d.slowStock.units,
          valuePaise: String(d.slowStock.valuePaise),
          listed: d.slowStock.listed.map((o) => ({ ...o, valuePaise: String(o.valuePaise) })),
        },
      };
    },
  );

  // Ops.
  app.get(
    '/admin/suppliers/:orgId/account/statement',
    {
      config: READ,
      schema: {
        operationId: 'adminSupplierAccountStatement',
        tags,
        params: OrgParams,
        querystring: StatementQuery,
        response: { 200: SupplierStatementDto },
      },
    },
    async (request) => {
      requireEveryCity(request);
      const { locationId, ...when } = request.query;
      return statementOut(
        await account.statement(request.params.orgId, account.period(when), locationId),
      );
    },
  );

  app.get(
    '/admin/suppliers/:orgId/performance',
    {
      config: READ,
      schema: {
        operationId: 'adminSupplierPerformance',
        tags,
        params: OrgParams,
        querystring: FilterQuery,
        response: { 200: PerformanceDto.extend({ corrections: z.array(CorrectionDto) }) },
      },
    },
    async (request) => {
      requireEveryCity(request);
      return {
        ...performanceOut(await performance.figures(request.params.orgId, request.query)),
        corrections: (await performance.corrections(request.params.orgId)).map(correctionOut),
      };
    },
  );

  app.get(
    '/admin/performance-corrections',
    {
      config: READ,
      schema: {
        operationId: 'adminPerformanceCorrections',
        tags,
        querystring: z.object({ status: z.enum(CORRECTION_STATUSES).optional() }),
        response: { 200: CorrectionsDto },
      },
    },
    async (request) => {
      requireEveryCity(request);
      return {
        corrections: (await performance.correctionsByStatus(request.query.status ?? 'open')).map(
          correctionOut,
        ),
      };
    },
  );

  app.post(
    '/admin/performance-corrections/:id/decision',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminDecidePerformanceCorrection',
        tags,
        params: z.object({ id: Id('pfc') }),
        body: z.object({ decision: z.enum(['accepted', 'rejected']), note: Reason }),
        response: { 200: CorrectionDto },
      },
    },
    async (request) => {
      requireEveryCity(request);
      return correctionOut(
        await performance.decideCorrection(request.params.id, request.body, actorOf(request)),
      );
    },
  );
}
