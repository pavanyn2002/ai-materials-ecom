// A business's site stock over HTTP (docs/design/site-inventory.md §4; plan TD-26). Its
// members read it (`org:purchases:read`); its owners and custodians keep it (`org:stock:keep`,
// within the sites the business lets each keep); its owners name the custodians. Every keeping
// write carries an `Idempotency-Key`. Another business's site, line or transfer looks absent.
import { requirePrincipal } from '@platform/authz';
import {
  IdempotencyHeaders,
  idempotencyKeyOf,
  type FastifyRequest,
  type ZodApp,
} from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import { PRICE_UNITS } from './rules';
import { actorOf, Id, Reason, When } from './dto';
import type { SiteStockMovement, SiteStockTransfer } from './schema-site-stock';
import type { Keeper, SiteStockKeeping } from './site-stock';
import type { SiteStockReads } from './site-stock-reads';
import {
  BUCKETS,
  KEEP_KINDS,
  MAX_CREW,
  MAX_NOTE,
  MAX_QUANTITY,
  MAX_TRANSFER_LINES,
  MOVEMENT_KINDS,
  TRANSFER_STATUSES,
  WASTE_REASONS,
} from './site-stock-rules';
import { CORRECTIONS_BY, CUSTODIAN_SCOPE, SITE_STOCK_WRITES } from './site-stock-settings';

const ORG_READ = {
  auth: { permission: 'org:purchases:read', kinds: ['user'], orgScoped: true },
} as const;
const ORG_KEEP = {
  auth: { permission: 'org:stock:keep', kinds: ['user'], orgScoped: true },
} as const;
const ORG_APPROVE = {
  auth: { permission: 'org:purchases:approve', kinds: ['user'], orgScoped: true },
} as const;
const tags = ['site-stock'];

const OrgParams = z.object({ orgId: Id('org') });
const SiteParams = OrgParams.extend({ contextId: Id('pcx') });
const MovementParams = SiteParams.extend({ movementId: Id('ssm') });
const TransferParams = OrgParams.extend({ transferId: Id('sst') });

const Qty = z.number().int().min(1).max(MAX_QUANTITY);
const Note = z.string().trim().max(MAX_NOTE);

const KeepBody = z.object({
  kind: z.enum(KEEP_KINDS),
  balanceId: Id('ssb'),
  quantity: Qty.nullish(),
  /** S7: what the store holds, counted. */
  counted: z.number().int().min(0).max(MAX_QUANTITY).nullish(),
  /** S7, review 2: what the store showed when it was counted; a count of another figure is stale. */
  expected: z.number().int().min(0).max(MAX_QUANTITY).nullish(),
  /** S5: the issue a use, unused return or waste settles. */
  issueId: Id('ssm').nullish(),
  crew: z.string().trim().max(MAX_CREW).nullish(),
  workPackage: z.string().trim().max(MAX_CREW).nullish(),
  reason: z.enum(WASTE_REASONS).nullish(),
  note: Note.nullish(),
  /** S9: when it happened at the site (a draft sent later says when). */
  occurredAt: When,
});
const ReversalBody = z.object({ reason: Reason });
/** FG-23 (off-platform-purchases.md O-R3): what the site held before the ledger knew it. */
const OpeningBody = z.object({
  variantId: Id('var').nullish(),
  description: z.string().trim().min(1).max(300),
  unit: z.enum(PRICE_UNITS),
  lot: z.string().trim().max(60).nullish(),
  quantity: Qty,
  reason: Reason,
  occurredAt: When,
});
const TransferBody = z.object({
  toContextId: Id('pcx'),
  lines: z
    .array(z.object({ balanceId: Id('ssb'), quantity: Qty }))
    .min(1)
    .max(MAX_TRANSFER_LINES),
  note: Note.nullish(),
});
const TransferReceiptBody = z.object({
  /** What arrived of each line, in the transfer's order. */
  received: z.array(z.number().int().min(0).max(MAX_QUANTITY)).min(1).max(MAX_TRANSFER_LINES),
  note: Note.nullish(),
});
const CustodiansBody = z.object({ userIds: z.array(Id('usr')).max(50) });
const SurplusQuery = z.object({
  /** Comma-separated variant ids; none: every variant. */
  variantIds: z.string().max(2000).optional(),
  exceptContextId: Id('pcx').optional(),
});
const MovementsQuery = z.object({ balanceId: Id('ssb').optional() });

