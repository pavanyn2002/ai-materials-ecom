// Checkout recovery over HTTP (docs/design/marketplace-orders.md §11; plan TD-07). The
// customer gives up their own checkout while it waits for payment (another's looks absent). Ops
// read the cases the system opened (`commerce:read`; staff scoped to cities see only theirs) and
// close one in review with a note (`commerce:manage`; guarded by the order's city like every
// `/admin/seller-orders/:id` route).
import type { FastifyRequest, ZodApp } from '@platform/http';
import { z } from 'zod';
import { placeFilterOf } from '../cities';
import type { SettingsReader } from '../settings';
import {
  noteLength,
  RECOVERY_KINDS,
  RECOVERY_NOTE_MAX,
  RECOVERY_NOTE_MIN,
  RECOVERY_STATUSES,
  UNMATCHED_WHYS,
} from './checkout-recovery-rules';
import { CHECKOUT_CANCELS } from './checkout-recovery-settings';
import type { CheckoutRecoveryService } from './checkout-recovery';
import type { Checkouts } from './checkouts';
import { actorOf, Id, When } from './dto';
import { CheckoutDto, MarketplaceStatus, type MarketplaceViews } from './marketplace-dto';
import type { MaterialsOrder } from './schema';
import type { CheckoutRecovery } from './schema-checkout-recovery';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const READ = { auth: { permission: 'commerce:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'commerce:manage', kinds: ['staff'] } } as const;
const tags = ['marketplace'];

const iso = (d: Date | null) => d?.toISOString() ?? null;

/**
 * Ops' note: 3 to 500 characters once trimmed, counted in characters as the table's check counts
 * them (`char_length`), so a note this takes is one the database takes.
 */
const RecoveryNote = z
  .string()
  .trim()
  .refine((note) => {
    const length = noteLength(note);
    return length >= RECOVERY_NOTE_MIN && length <= RECOVERY_NOTE_MAX;
  }, `Write ${RECOVERY_NOTE_MIN} to ${RECOVERY_NOTE_MAX} characters.`);
const Why = z.enum(UNMATCHED_WHYS);

/** A case as Ops see it: ids, counts and times; the note is Ops' own. */
export const CheckoutRecoveryDto = z.object({
  orderId: z.string(),
  checkoutId: z.string(),
  kind: z.enum(RECOVERY_KINDS),
  status: z.enum(RECOVERY_STATUSES),
  sellerOrgId: z.string(),
  sellerName: z.string(),
  customerId: z.string(),
  orderStatus: MarketplaceStatus,
  /** What the order's hold was opened for: its goods and freight with GST. */
  amountPaise: z.string(),
  /** The lines whose stock had gone (`stock_short`). */
  shortLines: z.array(z.object({ lineNo: z.number().int(), quantity: z.number().int() })),
  /** The hold Payments says is held (`payment_unmatched`), and why the order cannot take it. */
  holdId: z.string().nullable(),
  why: Why.nullable(),
  /** Further holds the order could not take, after the first. */
  otherHolds: z.array(z.object({ holdId: z.string(), why: Why.nullable() })),
  attempts: z.number().int(),
  lastError: z.string().nullable(),
  openedAt: When,
  triedAt: When.nullable(),
  resolvedAt: When.nullable(),
  note: z.string().nullable(),
});

const out = (
  recovery: CheckoutRecovery,
  order: MaterialsOrder,
  sellerName: string,
): z.infer<typeof CheckoutRecoveryDto> => ({
  orderId: recovery.orderId,
  checkoutId: recovery.checkoutId,
  kind: recovery.kind,
  status: recovery.status,
  sellerOrgId: order.sellerOrgId,
  sellerName,
  customerId: order.customerId,
  orderStatus: order.status,
  amountPaise: String(order.amountPaise + order.freightPaise + order.freightGstPaise),
  shortLines: recovery.detail.lines ?? [],
  holdId: recovery.detail.holdId ?? null,
  why: recovery.detail.why ?? null,
  otherHolds: (recovery.detail.otherHolds ?? []).map((h) => ({
    holdId: h.holdId,
    why: h.why ?? null,
  })),
  attempts: recovery.attempts,
  lastError: recovery.lastError,
  openedAt: recovery.createdAt.toISOString(),
  triedAt: iso(recovery.triedAt),
  resolvedAt: iso(recovery.resolvedAt),
  note: recovery.note,
});

export function registerCheckoutRecoveryRoutes(
  app: ZodApp,
  deps: {
    recovery: CheckoutRecoveryService;
    checkouts: Pick<Checkouts, 'ofCustomer' | 'ordersOf'>;
    views: Pick<MarketplaceViews, 'checkoutOut'>;
    /** Sellers' names, for Ops' list. */
    names: (orgIds: readonly string[]) => Promise<Map<string, string>>;
    settings: SettingsReader;
  },
): void {
  const { recovery, checkouts, views, settings } = deps;
  /**
   * One customer's orders given up an hour, in force at the request: each asks Payments to close
   * an intent, so a checkout Payments keeps refusing is not asked about without end.
   */
  const cancelLimit = {
    max: () => settings.at(CHECKOUT_CANCELS),
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `checkout-cancel:${principal.userId}` : request.ip;
    },
  };

  app.post(
    '/v1/checkouts/:id/cancel',
    {
      config: { ...USER, rateLimit: cancelLimit },
      schema: {
        operationId: 'cancelMyCheckout',
        tags,
        params: z.object({ id: Id('chk') }),
        response: { 200: CheckoutDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      // The customer's own checkout only; another's looks absent.
      const checkout = await checkouts.ofCustomer(actor.id, request.params.id);
      const after = await recovery.abandon(checkout, actor);
      return views.checkoutOut(after, await checkouts.ordersOf(after.id), true);
    },
  );

  app.get(
    '/admin/seller-orders/recoveries',
    {
      config: READ,
      schema: {
        operationId: 'adminCheckoutRecoveries',
        tags,
        querystring: z.object({ status: z.enum(RECOVERY_STATUSES).optional() }),
        response: { 200: z.object({ recoveries: z.array(CheckoutRecoveryDto) }) },
      },
    },
    async (request) => {
      // Staff scoped to cities see only theirs (cities.md C7).
      const rows = await recovery.cases.list({
        status: request.query.status,
        place: placeFilterOf(request),
      });
      const names = await deps.names([...new Set(rows.map((r) => r.order.sellerOrgId))]);
      return {
        recoveries: rows.map((r) =>
          out(r.recovery, r.order, names.get(r.order.sellerOrgId) ?? 'The seller'),
        ),
      };
    },
  );

  app.post(
    '/admin/seller-orders/:id/recovery/close',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminCloseCheckoutRecovery',
        tags,
        params: z.object({ id: Id('mto') }),
        body: z.object({ kind: z.enum(RECOVERY_KINDS), note: RecoveryNote }),
        response: { 200: z.object({ status: z.enum(RECOVERY_STATUSES) }) },
      },
    },
    async (request) => {
      const closed = await recovery.cases.close(
        request.params.id,
        request.body.kind,
        request.body.note,
        actorOf(request),
      );
      return { status: closed.status };
    },
  );
}
