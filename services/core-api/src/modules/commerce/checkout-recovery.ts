// Checkout recovery (docs/design/marketplace-orders.md §11; plan TD-07): what happens to a
// checkout whose payment and stock did not meet as planned.
// - The cases: a paid seller order whose stock had gone (`stock_short`) and a hold Payments holds
//   that the order never asked for (`payment_unmatched`), each written in the transaction that
//   applied Payments' event, so a crash after it loses nothing.
// - The sweep: a short order is cancelled by the system and refunded in full (the rest of its
//   checkout stands); a checkout still waiting after its time to pay, with no word from Payments,
//   is asked about and the answer applied as the event would have been.
// - A customer gives up an open checkout: its intent is closed at Payments first, then its stock
//   is released at once.
// Network calls (Payments) come before the transaction that records them.
import { AppError, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, inArray, isNull, lte, or, sql, type Column, type SQL } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import {
  afterFailure,
  countsAsTry,
  MAX_OTHER_HOLDS,
  openingStatus,
  RECOVERY,
  recoveryFailureCode,
  REFUND_UNDER_WAY,
  refundUnderWay,
  type RecoveryDetail,
  type RecoveryKind,
  type RecoveryStatus,
  type ShortLine,
  type UnmatchedWhy,
} from './checkout-recovery-rules';
import {
  RECOVERY_ATTEMPTS,
  RECOVERY_RETRY,
  RECOVERY_SWEEP_BATCH,
  RECOVERY_UNCONFIRMED_AFTER,
} from './checkout-recovery-settings';
import type { Checkouts } from './checkouts';
import type { CheckoutPayments, OrderPayments } from './ports';
import { materialsOrders, type MaterialsOrder } from './schema';
import { commerceCheckoutRecoveries, type CheckoutRecovery } from './schema-checkout-recovery';
import { commerceCheckouts, type Checkout } from './schema-marketplace';
import type { SellerOrders } from './seller-orders';
import type { Actor, OrderStore } from './store';

/** Why the system cancels a paid order it cannot supply; shown to the buyer and the seller. */
export const STOCK_UNAVAILABLE = 'stock_unavailable';
/** Why a checkout its customer gave up is cancelled. */
export const CHECKOUT_ABANDONED = 'checkout_abandoned';
/** Why an unpaid checkout an edit replaced is cancelled (buyer-extras.md DL4, FG-13). */
export const CHECKOUT_EDITED = 'checkout_edited';

const MINUTE_MS = 60_000;
/** The most cases Ops' list shows at once. */
const LIST_LIMIT = 200;
const caseNotFound = () => new AppError('NOT_FOUND', 404, 'No such recovery.');
const aggregate = (orderId: string) => ({ type: 'materials_order', id: orderId });

/**
 * The cases, as the checkout's event handler and the seller's acceptance use them: written and
 * read in the caller's transaction, under the order's row lock.
 */