const iso = (d: Date | null) => d?.toISOString() ?? null;

const BalanceDto = z.object({
  id: z.string(),
  variantId: z.string(),
  unit: z.string(),
  lot: z.string(),
  name: z.string(),
  available: z.number().int(),
  issued: z.number().int(),
  inTransit: z.number().int(),
  consumed: z.number().int(),
  wasted: z.number().int(),
  returned: z.number().int(),
  lost: z.number().int(),
  received: z.number().int(),
  adjusted: z.number().int(),
  transferredIn: z.number().int(),
  transferredOut: z.number().int(),
  updatedAt: When,
});
const MovementDto = z.object({
  id: z.string(),
  balanceId: z.string(),
  kind: z.enum(MOVEMENT_KINDS),
  fromBucket: z.enum(BUCKETS),
  toBucket: z.enum(BUCKETS),
  quantity: z.number().int(),
  orderId: z.string().nullable(),
  /** FG-23: the outside order whose receipt fed it. */
  outsidePoId: z.string().nullable(),
  lineNo: z.number().int().nullable(),
  issueId: z.string().nullable(),
  transferId: z.string().nullable(),
  reversesId: z.string().nullable(),
  crew: z.string().nullable(),
  workPackage: z.string().nullable(),
  reason: z.enum(WASTE_REASONS).nullable(),
  note: z.string().nullable(),
  expected: z.number().int().nullable(),
  counted: z.number().int().nullable(),
  occurredAt: When,
  recordedBy: z.string(),
  recordedAt: When,
});
const MovementListDto = z.object({
  movements: z.array(MovementDto.extend({ reversed: z.boolean() })),
});
const TransferDto = z.object({
  id: z.string(),
  fromContextId: z.string(),
  toContextId: z.string(),
  status: z.enum(TRANSFER_STATUSES),
  lines: z.array(
    z.object({
      balanceId: z.string(),
      variantId: z.string(),
      unit: z.string(),
      lot: z.string(),
      name: z.string(),
      sent: z.number().int(),
      received: z.number().int().nullable(),
    }),
  ),
  note: z.string().nullable(),
  discrepancyNote: z.string().nullable(),
  dispatchedAt: When,
  receivedAt: When.nullable(),
  cancelledAt: When.nullable(),
});
const SiteDto = z.object({ id: z.string(), name: z.string(), status: z.enum(['open', 'closed']) });
const SiteStockDto = z.object({
  site: SiteDto,
  balances: z.array(BalanceDto),
  /** S2: still held for inspection by TD-10 at this site, per variant and unit: not available. */
  held: z.array(z.object({ variantId: z.string(), unit: z.string(), quantity: z.number().int() })),
  issues: z.array(
    z.object({
      id: z.string(),
      balanceId: z.string(),
      crew: z.string(),
      workPackage: z.string().nullable(),
      quantity: z.number().int(),
      outstanding: z.number().int(),
      occurredAt: When,
    }),
  ),
  transfers: z.array(TransferDto),
  custodians: z.array(z.string()),
  /** What the viewer may do here (S11, S7, S8). */
  mayKeep: z.boolean(),
  mayCorrect: z.boolean(),
  mayNameCustodians: z.boolean(),
  custodianScope: z.enum(['any_site', 'assigned']),
  correctionsBy: z.enum(['custodians', 'owners']),
});
const SitesDto = z.object({
  sites: z.array(
    SiteDto.extend({
      lines: z.number().int(),
      available: z.number().int(),
      issued: z.number().int(),
      inTransit: z.number().int(),
      transfersIn: z.number().int(),
      transfersOut: z.number().int(),
    }),
  ),
  mayKeep: z.boolean(),
});
const SurplusDto = z.object({
  surplus: z.array(
    z.object({
      variantId: z.string(),
      unit: z.string(),
      name: z.string(),
      available: z.number().int(),
      sites: z.array(
        z.object({
          contextId: z.string(),
          name: z.string(),
          status: z.string().describe("The site's state: open or closed"),
          available: z.number().int(),
        }),
      ),
    }),
  ),
});

