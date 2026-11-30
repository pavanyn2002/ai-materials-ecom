// A deposit at checkout and the balance later (docs/design/partial-payments.md D1 to D8; plan
// TD-16): the terms on offer to a buyer, a checkout's allocation per supplier order, the balance
// paid by a top-up of the order's one hold at Payments, and the sweep that ends a balance with
// its order, recovers a payment whose event was lost and tells Ops of one overdue. The balance
// moves only under the order's lock; Payments is called outside it, idempotent by attempt.
import type { KnownEvent } from '@platform/contracts';
import { AppError, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import { paymentsKey } from '../payments-client';
import { balanceOf } from './balance-gate';
import {
  balanceDueAt,
  balanceLapsed,
  balanceOwed,
  balancePayable,
  balanceState,
  depositOffered,
  depositPercent,
  payDaysOf,
  planDeposits,
  type BalanceDueRule,
  type BalanceFacts,
  type BalanceState,
  type DepositTerms,
  type OrderDeposit,
} from './deposit-rules';
import {
  BALANCE_DAYS,
  BALANCE_DUE,
  BALANCE_PAY_MINUTES,
  DELIVERY_BALANCE_DAYS,
  DEPOSIT_BUYERS_SETTING,
  DEPOSIT_ENABLED,
  DEPOSIT_MAX_PERCENT,
  DEPOSIT_MIN_ORDER,
  DEPOSIT_MIN_PERCENT,
  DEPOSIT_PERCENT,
} from './deposit-settings';
import type { OrderExceptions } from './order-exceptions';
import type { CheckoutPayments, OrderPayments } from './ports';
import { materialsOrders, type MaterialsOrder } from './schema';
import { commerceCheckouts } from './schema-marketplace';
import { commerceOrderBalances, type OrderBalance } from './schema-payments';
import type { Actor, OrderStore } from './store';

const SWEEP_BATCH = 50;
const MINUTE_MS = 60_000;
/** Attempts opened at Payments and never recorded here that one request passes over. */
const MAX_LOST_ATTEMPTS = 5;
const KIND = 'balance_overdue' as const;

/** What the cart's checkout page needs to offer a deposit (D1). */
export interface DepositAvailability {
  status: 'off' | 'ready';
  percentBps: number;
  minPercentBps: number;
  maxPercentBps: number;
  minOrderPaise: bigint;
  balanceDue: BalanceDueRule;
  balanceDays: number;
}

/** A checkout's deposit as asked, decided before anything is priced or held (D1). */
export interface DepositChoice {
  percentBps: number;
  terms: DepositTerms;
}

/** A checkout's allocation: each supplier order that takes a deposit, by its id (D2). */
export interface PreparedDeposit {
  percentBps: number;
  dueRule: BalanceDueRule;
  payDays: number;
  orders: Map<string, OrderDeposit>;
}

/** An order's balance as its parties see it (D11). */
export interface BalanceView {
  percentBps: number;
  depositPaise: bigint;
  balancePaise: bigint;
  dueRule: BalanceDueRule;
  /** The day it is owed by; null while what it counts from has not happened. */
  dueAt: Date | null;
  state: BalanceState;
  payable: boolean;
  paidAt: Date | null;
  attempt: number;
}

const notFound = () => new AppError('NOT_FOUND', 404, 'No such order.');
const notDue = () => new AppError('BALANCE_NOT_DUE', 409, 'This order has no balance to pay now.');
const processing = () =>
  new AppError(
    'BALANCE_PROCESSING',
    409,
    'A payment of this balance is being confirmed; look again in a minute.',
  );
const isCode = (error: unknown, ...codes: string[]) =>
  error instanceof AppError && codes.includes(error.code);

/** The order's hold when fully paid: its goods and freight with their GST ({Brand}'s share in it). */
export const fullHoldPaise = (
  order: Pick<MaterialsOrder, 'amountPaise' | 'freightPaise' | 'freightGstPaise'>,
): bigint => order.amountPaise + order.freightPaise + order.freightGstPaise;

export function createOrderBalances(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  store: OrderStore;
  payments: Pick<OrderPayments, 'heldPaise'>;
  checkoutPayments: Pick<CheckoutPayments, 'topUp' | 'intentState' | 'cancelIntent'>;
  exceptions: Pick<OrderExceptions, 'open' | 'clearOpen'>;
}) {
  const { db, clock, settings, store, checkoutPayments, exceptions } = deps;
  const aggregate = (orderId: string) => ({ type: 'materials_order', id: orderId });

  /** §5: the settings in force for this buyer now. */
  function termsFor(buyerOrgId: string | null): DepositTerms {
    const now = clock.now();
    const scope = buyerOrgId ? `party:${buyerOrgId}` : undefined;
    return {
      enabled: settings.at(DEPOSIT_ENABLED, now, scope),
      buyers: settings.at(DEPOSIT_BUYERS_SETTING, now),
      percentBps: settings.at(DEPOSIT_PERCENT, now, scope),
      minPercentBps: settings.at(DEPOSIT_MIN_PERCENT, now, scope),
      maxPercentBps: settings.at(DEPOSIT_MAX_PERCENT, now, scope),
      minOrderPaise: BigInt(settings.at(DEPOSIT_MIN_ORDER, now, scope)),
      dueRule: settings.at(BALANCE_DUE, now, scope),
      balanceDays: settings.at(BALANCE_DAYS, now, scope),
      deliveryBalanceDays: settings.at(DELIVERY_BALANCE_DAYS, now, scope),
    };
  }

  async function depositPaidAt(order: Pick<MaterialsOrder, 'checkoutId'>, exec: Db | Tx = db) {
    if (!order.checkoutId) return null;
    const [row] = await exec
      .select({ paidAt: commerceCheckouts.paidAt })
      .from(commerceCheckouts)
      .where(eq(commerceCheckouts.id, order.checkoutId));
    return row?.paidAt ?? null;
  }

  const factsOf = (
    order: MaterialsOrder,
    row: OrderBalance,
    paidAt: Date | null,
  ): BalanceFacts => ({
    status: row.status,
    dueRule: row.dueRule,
    payDays: row.payDays,
    orderStatus: order.status,
    depositPaidAt: paidAt,
    deliveredAt: order.deliveredAt,
  });

  function view(order: MaterialsOrder, row: OrderBalance, paidAt: Date | null): BalanceView {
    const facts = factsOf(order, row, paidAt);
    const now = clock.now();
    return {
      percentBps: row.percentBps,
      depositPaise: row.depositPaise,
      balancePaise: row.balancePaise,
      dueRule: row.dueRule,
      dueAt: balanceDueAt(facts),
      state: balanceState(facts, now),
      payable: balancePayable(facts, now),
      paidAt: row.paidAt,
      attempt: row.attempt,
    };
  }

  async function lockRow(tx: Tx, orderId: string): Promise<OrderBalance | null> {
    const [row] = await tx
      .select()
      .from(commerceOrderBalances)
      .where(eq(commerceOrderBalances.orderId, orderId))
      .for('update');
    return row ?? null;
  }

  const patch = (tx: Tx, row: OrderBalance, set: Partial<OrderBalance>) =>
    tx
      .update(commerceOrderBalances)
      .set({ ...set, version: row.version + 1, updatedAt: clock.now() })
      .where(eq(commerceOrderBalances.orderId, row.orderId));

  /**
   * D4, P-I2: the balance marked paid, once, under the order's lock, when the hold holds the
   * order's whole price; less (a capture of another amount, D5) leaves it owed for Finance's break.
   */
  async function settle(
    tx: Tx,
    order: MaterialsOrder,
    heldPaise: bigint,
    how: 'paid' | 'recovered',
  ): Promise<boolean> {
    const row = await lockRow(tx, order.id);
    if (!row || !balanceOwed({ status: row.status, orderStatus: order.status })) return false;
    if (heldPaise < fullHoldPaise(order)) {
      await store.audit(tx, null, 'commerce.balance.short', aggregate(order.id), {
        heldPaise: String(heldPaise),
        fullPaise: String(fullHoldPaise(order)),
      });
      return false;
    }
    const now = clock.now();
    await patch(tx, row, { status: 'paid', paidAt: now });
    await store.audit(tx, null, `commerce.balance.${how}`, aggregate(order.id), {
      balancePaise: String(row.balancePaise),
      intentId: row.intentId,
      attempt: row.attempt,
    });
    await exceptions.clearOpen(tx, order.id, KIND);
    return true;
  }

  /** D5: an unpaid attempt closed at Payments before another is opened; one in flight waits. */
  const giveUp = (intentId: string) =>
    checkoutPayments.cancelIntent(intentId).catch((error: unknown) => {
      if (isCode(error, 'PAYMENT_PROCESSING', 'INTENT_PAID')) throw processing();
      throw error;
    });

  /** D8: the balance of an order that ended is never asked for; its open payment is given up. */
  async function cancel(order: MaterialsOrder, row: OrderBalance): Promise<void> {
    if (row.intentId) {
      // Best effort: a payment that lands on an order no longer held is returned by Payments.
      await checkoutPayments.cancelIntent(row.intentId).catch(() => undefined);
    }
    await db.transaction(async (tx) => {
      const current = await lockRow(tx, order.id);
      if (!current || current.status !== 'due') return;
      await patch(tx, current, { status: 'cancelled', cancelledAt: clock.now() });
      await store.audit(tx, null, 'commerce.balance.cancelled', aggregate(order.id), {
        balancePaise: String(current.balancePaise),
        orderStatus: order.status,
      });
      await exceptions.clearOpen(tx, order.id, KIND);
    });
  }

  /** D6: a balance paid at Payments whose event never came is marked paid from the hold itself. */
  async function recover(order: MaterialsOrder): Promise<boolean> {
    const held = await deps.payments.heldPaise(order.holdId);
    if (held < fullHoldPaise(order)) return false;
    return db.transaction(async (tx) => {
      const current = await store.lock(tx, order.id);
      return settle(tx, current, held, 'recovered');
    });
  }

  /** D7: Ops are told once that the balance is past its day. */
  async function overdue(order: MaterialsOrder, since: Date): Promise<void> {
    await db.transaction(async (tx) => {
      const current = await store.lock(tx, order.id);
      const row = await lockRow(tx, order.id);
      if (
        !row ||
        row.overdueAt ||
        !balanceOwed({ status: row.status, orderStatus: current.status })
      )
        return;
      await exceptions.open(tx, {
        order: current,
        kind: KIND,
        source: 'reported',
        since,
        note: null,
        actor: null,
      });
      await patch(tx, row, { overdueAt: clock.now() });
      await store.audit(tx, null, 'commerce.balance.overdue', aggregate(order.id), {
        balancePaise: String(row.balancePaise),
        dueAt: since.toISOString(),
      });
    });
  }

  return {
    termsFor,

    /** D1: whether the cart's checkout may offer a deposit, and on what terms. */
    availability(buyerOrgId: string | null): DepositAvailability {
      const terms = termsFor(buyerOrgId);
      return {
        status: depositOffered(terms, buyerOrgId !== null) ? 'ready' : 'off',
        percentBps: terms.percentBps,
        minPercentBps: terms.minPercentBps,
        maxPercentBps: terms.maxPercentBps,
        minOrderPaise: terms.minOrderPaise,
        balanceDue: terms.dueRule,
        balanceDays: payDaysOf(terms),
      };
    },

    /** D1: the checkout's deposit as asked, or its refusal, before anything is priced or held. */
    choose(input: {
      buyerOrgId: string | null;
      percentBps?: number | undefined;
      emi: boolean;
      tradeCredit: boolean;
      bankTransfer: boolean;
    }): DepositChoice {
      const terms = termsFor(input.buyerOrgId);
      return {
        terms,
        percentBps: depositPercent({ ...input, terms, business: input.buyerOrgId !== null }),
      };
    },

    /** D2: each supplier order's deposit and balance, once the checkout is priced. */
    allocate(
      choice: DepositChoice,
      orders: readonly {
        orderId: string;
        holdPaise: bigint;
        contributionPaise: bigint;
        sample: boolean;
        deliveryMode: string;
      }[],
    ): PreparedDeposit {
      return {
        percentBps: choice.percentBps,
        dueRule: choice.terms.dueRule,
        payDays: payDaysOf(choice.terms),
        orders: planDeposits(
          orders.map((o) => ({ ...o, key: o.orderId })),
          choice.terms,
          choice.percentBps,
        ),
      };
    },

    /** D2: the terms frozen on each order, in the checkout's own transaction. */
    async record(tx: Tx, checkoutId: string, prepared: PreparedDeposit): Promise<void> {
      const now = clock.now();
      await tx.insert(commerceOrderBalances).values(
        [...prepared.orders].map(([orderId, split]) => ({
          orderId,
          checkoutId,
          percentBps: prepared.percentBps,
          depositPaise: split.depositPaise,
          balancePaise: split.balancePaise,
          dueRule: prepared.dueRule,
          payDays: prepared.payDays,
          status: 'due' as const,
          attempt: 0,
          version: 1,
          createdAt: now,
          updatedAt: now,
        })),
      );
    },

    /** The balances of these orders, by order; an order placed without a deposit has none. */
    async ofOrders(orderIds: readonly string[], exec: Db | Tx = db) {
      if (orderIds.length === 0) return new Map<string, OrderBalance>();
      const rows = await exec
        .select()
        .from(commerceOrderBalances)
        .where(inArray(commerceOrderBalances.orderId, [...new Set(orderIds)]));
      return new Map(rows.map((r) => [r.orderId, r]));
    },

    /** D11: the order's balance as shown; null when it was placed without a deposit. */
    async viewOf(order: MaterialsOrder): Promise<BalanceView | null> {
      const row = await balanceOf(db, order.id);
      return row ? view(order, row, await depositPaidAt(order)) : null;
    },

    /**
     * D4, D5: the balance's payment, opened or replayed. One attempt is live at a time: a new one
     * only once the last is closed at Payments (expired by its sweep, or given up here once its
     * time has passed); a captured one waits for its event (or the sweep). The same attempt
     * always uses the same key, so a lost answer replays.
     */
    async pay(customerId: string, checkoutId: string, orderId: string, actor: Actor) {
      const order = await store.get(orderId).catch(() => null);
      if (
        !order ||
        order.kind !== 'marketplace' ||
        order.checkoutId !== checkoutId ||
        order.customerId !== customerId
      ) {
        throw notFound();
      }
      const row = await balanceOf(db, order.id);
      const now = clock.now();
      if (!row || !balancePayable(factsOf(order, row, await depositPaidAt(order)), now)) {
        throw notDue();
      }
      // What the hold still lacks: the balance, or, after a capture that left it short (D5,
      // `commerce.balance.short`), the rest. A whole hold waits for its event (or the sweep).
      const amountPaise = fullHoldPaise(order) - (await deps.payments.heldPaise(order.holdId));
      if (amountPaise <= 0n) throw processing();
      let attempt = Math.max(row.attempt, 1);
      let expiresAt = new Date(now.getTime() + settings.at(BALANCE_PAY_MINUTES, now) * MINUTE_MS);
      if (row.intentId) {
        const state = await checkoutPayments.intentState(row.intentId);
        if (state === 'captured') {
          // Captured short: the rest is another attempt.
          attempt = row.attempt + 1;
        } else if (state === 'created' && row.intentExpiresAt! > now) {
          expiresAt = row.intentExpiresAt!;
        } else {
          if (state === 'created') await giveUp(row.intentId);
          attempt = row.attempt + 1;
        }
      }
      const ask = (n: number) =>
        checkoutPayments
          .topUp(order.holdId, { amountPaise, expiresAt }, paymentsKey(order.id, `balance-${n}`))
          .catch((error: unknown) => {
            // Another payment of it is open at Payments (D5), or the hold is no longer held.
            if (isCode(error, 'TOP_UP_OPEN')) throw processing();
            if (isCode(error, 'HOLD_INVALID_TRANSITION')) throw notDue();
            throw error;
          });
      let intent = await ask(attempt);
      // An attempt whose answer was lost (opened at Payments, never recorded here) replays by
      // its key as Payments has it now: closed, or unpaid past its time. It is given up there
      // and the next attempt opened, so the buyer is never handed a payment that cannot fund.
      for (let lost = 0; lost < MAX_LOST_ATTEMPTS; lost += 1) {
        const lapsed = intent.status === 'created' && intent.expiresAt <= now;
        if (intent.intentId === row.intentId || !(lapsed || intent.status === 'expired')) break;
        if (lapsed) await giveUp(intent.intentId);
        attempt += 1;
        intent = await ask(attempt);
      }
      if (intent.status !== 'created') throw processing();
      await db.transaction(async (tx) => {
        const current = await store.lock(tx, order.id);
        const locked = await lockRow(tx, order.id);
        if (!locked || !balanceOwed({ status: locked.status, orderStatus: current.status })) {
          throw notDue();
        }
        if (locked.intentId === intent.intentId) return;
        await patch(tx, locked, {
          intentId: intent.intentId,
          intentExpiresAt: intent.expiresAt,
          attempt,
        });
        await store.audit(tx, actor, 'commerce.balance.payment_opened', aggregate(order.id), {
          intentId: intent.intentId,
          attempt,
          balancePaise: String(amountPaise),
        });
      });
      return {
        intentId: intent.intentId,
        payment: intent.checkout,
        balancePaise: amountPaise,
        expiresAt: intent.expiresAt,
      };
    },

    /**
     * D8: before a cancelled order's hold is read and returned, its open balance payment is
     * closed at Payments, so none lands between the read and the refund and stays in the hold.
     * One that was just paid is in the hold and goes back with it; one being processed refuses
     * (409 `BALANCE_PROCESSING`) and the refund is asked again by its sweep.
     */
    async endPayment(orderId: string): Promise<void> {
      const row = await balanceOf(db, orderId);
      if (!row?.intentId || row.status !== 'due') return;
      if ((await checkoutPayments.intentState(row.intentId)) !== 'created') return;
      await checkoutPayments.cancelIntent(row.intentId).catch((error: unknown) => {
        if (isCode(error, 'INTENT_PAID')) return;
        if (isCode(error, 'PAYMENT_PROCESSING')) throw processing();
        throw error;
      });
    },

    /** D4: Payments topped the order's hold up: the balance is paid, once (P-I2). */
    async applyPaymentEvent(tx: Tx, event: KnownEvent): Promise<void> {
      if (event.type !== 'payments.hold.topped_up.v1') return;
      const data = event.data;
      if (data.purpose !== 'order' || !data.purposeRef.startsWith('mto_')) return;
      const [order] = await tx
        .select()
        .from(materialsOrders)
        .where(eq(materialsOrders.id, data.purposeRef))
        .for('update');
      if (!order || order.kind !== 'marketplace' || order.holdId !== data.holdId) return;
      await settle(tx, order, BigInt(data.heldPaise), 'paid');
    },

    /**
     * The sweep (D6 to D8), least recently looked at first: a balance whose order ended is
     * cancelled; one paid at Payments unheard is recovered; one past its day opens Ops' exception.
     * One order failing (Payments down) leaves the rest their turn and is raised after them.
     */
    async sweep(): Promise<number> {
      const now = clock.now();
      const due = await db
        .select()
        .from(commerceOrderBalances)
        .where(eq(commerceOrderBalances.status, 'due'))
        .orderBy(
          sql`${commerceOrderBalances.sweptAt} asc nulls first`,
          asc(commerceOrderBalances.orderId),
        )
        .limit(SWEEP_BATCH);
      if (due.length === 0) return 0;
      await db
        .update(commerceOrderBalances)
        .set({ sweptAt: now })
        .where(
          and(
            eq(commerceOrderBalances.status, 'due'),
            inArray(
              commerceOrderBalances.orderId,
              due.map((r) => r.orderId),
            ),
          ),
        );
      let moved = 0;
      let failure: unknown;
      for (const row of due) {
        try {
          const order = await store.get(row.orderId);
          const facts = factsOf(order, row, await depositPaidAt(order));
          if (balanceLapsed(facts)) {
            await cancel(order, row);
            moved += 1;
            continue;
          }
          if (!balanceOwed(facts)) continue;
          if (row.intentId && (await recover(order))) {
            moved += 1;
            continue;
          }
          if (balanceState(facts, now) === 'overdue' && !row.overdueAt) {
            await overdue(order, balanceDueAt(facts)!);
            moved += 1;
          }
        } catch (error) {
          // Tried again at its next turn; the first failure is raised once the rest are done.
          failure ??= error;
        }
      }
      if (failure) throw failure;
      return moved;
    },
  };
}

export type OrderBalances = ReturnType<typeof createOrderBalances>;