export function createRecoveryCases(deps: { db: Db; clock: Clock; store: OrderStore }) {
  const { db, clock } = deps;
  const { audit, lock: lockOrder } = deps.store;

  /**
   * One case per order and kind: a repeat of the event that opened it writes nothing. Answers
   * whether it was opened now.
   */
  async function open(
    tx: Tx,
    order: MaterialsOrder,
    kind: RecoveryKind,
    detail: RecoveryDetail,
  ): Promise<boolean> {
    const now = clock.now();
    const [row] = await tx
      .insert(commerceCheckoutRecoveries)
      .values({
        orderId: order.id,
        kind,
        checkoutId: order.checkoutId!,
        status: openingStatus(kind),
        detail,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) return false;
    await audit(tx, null, `commerce.checkout_recovery.${kind}`, aggregate(order.id), {
      checkoutId: order.checkoutId,
      status: row.status,
      ...detail,
    });
    return true;
  }

  /**
   * A hold this order cannot take. The first opens the order's case; a further, different hold
   * is named on it and brings it back to Ops if they had closed it; a repeat changes nothing.
   */
  async function unmatched(
    tx: Tx,
    order: MaterialsOrder,
    holdId: string,
    why: UnmatchedWhy | undefined,
  ): Promise<void> {
    const named = { holdId, ...(why ? { why } : {}) };
    if (await open(tx, order, 'payment_unmatched', named)) return;
    const row = await lock(tx, order.id, 'payment_unmatched');
    const others = row.detail.otherHolds ?? [];
    if (row.detail.holdId === holdId || others.some((h) => h.holdId === holdId)) return;
    const reopened = row.status === 'closed';
    await patch(
      tx,
      row,
      {
        // Beyond the most a case names, a further hold still reopens it.
        detail:
          others.length < MAX_OTHER_HOLDS
            ? { ...row.detail, otherHolds: [...others, named] }
            : row.detail,
        ...(reopened ? { status: 'review' as const, resolvedAt: null, resolvedBy: null } : {}),
      },
      null,
    );
    await audit(tx, null, 'commerce.checkout_recovery.hold_added', aggregate(order.id), {
      ...named,
      reopened,
    });
  }

  async function lock(tx: Tx, orderId: string, kind: RecoveryKind): Promise<CheckoutRecovery> {
    const [row] = await tx
      .select()
      .from(commerceCheckoutRecoveries)
      .where(
        and(
          eq(commerceCheckoutRecoveries.orderId, orderId),
          eq(commerceCheckoutRecoveries.kind, kind),
        ),
      )
      .for('update');
    if (!row) throw caseNotFound();
    return row;
  }

  async function patch(
    tx: Tx,
    row: CheckoutRecovery,
    set: Partial<CheckoutRecovery>,
    actor: Actor | null,
  ): Promise<CheckoutRecovery> {
    if (set.status && set.status !== row.status) RECOVERY.assert(row.status, set.status);
    const [updated] = await tx
      .update(commerceCheckoutRecoveries)
      .set({ ...set, updatedAt: clock.now() })
      .where(
        and(
          eq(commerceCheckoutRecoveries.orderId, row.orderId),
          eq(commerceCheckoutRecoveries.kind, row.kind),
        ),
      )
      .returning();
    if (set.status && set.status !== row.status) {
      await audit(
        tx,
        actor,
        `commerce.checkout_recovery.${set.status}`,
        aggregate(row.orderId),
        // The note is free text: it stays on the case.
        { kind: row.kind, from: row.status, attempts: updated!.attempts },
      );
    }
    return updated!;
  }

  return {
    lock,
    patch,

    /** The paid order's stock had gone when its payment's event came: the system refunds it. */
    short: (tx: Tx, order: MaterialsOrder, lines: readonly ShortLine[]) =>
      open(tx, order, 'stock_short', { lines: [...lines] }),

    /** A hold is held that this order cannot take: Ops look at it with Finance. */
    unmatched,

    /**
     * Whether the order was paid with stock that had gone: its seller is not asked to accept it,
     * and cannot, whatever became of the case since. Only a refund ends it (`recovered`, and by
     * then the order's own state refuses an acceptance).
     */
    async isShort(orderId: string, exec: Db | Tx = db): Promise<boolean> {
      const [row] = await exec
        .select({ status: commerceCheckoutRecoveries.status })
        .from(commerceCheckoutRecoveries)
        .where(
          and(
            eq(commerceCheckoutRecoveries.orderId, orderId),
            eq(commerceCheckoutRecoveries.kind, 'stock_short'),
            inArray(commerceCheckoutRecoveries.status, ['open', 'review', 'closed']),
          ),
        );
      return row !== undefined;
    },

    /**
     * Ops' list, those to review first, then the oldest; each with its order. `place` keeps the
     * orders of a scoped staff member's cities (cities.md C7), before the limit.
     */
    list: (
      filter: {
        status?: RecoveryStatus | undefined;
        place?: ((city: Column, pincode: Column) => SQL) | undefined;
      } = {},
      limit = LIST_LIMIT,
    ) =>
      db
        .select({ recovery: commerceCheckoutRecoveries, order: materialsOrders })
        .from(commerceCheckoutRecoveries)
        .innerJoin(materialsOrders, eq(materialsOrders.id, commerceCheckoutRecoveries.orderId))
        .where(
          and(
            filter.status ? eq(commerceCheckoutRecoveries.status, filter.status) : undefined,
            filter.place ? filter.place(materialsOrders.city, materialsOrders.pincode) : undefined,
          ),
        )
        .orderBy(
          sql`case ${commerceCheckoutRecoveries.status} when 'review' then 0 when 'open' then 1 else 2 end`,
          asc(commerceCheckoutRecoveries.createdAt),
          asc(commerceCheckoutRecoveries.orderId),
        )
        .limit(limit),

    /**
     * Ops close a case the system could not recover, saying what was done. A short order's case
     * is closed only once the order's refund is under way: while it is still paid, closing it
     * would leave an order nobody refunds.
     */
    close: (orderId: string, kind: RecoveryKind, note: string, actor: Actor) =>
      db.transaction(async (tx) => {
        // The order's row first, then its case (the lock order of the event that opens one).
        const order = kind === 'stock_short' ? await lockOrder(tx, orderId) : null;
        const row = await lock(tx, orderId, kind);
        if (row.status === 'closed') return row;
        if (row.status !== 'review') {
          throw new AppError(
            'RECOVERY_NOT_IN_REVIEW',
            409,
            row.status === 'open'
              ? 'The system is still recovering this; it comes to review if it cannot.'
              : 'This was recovered; there is nothing to close.',
          );
        }
        if (order && !refundUnderWay(order.status)) {
          throw new AppError(
            'RECOVERY_ORDER_NOT_REFUNDED',
            409,
            'Cancel the order first, so its customer is refunded; this then closes by itself.',
          );
        }
        return patch(
          tx,
          row,
          { status: 'closed', note, resolvedBy: actor.id, resolvedAt: clock.now() },
          actor,
        );
      }),
  };
}

export type RecoveryCases = ReturnType<typeof createRecoveryCases>;

export function createCheckoutRecovery(deps: {
  db: Db;
  clock: Clock;
  store: OrderStore;
  settings: SettingsReader;
  cases: RecoveryCases;
  checkouts: Pick<Checkouts, 'get' | 'ordersOf' | 'confirm'>;
  sellerOrders: Pick<SellerOrders, 'cancel'>;
  /** Payments' word on a checkout's intent, and its closing; unset, neither is asked. */
  checkoutPayments: Pick<CheckoutPayments, 'intentState' | 'cancelIntent'>;
  payments: Pick<OrderPayments, 'heldPaise'>;
}) {
  const { db, clock, cases, checkouts, sellerOrders, settings } = deps;
  const { audit, get: orderOf } = deps.store;

  /** One short order: cancelled by the system and refunded; a failure is counted and kept. */
  async function recoverShort(found: CheckoutRecovery): Promise<boolean> {
    let failure: string | null = null;
    try {
      const order = await orderOf(found.orderId);
      if (!refundUnderWay(order.status)) {
        // M6: the stock it did take goes back on the shelf, what the hold holds to its source;
        // a refund call that fails is asked again by the cancellations' sweep with the same key.
        const after = await sellerOrders.cancel(order, 'system', STOCK_UNAVAILABLE, null);
        if (!refundUnderWay(after.status)) failure = 'ORDER_NOT_CANCELLED';
      }
    } catch (error) {
      failure = recoveryFailureCode(error);
    }
    await db.transaction(async (tx) => {
      const row = await cases.lock(tx, found.orderId, found.kind);
      if (row.status !== 'open') return;
      const now = clock.now();
      if (failure === null) {
        await cases.patch(tx, row, { status: 'recovered', resolvedAt: now, triedAt: now }, null);
        return;
      }
      // An outage says nothing about the order: tried again after the wait, never counted.
      const counted = countsAsTry(failure);
      const attempts = row.attempts + (counted ? 1 : 0);
      await cases.patch(
        tx,
        row,
        {
          attempts,
          lastError: failure,
          triedAt: now,
          status: counted ? afterFailure(attempts, settings.at(RECOVERY_ATTEMPTS)) : 'open',
        },
        null,
      );
    });
    return failure === null;
  }

  /** Short orders whose refund is under way (Ops cancelled one by hand, say) are recovered. */
  async function settleRefunded(batch: number): Promise<number> {
    const done = await db
      .select({ recovery: commerceCheckoutRecoveries })
      .from(commerceCheckoutRecoveries)
      .innerJoin(materialsOrders, eq(materialsOrders.id, commerceCheckoutRecoveries.orderId))
      .where(
        and(
          eq(commerceCheckoutRecoveries.kind, 'stock_short'),
          eq(commerceCheckoutRecoveries.status, 'review'),
          inArray(materialsOrders.status, [...REFUND_UNDER_WAY]),
        ),
      )
      .limit(batch);
    for (const { recovery } of done) {
      await db.transaction(async (tx) => {
        const row = await cases.lock(tx, recovery.orderId, recovery.kind);
        if (row.status !== 'review') return;
        await cases.patch(tx, row, { status: 'recovered', resolvedAt: clock.now() }, null);
      });
    }
    return done.length;
  }

  async function recoverShortOrders(batch: number): Promise<number> {
    const now = clock.now();
    const due = new Date(now.getTime() - settings.at(RECOVERY_RETRY) * MINUTE_MS);
    const open = await db
      .select()
      .from(commerceCheckoutRecoveries)
      .where(
        and(
          eq(commerceCheckoutRecoveries.kind, 'stock_short'),
          eq(commerceCheckoutRecoveries.status, 'open'),
          or(
            isNull(commerceCheckoutRecoveries.triedAt),
            lte(commerceCheckoutRecoveries.triedAt, due),
          ),
        ),
      )
      // Those never tried first, then the least recently tried.
      .orderBy(
        sql`${commerceCheckoutRecoveries.triedAt} asc nulls first`,
        asc(commerceCheckoutRecoveries.createdAt),
      )
      .limit(batch);
    let recovered = 0;
    for (const row of open) {
      if (await recoverShort(row)) recovered += 1;
    }
    return recovered;
  }

  /**
   * One checkout still waiting after its time to pay: what Payments says of its intent, applied
   * to each of its orders as the event would have been (idempotent by state, so the event
   * arriving later changes nothing). Only an explicit `captured` or `expired` is acted on:
   * `created` is left for Payments' own expiry, and a state Commerce does not know for the next
   * look.
   */
  async function reconcile(checkout: Checkout): Promise<boolean> {
    const state: string = await deps.checkoutPayments.intentState(checkout.intentId);
    if (state !== 'captured' && state !== 'expired') return false;
    const waiting = (await checkouts.ordersOf(checkout.id)).filter(
      (o) => o.status === 'pending_payment',
    );
    // A captured intent funded every hold; one that holds nothing now was given back since.
    const judged: { id: string; held: boolean }[] = [];
    for (const order of waiting) {
      const held = state === 'captured' && (await deps.payments.heldPaise(order.holdId)) > 0n;
      judged.push({ id: order.id, held });
    }
    // The held orders first: the first of them pays the checkout, so one whose hold holds
    // nothing is cancelled beside a paid checkout rather than lapsing it under the others.
    for (const { id, held } of [...judged].sort((a, b) => Number(b.held) - Number(a.held))) {
      await checkouts.confirm(id, held ? 'held' : state === 'captured' ? 'not_held' : 'expired');
    }
    await db.transaction((tx) =>
      audit(
        tx,
        null,
        'commerce.checkout.reconciled',
        { type: 'checkout', id: checkout.id },
        { intent: state, orders: waiting.length },
      ),
    );
    return true;
  }

  /**
   * The checkouts still waiting after their time to pay and the wait (found by
   * `commerce_checkouts_pending_idx`), each asked about once in `retry_minutes`, those never
   * asked first and then the least recently asked: a checkout Payments keeps open, or cannot
   * answer for, takes its turn and never keeps newer ones from theirs.
   */
  async function reconcileUnconfirmed(batch: number): Promise<number> {
    const now = clock.now();
    const cutoff = new Date(now.getTime() - settings.at(RECOVERY_UNCONFIRMED_AFTER) * MINUTE_MS);
    const due = new Date(now.getTime() - settings.at(RECOVERY_RETRY) * MINUTE_MS);
    const silent = await db
      .select()
      .from(commerceCheckouts)
      .where(
        and(
          eq(commerceCheckouts.status, 'pending_payment'),
          lte(commerceCheckouts.expiresAt, cutoff),
          or(isNull(commerceCheckouts.paymentAskedAt), lte(commerceCheckouts.paymentAskedAt, due)),
        ),
      )
      .orderBy(
        sql`${commerceCheckouts.paymentAskedAt} asc nulls first`,
        asc(commerceCheckouts.expiresAt),
        asc(commerceCheckouts.id),
      )
      .limit(batch);
    let applied = 0;
    for (const checkout of silent) {
      let failure: string | null = null;
      try {
        if (await reconcile(checkout)) applied += 1;
      } catch (error) {
        // Payments down, or the order moved meanwhile: asked again after the wait.
        failure = recoveryFailureCode(error);
      }
      await db.transaction(async (tx) => {
        // Not a change of the checkout itself: its version and state are as they were.
        await tx
          .update(commerceCheckouts)
          .set({ paymentAskedAt: clock.now() })
          .where(eq(commerceCheckouts.id, checkout.id));
        if (failure !== null) {
          await audit(
            tx,
            null,
            'commerce.checkout.reconcile_failed',
            { type: 'checkout', id: checkout.id },
            { code: failure },
          );
        }
      });
    }
    return applied;
  }

  return {
    cases,

    /**
     * The customer gives up a checkout waiting for payment: its intent is closed at Payments
     * first (a payment after this is late, and Payments refunds it), then every order is
     * cancelled and its stock released at once. One being paid at this moment is refused; a
     * repeat on a lapsed checkout changes nothing.
     */
    async abandon(
      checkout: Checkout,
      actor: Actor,
      /** Why its orders are cancelled; an edit gives one up as `checkout_edited` (FG-13). */
      reason: string = CHECKOUT_ABANDONED,
    ): Promise<Checkout> {
      if (checkout.status === 'lapsed') return checkout;
      if (checkout.status !== 'pending_payment') {
        throw new AppError('CHECKOUT_PAID', 409, 'This order is paid; cancel its parts instead.');
      }
      // `INTENT_PAID` and `PAYMENT_PROCESSING` (409) come back as Payments says them.
      await deps.checkoutPayments.cancelIntent(checkout.intentId);
      for (const order of await checkouts.ordersOf(checkout.id)) {
        if (order.status !== 'pending_payment') continue;
        await checkouts.confirm(order.id, 'expired', {
          reason,
          by: 'customer',
          actor,
        });
      }
      return checkouts.get(checkout.id);
    },

    /**
     * The sweep: silent checkouts asked about, short orders cancelled and refunded, and reviews
     * whose refund is under way settled. Returns how many it moved on.
     */
    async sweep(batch: number = settings.at(RECOVERY_SWEEP_BATCH)): Promise<number> {
      return (
        (await reconcileUnconfirmed(batch)) +
        (await recoverShortOrders(batch)) +
        (await settleRefunded(batch))
      );
    },
  };
}

export type CheckoutRecoveryService = ReturnType<typeof createCheckoutRecovery>;