const movementOut = (x: SiteStockMovement) => ({
  id: x.id,
  balanceId: x.balanceId,
  kind: x.kind,
  fromBucket: x.fromBucket,
  toBucket: x.toBucket,
  quantity: x.quantity,
  orderId: x.orderId,
  outsidePoId: x.outsidePoId,
  lineNo: x.lineNo,
  issueId: x.issueId,
  transferId: x.transferId,
  reversesId: x.reversesId,
  crew: x.crew,
  workPackage: x.workPackage,
  reason: x.reason,
  note: x.note,
  expected: x.expected,
  counted: x.counted,
  occurredAt: x.occurredAt.toISOString(),
  recordedBy: x.recordedBy,
  recordedAt: x.recordedAt.toISOString(),
});
const transferOut = (t: SiteStockTransfer) => ({
  id: t.id,
  fromContextId: t.fromContextId,
  toContextId: t.toContextId,
  status: t.status,
  lines: t.lines,
  note: t.note,
  discrepancyNote: t.discrepancyNote,
  dispatchedAt: t.dispatchedAt.toISOString(),
  receivedAt: iso(t.receivedAt),
  cancelledAt: iso(t.cancelledAt),
});

const keyOf = (request: FastifyRequest) => {
  const key = idempotencyKeyOf(request);
  if (!key) {
    throw new AppError(
      'IDEMPOTENCY_KEY_REQUIRED',
      422,
      'Send an Idempotency-Key header: a retry must not move the goods twice.',
    );
  }
  return key;
};

/** Who keeps: the member, whether their role approves purchases, and whether it keeps stock. */
function keeperOf(request: FastifyRequest): Keeper & { keep: boolean } {
  const principal = requirePrincipal(request);
  return {
    actor: actorOf(request),
    owner: principal.permissions.includes('org:purchases:approve'),
    keep: principal.permissions.includes('org:stock:keep'),
  };
}

