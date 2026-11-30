// Branch stock transfers' routes (docs/design/branch-transfers.md §4; plan TD-21): the seller's
// own, between its own pickup addresses. Reads take `org:orders:read` (members see what is on the
// way); each step takes `org:offers:manage`, as every other change of the seller's stock does
// (offers.md Q9), and an Idempotency-Key, so a retried or doubled request moves units once.
// Another seller's offer, address or transfer is absent (404).
import { idempotent, type IdempotencyTx } from '@platform/db-kit';
import {
  IdempotencyHeaders,
  idempotencyKeyOf,
  type FastifyRequest,
  type ZodApp,
} from '@platform/http';
import { AppError, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import { actorOf, Id } from './dto';
import type { StockTransfer } from './schema-transfers';
import {
  isOverdue,
  NOTE_MAX,
  REASON_MAX,
  REFERENCE_MAX,
  reversibleUntil,
  TRANSFER_STATUSES,
} from './transfer-rules';
import { TRANSFER_WRITES_PER_HOUR } from './transfer-settings';
import type { Transfers, TransferTerms } from './transfers';

const ORG_READ = { auth: { permission: 'org:orders:read', orgScoped: true } } as const;
const ORG_OFFERS = { auth: { permission: 'org:offers:manage', orgScoped: true } } as const;
const tags = ['offers'];

const OrgParams = z.object({ orgId: Id('org') });
const TransferParams = OrgParams.extend({ transferId: Id('sxf') });
const ListQuery = z.object({
  status: z.enum(TRANSFER_STATUSES).optional(),
  locationId: Id('slo').optional(),
});
const Units = z.number().int().min(0).max(10_000_000);
const Reason = z.string().max(REASON_MAX);

const SendBody = z.object({
  fromOfferId: Id('cpi'),
  toLocationId: Id('slo'),
  quantity: Units,
  /** The seller's own reference: its delivery challan, a vehicle number. */
  reference: z.string().max(REFERENCE_MAX).nullish(),
  note: z.string().max(NOTE_MAX).nullish(),
});
const ReceiptBody = z.object({
  /** Units into the destination's stock. */
  received: Units,
  /** Units that arrived damaged; they never enter stock. The rest of what was sent is short. */
  damaged: Units,
  /** Required when any unit is damaged or short. */
  reason: Reason.nullish(),
});
const ReasonBody = z.object({ reason: Reason });

const Step = z.object({ by: z.string(), at: z.string(), reason: z.string().nullable() });
export const TransferDto = z.object({
  id: z.string(),
  variantId: z.string(),
  fromLocationId: z.string(),
  toLocationId: z.string(),
  fromOfferId: z.string(),
  toOfferId: z.string(),
  quantity: z.number().int(),
  status: z.enum(TRANSFER_STATUSES),
  reference: z.string().nullable(),
  note: z.string().nullable(),
  dispatchedBy: z.string(),
  dispatchedAt: z.string(),
  /** B5: what arrived; null until received. */
  receipt: Step.extend({
    received: z.number().int(),
    damaged: z.number().int(),
    short: z.number().int(),
  }).nullable(),
  cancelled: Step.nullable(),
  reversed: Step.nullable(),
  /** B10: on the way longer than the supplier's days. */
  overdue: z.boolean(),
  /** B7: until when it may be reversed; null when it cannot be. */
  reversibleUntil: z.string().nullable(),
});
const TransfersDto = z.object({
  /** B9: whether new transfers may be sent. */
  enabled: z.boolean(),
  interState: z.boolean(),
  overdueDays: z.number().int(),
  reverseDays: z.number().int(),
  receiverMustDiffer: z.boolean(),
  /** B7: whether a reversal puts damaged and missing units back too. */
  reverseRestoresDiscrepancy: z.boolean(),
  /** B10: over every transfer of the seller, not only those listed. */
  totals: z.object({
    onTheWay: z.number().int(),
    units: z.number().int(),
    overdue: z.number().int(),
    discrepancies: z.number().int(),
  }),
  transfers: z.array(TransferDto),
});

const iso = (d: Date) => d.toISOString();

export function transferOut(
  row: StockTransfer,
  terms: Pick<TransferTerms, 'overdueDays' | 'reverseDays'>,
  now: Date,
): z.infer<typeof TransferDto> {
  const until = reversibleUntil(row, terms.reverseDays);
  return {
    id: row.id,
    variantId: row.variantId,
    fromLocationId: row.fromLocationId,
    toLocationId: row.toLocationId,
    fromOfferId: row.fromOfferId,
    toOfferId: row.toOfferId,
    quantity: row.quantity,
    status: row.status,
    reference: row.reference,
    note: row.note,
    dispatchedBy: row.dispatchedBy,
    dispatchedAt: iso(row.dispatchedAt),
    receipt:
      row.receivedAt && row.receivedBy
        ? {
            by: row.receivedBy,
            at: iso(row.receivedAt),
            reason: row.receiptReason,
            received: row.receivedQuantity ?? 0,
            damaged: row.damagedQuantity ?? 0,
            short: row.shortQuantity ?? 0,
          }
        : null,
    cancelled:
      row.cancelledAt && row.cancelledBy
        ? { by: row.cancelledBy, at: iso(row.cancelledAt), reason: row.cancelReason }
        : null,
    reversed:
      row.reversedAt && row.reversedBy
        ? { by: row.reversedBy, at: iso(row.reversedAt), reason: row.reverseReason }
        : null,
    overdue: isOverdue(row, terms.overdueDays, now),
    reversibleUntil: until && until.getTime() >= now.getTime() ? iso(until) : null,
  };
}

/** A step moves stock: a retry must not move it twice (ADR-0023). */
const keyOf = (request: FastifyRequest) => {
  const key = idempotencyKeyOf(request);
  if (!key) {
    throw new AppError(
      'IDEMPOTENCY_KEY_REQUIRED',
      422,
      'Send an Idempotency-Key header: a retry must not move the units twice.',
    );
  }
  return key;
};

export interface TransferRouteDeps {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  transfers: Transfers;
}

export function registerTransferRoutes(app: ZodApp, deps: TransferRouteDeps): void {
  const { db, clock, settings, transfers } = deps;
  /** A person's transfer steps an hour, in force at the request. */
  const rateLimit = {
    max: () => settings.at(TRANSFER_WRITES_PER_HOUR),
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `transfers:${principal.userId}` : request.ip;
    },
  };
  const out = (orgId: string, row: StockTransfer) => {
    const now = clock.now();
    return transferOut(row, transfers.terms(orgId, now), now);
  };

  /** One step in its own transaction, once per key, answering the transfer as it left it. */
  async function step(
    request: FastifyRequest,
    operation: string,
    orgId: string,
    ask: unknown,
    status: 200 | 201,
    work: (tx: IdempotencyTx) => Promise<StockTransfer>,
  ) {
    return idempotent(
      db,
      { scope: `${operation}:${orgId}`, key: keyOf(request), request: ask, clock },
      async (tx) => ({ status, body: out(orgId, await work(tx)) }),
    );
  }

  app.get(
    '/v1/orgs/:orgId/stock-transfers',
    {
      config: ORG_READ,
      schema: {
        operationId: 'sellerStockTransfers',
        tags,
        params: OrgParams,
        querystring: ListQuery,
        response: { 200: TransfersDto },
      },
    },
    async (request) => {
      const { orgId } = request.params;
      const now = clock.now();
      const terms = transfers.terms(orgId, now);
      const [rows, totals] = await Promise.all([
        transfers.list(orgId, request.query),
        transfers.totals(orgId, terms.overdueDays),
      ]);
      return { ...terms, totals, transfers: rows.map((row) => transferOut(row, terms, now)) };
    },
  );

  app.post(
    '/v1/orgs/:orgId/stock-transfers',
    {
      config: { ...ORG_OFFERS, rateLimit },
      schema: {
        operationId: 'sendStockTransfer',
        tags,
        headers: IdempotencyHeaders,
        params: OrgParams,
        /**
         * B1 to B4: 409 `TRANSFERS_OFF`, `TRANSFER_INTER_STATE`, `TRANSFER_DESTINATION_MISSING`,
         * `STOCK_UNTRACKED`, `LOCATION_CLOSED`, `OUT_OF_STOCK`; 422 `TRANSFER_INVALID`,
         * `IDEMPOTENCY_KEY_REQUIRED`; 404 another seller's offer or address.
         */
        body: SendBody,
        response: { 201: TransferDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const { orgId } = request.params;
      const result = await step(request, 'sendStockTransfer', orgId, request.body, 201, (tx) =>
        transfers.sendIn(tx, orgId, request.body, actor),
      );
      return reply.code(201).send(result.body);
    },
  );

  app.post(
    '/v1/orgs/:orgId/stock-transfers/:transferId/receipt',
    {
      config: { ...ORG_OFFERS, rateLimit },
      schema: {
        operationId: 'receiveStockTransfer',
        tags,
        headers: IdempotencyHeaders,
        params: TransferParams,
        /**
         * B5: 409 `TRANSFER_DONE`, `STOCK_UNTRACKED`; 403 `TRANSFER_SAME_PERSON`; 422
         * `RECEIPT_INVALID`, `REASON_REQUIRED`, `IDEMPOTENCY_KEY_REQUIRED`.
         */
        body: ReceiptBody,
        response: { 200: TransferDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const { orgId, transferId } = request.params;
      const ask = { transferId, ...request.body };
      const result = await step(request, 'receiveStockTransfer', orgId, ask, 200, (tx) =>
        transfers.receiveIn(tx, orgId, transferId, request.body, actor),
      );
      return result.body;
    },
  );

  app.post(
    '/v1/orgs/:orgId/stock-transfers/:transferId/cancel',
    {
      config: { ...ORG_OFFERS, rateLimit },
      schema: {
        operationId: 'cancelStockTransfer',
        tags,
        headers: IdempotencyHeaders,
        params: TransferParams,
        /** B6: 409 `TRANSFER_DONE`, `STOCK_UNTRACKED`; 422 `REASON_REQUIRED`. */
        body: ReasonBody,
        response: { 200: TransferDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const { orgId, transferId } = request.params;
      const ask = { transferId, ...request.body };
      const result = await step(request, 'cancelStockTransfer', orgId, ask, 200, (tx) =>
        transfers.cancelIn(tx, orgId, transferId, request.body.reason, actor),
      );
      return result.body;
    },
  );

  app.post(
    '/v1/orgs/:orgId/stock-transfers/:transferId/reversal',
    {
      config: { ...ORG_OFFERS, rateLimit },
      schema: {
        operationId: 'reverseStockTransfer',
        tags,
        headers: IdempotencyHeaders,
        params: TransferParams,
        /**
         * B7: 409 `TRANSFER_DONE`, `TRANSFER_REVERSE_CLOSED`, `STOCK_BELOW_RESERVED`,
         * `STOCK_UNTRACKED`; 422 `REASON_REQUIRED`.
         */
        body: ReasonBody,
        response: { 200: TransferDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const { orgId, transferId } = request.params;
      const ask = { transferId, ...request.body };
      const result = await step(request, 'reverseStockTransfer', orgId, ask, 200, (tx) =>
        transfers.reverseIn(tx, orgId, transferId, request.body.reason, actor),
      );
      return result.body;
    },
  );
}
