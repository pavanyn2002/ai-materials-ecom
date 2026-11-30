// A seller order's money for its buyer, its supplier and Ops, and its check against Payments
// (docs/design/payment-visibility.md; plan TD-12). The views read Commerce's order and
// Payments' hold, refunds and payouts and move nothing (I1). The check keeps what disagrees with
// the time it began, opens and clears Ops' `payment_mismatch` exception, and hands a stuck return
// refund back to the returns' own recovery once (Y7); nothing else moves money.
import { AppError, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, gte, inArray, isNull, lte, notInArray, or, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import type { OrderExceptions } from './order-exceptions';
import {
  carryForward,
  findingsNote,
  firstSeenOf,
  findingsOf,
  matured,
  stuckRefund,
  type CheckReturn,
  type StoredFinding,
} from './payment-check-rules';
import {
  BUYER_SEES_EXTRAS,
  CHECK_DAYS,
  MISMATCH_GRACE_MINUTES,
  PAYOUT_WAIT_HOURS,
  RECOVER_STUCK_REFUNDS,
  REFUND_WAIT_DAYS,
  RELEASE_WAIT_HOURS,
  SUPPLIER_SEES_DISPUTE_REASON,
} from './payment-settings';
import {
  buyerPayment,
  disputeReasons,
  documentsFor,
  supplierPayout,
  type BuyerPayment,
  type DisputeReason,
  type HoldFact,
  type PayoutFact,
  type SupplierPayout,
} from './payment-status-rules';
import type { PayoutRecoveries } from './payout-recoveries';
import type { CheckoutTransfers } from './checkout-transfer';
import type { OrderInvoice, OrderInvoices, OrderPayments } from './ports';
import type { LineReceived } from './receiving-rules';
import { materialsOrders, type MaterialsOrder } from './schema';
import { commerceOrderExceptions, commerceOrderExtras } from './schema-fulfilment';
import {
  commerceCheckouts,
  commerceReturns,
  type CheckoutPayWith,
  type Return,
} from './schema-marketplace';
import {
  commerceOrderPartReleases,
  commercePaymentChecks,
  type OrderPartRelease,
  type PayoutRecovery,
} from './schema-payments';
import { moneyFigures, type MoneyFigures } from './deposit-rules';
import { fullHoldPaise, type BalanceView, type OrderBalances } from './order-balances';
import type { Actor, OrderStore } from './store';
import type { CreditAccounts, OrderCredit } from './supplier-credit-accounts';

/** Orders the sweep checks a pass, and how soon one checked is looked at again. */
const SWEEP_BATCH = 50;
const RECHECK_AFTER_MS = 15 * 60_000;
const DAY_MS = 86_400_000;
const KIND = 'payment_mismatch' as const;
/** A customer's return or credit live in Commerce (receiving.ts's RETURN_HOLDING). */
const RETURN_LIVE = ['requested', 'picked_up', 'received', 'refunding', 'replacing'];

const paymentsDown = () =>
  new AppError('PAYMENTS_UNAVAILABLE', 503, 'Payments are unavailable; try again shortly.');

const isCustomerReturn = (r: Pick<Return, 'kind'>) => r.kind === 'return' || r.kind === 'shortfall';

/** A document as a party sees it. */
export interface PaymentDocument {
  id: string;
  number: string;
  kind: string;
  totalPaise: bigint;
  issuedAt: Date;
  documentMediaId: string | null;
}

export interface BuyerPaymentView extends BuyerPayment, Omit<MoneyFigures, 'outstandingPaise'> {
  /** partial-payments.md D11 (TD-16): the order's balance; null when placed without a deposit. */
  balance: BalanceView | null;
  orderId: string;
  checkoutId: string;
  paymentRef: string;
  /** How the checkout is paid (TD-13: a bank transfer's account; material-bank-transfer.md T12). */
  method: CheckoutPayWith;
  /** While it waits for payment: when its time to pay (a transfer's account) ends; else null. */
  payBy: Date | null;
  documents: PaymentDocument[];
  /** supplier-credit.md §4 (TD-17): an order on the supplier's credit: what is owed and when. */
  supplierCredit: OrderCredit | null;
}

export interface SupplierPayoutView extends SupplierPayout {
  orderId: string;
  paidAt: Date | null;
  deliveredAt: Date | null;
  releaseAt: Date | null;
  releasedAt: Date | null;
  /** Why the money waits; empty when hidden by the buying business (Y2). */
  reasons: { reason: DisputeReason; since: Date }[];
  reasonsShown: boolean;
  /** Receiving's quantities that hold the money, line by line (Y2, Y9). */
  disputedLines: {
    lineNo: number;
    held: number;
    short: number;
    damaged: number;
    rejected: number;
  }[];
  recoveries: PayoutRecovery[];
  /**
   * FG-12 (money-edges.md M1): the accepted goods paid out while the rest waited, oldest first:
   * the units of each line and what each part took out of the hold.
   */
  partReleases: {
    seq: number;
    status: OrderPartRelease['status'];
    releasedPaise: bigint;
    releasedAt: Date | null;
    lines: { lineNo: number; quantity: number }[];
  }[];
  documents: PaymentDocument[];
  /**
   * partial-payments.md D11 (TD-16): what the buyer still owes on it and by when, without any
   * payment detail; null when placed without a deposit.
   */
  balance: Pick<BalanceView, 'balancePaise' | 'dueRule' | 'dueAt' | 'state' | 'paidAt'> | null;
  /** supplier-credit.md §4 (TD-17): on the supplier's own credit, the buyer pays it directly. */
  supplierCredit: OrderCredit | null;
}

export interface CheckResult {
  checkedAt: Date;
  findings: StoredFinding[];
  /** Those old enough to count (Y5). */
  counted: StoredFinding[];
  /** A stuck refund handed back by this check (Y7). */
  recovered: boolean;
}

export function createPaymentVisibility(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  store: OrderStore;
  payments: OrderPayments;
  invoices: OrderInvoices;
  exceptions: Pick<OrderExceptions, 'open' | 'clearOpen' | 'retried'>;
  recoveries: PayoutRecoveries;
  receiving: {
    lineTotals(orderIds: readonly string[], exec?: Db | Tx): Promise<Map<string, LineReceived[]>>;
  };
  returns: {
    lockReturn(tx: Tx, id: string): Promise<Return>;
    recoverFailedRefund(
      tx: Tx,
      data: { holdId: string; amountPaise: bigint; failureCode: string; refundId: string },
    ): Promise<boolean>;
  };
  /** TD-13: what reached a bank-transfer checkout's account, for Ops' view (T12). */
  transfers?: Pick<CheckoutTransfers, 'forOps'> | undefined;
  /** TD-16: each order's balance (partial-payments.md D11); unset, no order has one. */
  balances?: Pick<OrderBalances, 'viewOf'> | undefined;
  /** TD-17: an order's entry on the supplier's credit; unset, no order is on credit. */
  credit?: Pick<CreditAccounts, 'ofOrder'> | undefined;
}) {
  const { db, clock, settings, store, payments, invoices, exceptions, recoveries } = deps;
  const aggregate = (order: MaterialsOrder) => ({ type: 'materials_order', id: order.id });

  async function holdOf(order: MaterialsOrder): Promise<HoldFact> {
    if (!payments.holdView) throw paymentsDown();
    return payments.holdView(order.holdId);
  }

  /** The released hold's payouts; none before release, but a part release's (FG-12, M1). */
  async function payoutsOf(
    order: MaterialsOrder,
    hold: HoldFact,
    parts: readonly OrderPartRelease[] = [],
  ): Promise<PayoutFact[]> {
    const partsPaid = parts.some((p) => p.status === 'released') && payments.payoutsOfHold;
    if (hold.status !== 'releasing' && hold.status !== 'released' && !partsPaid) return [];
    const list =
      partsPaid && payments.payoutsOfHold
        ? await payments.payoutsOfHold(order.holdId)
        : ((await payments.releasedWith(order.holdId))?.payouts ?? []);
    return list.map((p) => ({
      id: p.id,
      amountPaise: p.amountPaise,
      status: p.status,
      createdAt: p.createdAt ?? null,
      instructedAt: p.instructedAt ?? null,
      settledAt: p.settledAt,
      transferRef: p.transferRef ?? null,
      utr: p.utr ?? null,
      waiting: p.waiting ?? false,
    }));
  }

  const returnsOf = (orderId: string, exec: Db | Tx = db) =>
    exec
      .select()
      .from(commerceReturns)
      .where(eq(commerceReturns.orderId, orderId))
      .orderBy(asc(commerceReturns.createdAt), asc(commerceReturns.id));

  async function checkoutOf(order: MaterialsOrder) {
    const [row] = await db
      .select()
      .from(commerceCheckouts)
      .where(eq(commerceCheckouts.id, order.checkoutId ?? ''));
    if (!row) throw new AppError('NOT_FOUND', 404, 'No such order.');
    return row;
  }

  const buyerScope = (buyerOrgId: string | null) =>
    buyerOrgId ? `party:${buyerOrgId}` : undefined;

  async function documentsOf(order: MaterialsOrder, party: 'buyer' | 'supplier') {
    const list = await invoices.forHold(order.holdId);
    return documentsFor<OrderInvoice>(party, list).map((i): PaymentDocument => ({
      id: i.id,
      number: i.number,
      kind: i.kind,
      totalPaise: BigInt(i.totalPaise),
      issuedAt: new Date(i.issuedAt),
      documentMediaId: i.documentMediaId,
    }));
  }

  /** Y1: returns and credits whose goods are back and whose refund is not asked at Payments now. */
  const waitingOf = (rows: readonly Return[]) =>
    rows
      .filter((r) => isCustomerReturn(r) && r.status === 'received' && r.outcome === 'refund')
      .map((r) => ({
        ref: r.id,
        amountPaise: r.refundPaise,
        since: r.refundFailedAt ?? r.receivedAt ?? r.createdAt,
      }));

  async function extrasOf(orderId: string): Promise<bigint> {
    const [row] = await db
      .select({ total: sql<string>`coalesce(sum(${commerceOrderExtras.amountPaise}), 0)` })
      .from(commerceOrderExtras)
      .where(
        and(eq(commerceOrderExtras.orderId, orderId), eq(commerceOrderExtras.status, 'approved')),
      );
    return BigInt(row?.total ?? '0');
  }

  /** supplier-credit.md §4: the order's entry, for a checkout placed on the supplier's credit. */
  const creditOf = async (order: MaterialsOrder, payWith: CheckoutPayWith) =>
    payWith === 'supplier_credit' ? ((await deps.credit?.ofOrder(order.id)) ?? null) : null;

  /** Y1, Y3: the buyer's view. Payments is read once the checkout is paid. */
  async function buyerView(order: MaterialsOrder): Promise<BuyerPaymentView> {
    const checkout = await checkoutOf(order);
    const now = clock.now();
    let hold: HoldFact | null = null;
    let rows: Return[] = [];
    let extras = 0n;
    let documents: PaymentDocument[] = [];
    const balance = (await deps.balances?.viewOf(order)) ?? null;
    if (checkout.status === 'paid') {
      [hold, rows, extras, documents] = await Promise.all([
        holdOf(order),
        returnsOf(order.id),
        settings.at(BUYER_SEES_EXTRAS, now, buyerScope(checkout.buyerOrgId))
          ? extrasOf(order.id)
          : Promise.resolve(0n),
        documentsOf(order, 'buyer'),
      ]);
    }
    const view = buyerPayment({
      checkout: {
        status: checkout.status,
        createdAt: checkout.createdAt,
        paidAt: checkout.paidAt,
        lapsedAt: checkout.lapsedAt,
        intentId: checkout.intentId,
      },
      orderPaise:
        order.amountPaise + order.freightPaise + order.freightGstPaise - order.contributionPaise,
      refunds: hold?.refunds ?? [],
      waiting: waitingOf(rows),
      extrasPaise: extras,
    });
    // partial-payments.md D11, P-I5: paid, allocated, unapplied, refundable and outstanding, each
    // its own figure. A balance not paid was never paid; one still owed is what is outstanding.
    const owed =
      balance && (balance.state === 'due' || balance.state === 'overdue')
        ? balance.balancePaise
        : 0n;
    const unpaid = balance && balance.state !== 'paid' ? balance.balancePaise : 0n;
    const figures = moneyFigures({
      hold,
      contributionPaise: order.contributionPaise,
      balanceOwedPaise: owed,
    });
    return {
      ...view,
      paidPaise: view.paidPaise > unpaid ? view.paidPaise - unpaid : 0n,
      outstandingPaise: checkout.status === 'paid' ? owed : view.outstandingPaise,
      allocatedPaise: figures.allocatedPaise,
      unappliedPaise: figures.unappliedPaise,
      refundablePaise: figures.refundablePaise,
      balance,
      orderId: order.id,
      checkoutId: checkout.id,
      paymentRef: checkout.intentId,
      method: checkout.payWith,
      payBy: checkout.status === 'pending_payment' ? checkout.expiresAt : null,
      documents,
      supplierCredit: await creditOf(order, checkout.payWith),
    };
  }

  /** Y2, Y3, Y8: the supplier's view; Ops' (`forOps`) always shows why the money waits. */
  async function supplierView(order: MaterialsOrder, forOps = false): Promise<SupplierPayoutView> {
    const checkout = await checkoutOf(order);
    const now = clock.now();
    const hold = await holdOf(order);
    const balance = (await deps.balances?.viewOf(order)) ?? null;
    const parts = await db
      .select()
      .from(commerceOrderPartReleases)
      .where(eq(commerceOrderPartReleases.orderId, order.id))
      .orderBy(asc(commerceOrderPartReleases.seq));
    const [payouts, rows, owed, documents, received, claim] = await Promise.all([
      payoutsOf(order, hold, parts),
      returnsOf(order.id),
      recoveries.ofOrder(order.id),
      documentsOf(order, 'supplier'),
      deps.receiving.lineTotals([order.id]),
      order.status === 'claimed' ? store.claimOf(order.id) : Promise.resolve(undefined),
    ]);
    const live = rows.find((r) => isCustomerReturn(r) && RETURN_LIVE.includes(r.status));
    const reasons = disputeReasons(order.id, hold.disputes, {
      claimSince: order.status === 'claimed' ? (claim?.createdAt ?? order.updatedAt) : null,
      returnSince: live?.createdAt ?? null,
    });
    const view = supplierPayout({
      order: {
        status: order.status,
        amountPaise: order.amountPaise,
        deliveredAt: order.deliveredAt,
        releaseAt: order.releaseAt,
      },
      hold,
      reasons,
      payouts,
      owedBackPaise: owed
        .filter((o) => o.status === 'open')
        .reduce((acc, o) => acc + o.amountPaise, 0n),
    });
    const shown =
      forOps || settings.at(SUPPLIER_SEES_DISPUTE_REASON, now, buyerScope(checkout.buyerOrgId));
    const lines = received.get(order.id) ?? [];
    return {
      ...view,
      orderId: order.id,
      paidAt: checkout.paidAt,
      deliveredAt: order.deliveredAt,
      releaseAt: order.releaseAt,
      releasedAt: order.releasedAt,
      reasons: shown ? reasons : [],
      reasonsShown: shown,
      disputedLines: shown
        ? lines
            .filter((l) => l.held + l.short + l.damaged + l.rejected > 0)
            .map((l) => ({
              lineNo: l.lineNo,
              held: l.held,
              short: l.short,
              damaged: l.damaged,
              rejected: l.rejected,
            }))
        : [],
      recoveries: owed,
      partReleases: parts
        .filter((p) => p.status !== 'refused')
        .map((p) => ({
          seq: p.seq,
          status: p.status,
          releasedPaise: p.releasedPaise,
          releasedAt: p.releasedAt,
          lines: p.lines.map((l) => ({ lineNo: l.lineNo, quantity: l.quantity })),
        })),
      documents,
      balance: balance
        ? {
            balancePaise: balance.balancePaise,
            dueRule: balance.dueRule,
            dueAt: balance.dueAt,
            state: balance.state,
            paidAt: balance.paidAt,
          }
        : null,
      supplierCredit: await creditOf(order, checkout.payWith),
    };
  }

  async function checkRowOf(orderId: string, exec: Db | Tx = db) {
    const [row] = await exec
      .select()
      .from(commercePaymentChecks)
      .where(eq(commercePaymentChecks.orderId, orderId));
    return row ?? null;
  }

  const asCheckReturn = (r: Return): CheckReturn => ({
    id: r.id,
    kind: r.kind,
    status: r.status,
    refundPaise: r.refundPaise,
    refundFailureCode: r.refundFailureCode,
    refundId: r.refundId,
  });

  /**
   * Y7: a stuck return refund handed back once, in its own transaction; audited. True when it
   * moved one. The hold is read again under the return's lock and the refund handed back is the
   * return's current attempt's (its id, kept since 0186): a refund asked again meanwhile is at
   * Payments before the return shows `refunding`, and a late event of the handed-back refund is
   * not the current attempt's, so neither moves it twice (I5).
   */
  async function recoverStuck(order: MaterialsOrder, returnId: string) {
    return db.transaction(async (tx) => {
      const locked = await deps.returns.lockReturn(tx, returnId);
      if (locked.status !== 'refunding') return null;
      const stuck = stuckRefund([asCheckReturn(locked)], await holdOf(order));
      if (!stuck) return null;
      const moved = await deps.returns.recoverFailedRefund(tx, {
        holdId: order.holdId,
        amountPaise: stuck.ret.refundPaise,
        failureCode: stuck.failureCode,
        refundId: stuck.refundId,
      });
      if (!moved) return null;
      await store.audit(tx, null, 'commerce.payment_check.refund_recovered', aggregate(order), {
        returnId: stuck.ret.id,
        refundId: stuck.refundId,
        failureCode: stuck.failureCode.slice(0, 60),
      });
      return stuck.ret.id;
    });
  }

  /** Y8: a return marked paid out before recoveries existed gets its recovery, once. */
  async function backfillRecoveries(order: MaterialsOrder, rows: readonly Return[]) {
    const paidOut = rows.filter(
      (r) => isCustomerReturn(r) && r.refundFailureCode === 'PAID_OUT' && r.status === 'received',
    );
    if (paidOut.length === 0) return;
    await db.transaction(async (tx) => {
      for (const r of paidOut) await recoveries.open(tx, order, r);
    });
  }

  /** The order looked at now though nothing could be checked: it waits behind the others. */
  async function stamp(orderId: string, now: Date) {
    await db
      .insert(commercePaymentChecks)
      .values({ orderId, findings: [], checkedAt: now, recovered: 0, version: 1, updatedAt: now })
      .onConflictDoUpdate({
        target: commercePaymentChecks.orderId,
        set: { checkedAt: now, updatedAt: now },
      });
  }

  /** Y4 to Y7: one order checked now; `actor` is Ops' recheck (its history), null the sweep's. */
  async function check(order: MaterialsOrder, actor: Actor | null): Promise<CheckResult> {
    const now = clock.now();
    const grace = settings.at(MISMATCH_GRACE_MINUTES, now);
    const waits = {
      releaseHours: settings.at(RELEASE_WAIT_HOURS, now),
      payoutHours: settings.at(PAYOUT_WAIT_HOURS, now),
      refundDays: settings.at(REFUND_WAIT_DAYS, now),
    };
    const [checkout] = await db
      .select({ status: commerceCheckouts.status })
      .from(commerceCheckouts)
      .where(eq(commerceCheckouts.id, order.checkoutId ?? ''));
    /** Payments and Commerce read now, and what disagrees between them. */
    const read = async () => {
      const hold = await holdOf(order);
      const payouts = await payoutsOf(order, hold);
      const rows = await returnsOf(order.id);
      const current = await store.get(order.id);
      const balance = (await deps.balances?.viewOf(current)) ?? null;
      const found = findingsOf({
        now,
        order: { id: current.id, status: current.status, releaseAt: current.releaseAt },
        paid: checkout?.status === 'paid',
        claimLive: current.status === 'claimed',
        returns: rows.map(asCheckReturn),
        hold,
        payouts,
        waits,
        ...(balance
          ? {
              balance: {
                status:
                  balance.state === 'paid'
                    ? ('paid' as const)
                    : balance.state === 'cancelled'
                      ? ('cancelled' as const)
                      : ('due' as const),
                owed: balance.state === 'due' || balance.state === 'overdue',
                fullPaise: fullHoldPaise(current),
                balancePaise: balance.balancePaise,
              },
            }
          : {}),
      });
      return { hold, rows, current, found };
    };
    let state = await read();
    // Y7: a stuck refund is handed back only once its failure has been seen for the grace, as
    // any finding counts (review 1); then everything is read again (review 5).
    let recovered: string | null = null;
    if (settings.at(RECOVER_STUCK_REFUNDS, now)) {
      const before = await checkRowOf(order.id);
      const seen = matured(carryForward(before?.findings ?? [], state.found, now), now, grace);
      const stuck = stuckRefund(state.rows.map(asCheckReturn), state.hold);
      if (stuck && seen.some((f) => f.code === 'refund_failed' && f.ref === stuck.refundId)) {
        recovered = await recoverStuck(order, stuck.ret.id);
        if (recovered) state = await read();
      }
    }
    await backfillRecoveries(order, state.rows);
    const { current, found } = state;

    return db.transaction(async (tx) => {
      await tx
        .insert(commercePaymentChecks)
        .values({
          orderId: order.id,
          findings: [],
          checkedAt: now,
          recovered: 0,
          version: 1,
          updatedAt: now,
        })
        .onConflictDoNothing();
      const [row] = await tx
        .select()
        .from(commercePaymentChecks)
        .where(eq(commercePaymentChecks.orderId, order.id))
        .for('update');
      const findings = carryForward(row!.findings, found, now);
      const counted = matured(findings, now, grace);
      await tx
        .update(commercePaymentChecks)
        .set({
          findings,
          checkedAt: now,
          cleanAt: findings.length === 0 ? now : row!.cleanAt,
          recovered: row!.recovered + (recovered ? 1 : 0),
          version: row!.version + 1,
          updatedAt: now,
        })
        .where(eq(commercePaymentChecks.orderId, order.id));
      const detail = { before: row!.findings.length, after: findings.length };
      if (counted.length > 0) {
        // When first seen, not when it began (review 2): one seen afresh after the exception
        // was cleared is a new occurrence; one a person closed while it lasted stays closed.
        const opened = await exceptions.open(tx, {
          order: current,
          kind: KIND,
          source: 'reported',
          since: firstSeenOf(counted),
          note: findingsNote(counted),
          actor: null,
        });
        if (opened.opened) {
          await store.audit(tx, null, 'commerce.payment_check.mismatch', aggregate(current), {
            codes: counted.map((f) => f.code).join(','),
          });
        }
        if (actor)
          await exceptions.retried(tx, order.id, KIND, actor, detail, findingsNote(counted));
      }
      // Y7: the handover in the open exception's history, when there is one (review 5).
      if (recovered) {
        await exceptions.retried(tx, order.id, KIND, null, {
          code: 'refund_failed',
          outcome: 'recovered',
          returnId: recovered,
        });
      }
      if (counted.length === 0) {
        if (actor) await exceptions.retried(tx, order.id, KIND, actor, detail);
        await exceptions.clearOpen(tx, order.id, KIND);
      }
      if (actor) {
        await store.audit(
          tx,
          actor,
          'commerce.payment_check.rechecked',
          aggregate(current),
          detail,
        );
      }
      return { checkedAt: now, findings, counted, recovered: recovered !== null };
    });
  }

  return {
    buyerView,
    supplierView: (order: MaterialsOrder) => supplierView(order),
    check,
    checkRowOf,

    /** Ops' view: both sides, the latest check, its open exception and the recoveries. */
    async opsView(order: MaterialsOrder) {
      const [buyer, supplier, row, open, transfer] = await Promise.all([
        buyerView(order),
        supplierView(order, true),
        checkRowOf(order.id),
        db
          .select({ id: commerceOrderExceptions.id })
          .from(commerceOrderExceptions)
          .where(
            and(
              eq(commerceOrderExceptions.orderId, order.id),
              eq(commerceOrderExceptions.kind, KIND),
              eq(commerceOrderExceptions.status, 'open'),
            ),
          ),
        // TD-13 (T12): a bank-transfer checkout's credits, each with what became of it.
        deps.transfers
          ? checkoutOf(order).then((c) => deps.transfers!.forOps(c))
          : Promise.resolve(null),
      ]);
      // TD-16 (D11): the payments that funded the hold, once anything is paid.
      const holdPayments =
        buyer.state === 'initiated' || buyer.state === 'failed'
          ? []
          : ((await payments.holdView?.(order.holdId))?.payments ?? []);
      return {
        buyer,
        supplier,
        check: row,
        exceptionId: open[0]?.id ?? null,
        transfer,
        holdPayments,
      };
    },

    /**
     * Y6: a batch of marketplace orders, least recently checked first (never checked before any);
     * settled ones only within `check_days` of their last change. Payments down ends the pass;
     * one order's other failure is kept and raised once the rest are done. TD-13 (T12): a bank-
     * transfer checkout's cancelled orders too, within `check_days`, since a late transfer's
     * return is filed under its first part's hold.
     */
    async sweep(): Promise<number> {
      const now = clock.now();
      const recent = new Date(now.getTime() - settings.at(CHECK_DAYS, now) * DAY_MS);
      const due = await db
        .select({ order: materialsOrders })
        .from(materialsOrders)
        .leftJoin(commercePaymentChecks, eq(commercePaymentChecks.orderId, materialsOrders.id))
        .where(
          and(
            eq(materialsOrders.kind, 'marketplace'),
            or(
              notInArray(materialsOrders.status, ['pending_payment', 'cancelled']),
              and(
                eq(materialsOrders.status, 'cancelled'),
                inArray(
                  materialsOrders.checkoutId,
                  db
                    .select({ id: commerceCheckouts.id })
                    .from(commerceCheckouts)
                    .where(eq(commerceCheckouts.payWith, 'bank_transfer')),
                ),
              ),
            ),
            or(
              notInArray(materialsOrders.status, ['released', 'refunded', 'cancelled']),
              gte(materialsOrders.updatedAt, recent),
            ),
            or(
              isNull(commercePaymentChecks.checkedAt),
              lte(commercePaymentChecks.checkedAt, new Date(now.getTime() - RECHECK_AFTER_MS)),
            ),
          ),
        )
        .orderBy(
          sql`${commercePaymentChecks.checkedAt} asc nulls first`,
          asc(materialsOrders.updatedAt),
        )
        .limit(SWEEP_BATCH);
      let checked = 0;
      const failed: string[] = [];
      for (const { order } of due) {
        try {
          await check(order, null);
          checked += 1;
        } catch (error) {
          if (error instanceof AppError && error.code === 'PAYMENTS_UNAVAILABLE') break;
          // Payments refused to read this hold: it is looked at again after the others.
          if (error instanceof AppError && error.status < 500) {
            await stamp(order.id, now);
            continue;
          }
          failed.push(`${order.id}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (failed.length > 0) throw new Error(`payment check failed: ${failed.join('; ')}`);
      return checked;
    },
  };
}

export type PaymentVisibility = ReturnType<typeof createPaymentVisibility>;