export function registerSiteStockRoutes(
  app: ZodApp,
  deps: { keeping: SiteStockKeeping; reads: SiteStockReads; settings: SettingsReader },
): void {
  const { keeping, reads, settings } = deps;
  /** A person's site stock changes an hour, in force at the request. */
  const rateLimit = {
    max: () => settings.at(SITE_STOCK_WRITES),
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `site-stock:${principal.userId}` : request.ip;
    },
  };

  async function siteView(orgId: string, contextId: string, request: FastifyRequest) {
    const site = await keeping.siteOf(orgId, contextId);
    const who = keeperOf(request);
    const [balances, held, issues, transfers, custodians, keeps] = await Promise.all([
      reads.balances(contextId),
      reads.heldAt(orgId, contextId),
      reads.openIssues(contextId),
      reads.transfersAt(contextId),
      keeping.custodiansOf(contextId),
      keeping.keeps(orgId, contextId, who),
    ]);
    return {
      site: { id: site.id, name: site.name, status: site.status },
      balances: balances.map((x) => ({
        id: x.id,
        variantId: x.variantId,
        unit: x.unit,
        lot: x.lot,
        name: x.name,
        available: x.available,
        issued: x.issued,
        inTransit: x.inTransit,
        consumed: x.consumed,
        wasted: x.wasted,
        returned: x.returned,
        lost: x.lost,
        received: x.received,
        adjusted: x.adjusted,
        transferredIn: x.transferredIn,
        transferredOut: x.transferredOut,
        updatedAt: x.updatedAt.toISOString(),
      })),
      held: [...held.entries()].map(([key, quantity]) => {
        const [variantId, unit] = key.split('|') as [string, string];
        return { variantId, unit, quantity };
      }),
      issues: issues.map((i) => ({
        id: i.id,
        balanceId: i.balanceId,
        crew: i.crew,
        workPackage: i.workPackage,
        quantity: i.quantity,
        outstanding: i.outstanding,
        occurredAt: i.occurredAt.toISOString(),
      })),
      transfers: transfers.map(transferOut),
      custodians,
      mayKeep: who.keep && keeps,
      mayCorrect: who.keep && keeps && keeping.corrects(orgId, who),
      mayNameCustodians: who.owner,
      custodianScope: settings.at(CUSTODIAN_SCOPE, undefined, `party:${orgId}`),
      correctionsBy: settings.at(CORRECTIONS_BY, undefined, `party:${orgId}`),
    };
  }

  app.get(
    '/v1/orgs/:orgId/site-stock',
    {
      config: ORG_READ,
      schema: {
        operationId: 'orgSiteStock',
        tags,
        params: OrgParams,
        response: { 200: SitesDto },
      },
    },
    async (request) => {
      const rows = await reads.sites(request.params.orgId);
      return {
        sites: rows.map((r) => ({
          id: r.context.id,
          name: r.context.name,
          status: r.context.status,
          lines: r.lines,
          available: r.available,
          issued: r.issued,
          inTransit: r.inTransit,
          transfersIn: r.transfersIn,
          transfersOut: r.transfersOut,
        })),
        mayKeep: keeperOf(request).keep,
      };
    },
  );

  app.get(
    '/v1/orgs/:orgId/site-stock-surplus',
    {
      config: ORG_READ,
      schema: {
        operationId: 'orgSiteStockSurplus',
        tags,
        params: OrgParams,
        querystring: SurplusQuery,
        response: { 200: SurplusDto },
      },
    },
    async (request) => {
      const variantIds = (request.query.variantIds ?? '')
        .split(',')
        .map((v) => v.trim())
        .filter((v) => /^var_[0-9A-HJKMNP-TV-Z]{26}$/.test(v));
      const surplus = await reads.surplus(request.params.orgId, {
        variantIds,
        exceptContextId: request.query.exceptContextId,
      });
      return { surplus };
    },
  );

  app.get(
    '/v1/orgs/:orgId/site-stock/:contextId',
    {
      config: ORG_READ,
      schema: {
        operationId: 'orgSiteStockAtSite',
        tags,
        params: SiteParams,
        response: { 200: SiteStockDto },
      },
    },
    async (request) => siteView(request.params.orgId, request.params.contextId, request),
  );

  app.get(
    '/v1/orgs/:orgId/site-stock/:contextId/movements',
    {
      config: ORG_READ,
      schema: {
        operationId: 'orgSiteStockMovements',
        tags,
        params: SiteParams,
        querystring: MovementsQuery,
        response: { 200: MovementListDto },
      },
    },
    async (request) => {
      const { orgId, contextId } = request.params;
      await keeping.siteOf(orgId, contextId);
      const rows = await reads.movements(contextId, request.query.balanceId);
      return { movements: rows.map((x) => ({ ...movementOut(x), reversed: x.reversed })) };
    },
  );

  app.post(
    '/v1/orgs/:orgId/site-stock/:contextId/movements',
    {
      config: { ...ORG_KEEP, rateLimit },
      schema: {
        operationId: 'keepOrgSiteStock',
        tags,
        params: SiteParams,
        headers: IdempotencyHeaders,
        /**
         * 409 `SITE_STOCK_IN_USE`, `ISSUE_SHORT`, `COUNT_STALE`, `IDEMPOTENCY_MISMATCH`; 422 `STOCK_MOVE_INVALID`,
         * `ISSUE_REQUIRED`, `OCCURRED_AT_INVALID`, `IDEMPOTENCY_KEY_REQUIRED`; 403
         * `NOT_CUSTODIAN`, `OWNERS_CORRECT`.
         */
        body: KeepBody,
        response: { 200: z.object({ movement: MovementDto.nullable() }) },
      },
    },
    async (request) => {
      const { orgId, contextId } = request.params;
      const movement = await keeping.keep(
        orgId,
        contextId,
        request.body,
        keyOf(request),
        keeperOf(request),
      );
      return { movement: movement ? movementOut(movement) : null };
    },
  );

  app.post(
    '/v1/orgs/:orgId/site-stock/:contextId/opening',
    {
      config: { ...ORG_KEEP, rateLimit },
      schema: {
        operationId: 'openOrgSiteStock',
        tags,
        params: SiteParams,
        headers: IdempotencyHeaders,
        /**
         * FG-23 (O-R3). 409 `OPENING_EXISTS`, `IDEMPOTENCY_MISMATCH`; 422 `STOCK_MOVE_INVALID`,
         * `OCCURRED_AT_INVALID`, `IDEMPOTENCY_KEY_REQUIRED`; 403 `NOT_CUSTODIAN`, `OWNERS_CORRECT`.
         */
        body: OpeningBody,
        response: { 201: z.object({ movement: MovementDto }) },
      },
    },
    async (request, reply) => {
      const { orgId, contextId } = request.params;
      const movement = await keeping.opening(
        orgId,
        contextId,
        request.body,
        keyOf(request),
        keeperOf(request),
      );
      return reply.code(201).send({ movement: movementOut(movement) });
    },
  );

  app.post(
    '/v1/orgs/:orgId/site-stock/:contextId/movements/:movementId/reversal',
    {
      config: { ...ORG_KEEP, rateLimit },
      schema: {
        operationId: 'reverseOrgSiteStockMovement',
        tags,
        params: MovementParams,
        headers: IdempotencyHeaders,
        /** 409 `REVERSED`, `NOT_REVERSIBLE`, `ISSUE_IN_USE`, `SITE_STOCK_IN_USE`. */
        body: ReversalBody,
        response: { 200: z.object({ movement: MovementDto.nullable() }) },
      },
    },
    async (request) => {
      const { orgId, contextId, movementId } = request.params;
      const movement = await keeping.reverse(
        orgId,
        contextId,
        movementId,
        request.body.reason,
        keyOf(request),
        keeperOf(request),
      );
      return { movement: movement ? movementOut(movement) : null };
    },
  );

  app.put(
    '/v1/orgs/:orgId/site-stock/:contextId/custodians',
    {
      config: { ...ORG_APPROVE, rateLimit },
      schema: {
        operationId: 'setOrgSiteCustodians',
        tags,
        params: SiteParams,
        /** 422 `CUSTODIAN_INVALID`; 503 `MEMBERS_UNAVAILABLE`. */
        body: CustodiansBody,
        response: { 200: z.object({ custodians: z.array(z.string()) }) },
      },
    },
    async (request) => {
      const { orgId, contextId } = request.params;
      const custodians = await keeping.setCustodians(
        orgId,
        contextId,
        request.body.userIds,
        actorOf(request),
      );
      return { custodians };
    },
  );

  app.post(
    '/v1/orgs/:orgId/site-stock/:contextId/transfers',
    {
      config: { ...ORG_KEEP, rateLimit },
      schema: {
        operationId: 'sendOrgSiteStockTransfer',
        tags,
        params: SiteParams,
        headers: IdempotencyHeaders,
        /** 409 `SITE_STOCK_IN_USE`, `IDEMPOTENCY_MISMATCH`; 422 `TRANSFER_INVALID`. */
        body: TransferBody,
        response: { 200: TransferDto },
      },
    },
    async (request) => {
      const { orgId, contextId } = request.params;
      const t = await keeping.sendTransfer(
        orgId,
        contextId,
        request.body,
        keyOf(request),
        keeperOf(request),
      );
      return transferOut(t);
    },
  );

  app.post(
    '/v1/orgs/:orgId/site-stock-transfers/:transferId/receipt',
    {
      config: { ...ORG_KEEP, rateLimit },
      schema: {
        operationId: 'receiveOrgSiteStockTransfer',
        tags,
        params: TransferParams,
        /** 409 `TRANSFER_DONE`; 422 `TRANSFER_INVALID`; 403 `NOT_CUSTODIAN`. */
        body: TransferReceiptBody,
        response: { 200: TransferDto },
      },
    },
    async (request) => {
      const { orgId, transferId } = request.params;
      const t = await keeping.receiveTransfer(orgId, transferId, request.body, keeperOf(request));
      return transferOut(t);
    },
  );

  app.post(
    '/v1/orgs/:orgId/site-stock-transfers/:transferId/cancel',
    {
      config: { ...ORG_KEEP, rateLimit },
      schema: {
        operationId: 'cancelOrgSiteStockTransfer',
        tags,
        params: TransferParams,
        /** 409 `TRANSFER_DONE`; 403 `NOT_CUSTODIAN`. */
        response: { 200: TransferDto },
      },
    },
    async (request) => {
      const { orgId, transferId } = request.params;
      return transferOut(await keeping.cancelTransfer(orgId, transferId, keeperOf(request)));
    },
  );
}
