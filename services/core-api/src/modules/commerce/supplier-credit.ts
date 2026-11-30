// Supplier-funded buyer credit (docs/design/supplier-credit.md; TD-17): a supplier lets a
// verified business it knows buy now and pay by its terms, up to a limit. The platform keeps the
// book (the account, each order's exposure, due days, the payments the supplier records, reversals
// and reminders) and never the money: Payments holds the order in the supplier's custody with no
// money in it (D1), and the buyer pays the supplier directly. This service is the checkout's seam
// and the one that hears Payments' and delivery's word; its parts are the accounts, the
// approvals, the ledger and the reminders.
import type { KnownEvent } from '@platform/contracts';
import { AppError, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import type { OrderPayments, TradePricing } from './ports';
import { commercePriceItems, type MaterialsOrder } from './schema';
import { commerceCartLines } from './schema-marketplace';
import { createCreditAccounts } from './supplier-credit-accounts';
import { createCreditBook } from './supplier-credit-book';
import { assertTakes, createCreditLedger, type PreparedCredit } from './supplier-credit-ledger';
import { createCreditOverLimits } from './supplier-credit-over-limits';
import { createMsmeDues } from './supplier-credit-msme';
import { createCreditReminders } from './supplier-credit-reminders';
import { cappedDays, msmeMaxDays } from './msme-payment-rules';
import { standingOf, termsAccepted } from './supplier-credit-rules';
import { CREDIT_ENABLED, CREDIT_REQUIRE_ACCEPTANCE } from './supplier-credit-settings';
import {
  figuresOf,
  msmeRuleOf,
  openEntriesOf,
  overdueRuleOf,
  supplierScope,
  todayOf,
  type CreditContext,
} from './supplier-credit-store';
import type { OrderStore } from './store';

export type { PreparedCredit } from './supplier-credit-ledger';

/** The cart's answer to "may I buy this on credit?" (D4): what to show beside the ways to pay. */
export interface CartCredit {
  status:
    | 'off'
    | 'no_business'
    | 'not_allowed'
    | 'several_suppliers'
    | 'no_account'
    | 'paused'
    | 'terms'
    | 'overdue'
    | 'ready';
  supplierOrgId: string | null;
  accountId: string | null;
  limitPaise: bigint | null;
  availablePaise: bigint | null;
  termsDays: number | null;
  /** Whether the supplier decides orders over the limit at all (D7). */
  mayAsk: boolean;
}

const NONE: Omit<CartCredit, 'status'> = {
  supplierOrgId: null,
  accountId: null,
  limitPaise: null,
  availablePaise: null,
  termsDays: null,
  mayAsk: false,
};

export function createSupplierCredit(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  store: Pick<OrderStore, 'audit' | 'publish'>;
  /** Payments' view of a hold, for disputes (D11); unset, none is ever disputed. */
  payments?: Pick<OrderPayments, 'holdView'> | undefined;
  /** Network's verified businesses (D2); unset, no account can be opened. */
  trade?: Pick<TradePricing, 'buyers'> | undefined;
  names?: ((orgIds: readonly string[]) => Promise<Map<string, string>>) | undefined;
  /** Network: a supplier's Udyam number (msme-payments.md MP1); unset, none has one. */
  udyamOf?: ((orgId: string) => Promise<string | null>) | undefined;
}) {
  const { db, clock, settings } = deps;
  const ctx: CreditContext = {
    db,
    clock,
    settings,
    audit: deps.store.audit,
    publish: deps.store.publish,
  };
  const accounts = createCreditAccounts(ctx, {
    trade: deps.trade,
    names: deps.names,
    udyamOf: deps.udyamOf,
  });
  const msmeDues = createMsmeDues(ctx, { names: deps.names });
  const overLimits = createCreditOverLimits(ctx, accounts);
  const ledger = createCreditLedger(ctx, { accounts, overLimits });
  const reminders = createCreditReminders(ctx, { payments: deps.payments, names: deps.names });
  const book = createCreditBook({ db, clock, settings, accounts });
  const featureOn = () => settings.at(CREDIT_ENABLED, clock.now());

  const unavailable = () =>
    new AppError(
      'SUPPLIER_CREDIT_UNAVAILABLE',
      422,
      'This supplier’s credit is not available for this order.',
    );

  /** The suppliers whose goods the customer's cart holds: the cart's offers' sellers. */
  async function sellersOfCart(customerId: string): Promise<string[]> {
    const rows = await db
      .selectDistinct({ sellerOrgId: commercePriceItems.sellerOrgId })
      .from(commerceCartLines)
      .innerJoin(commercePriceItems, eq(commercePriceItems.id, commerceCartLines.offerId))
      .where(eq(commerceCartLines.customerId, customerId));
    return rows.map((r) => r.sellerOrgId);
  }

  return {
    accounts,
    overLimits,
    ledger,
    reminders,
    book,
    msmeDues,
    sellersOfCart,

    /**
     * D4: whether the cart's checkout may offer the supplier's credit, and why not. Reads only; the
     * checkout decides again, under the account's lock (SC2).
     */
    async availability(input: {
      customerId: string;
      buyerOrgId: string | null;
      canPlace: boolean;
    }): Promise<CartCredit> {
      if (!featureOn()) return { status: 'off', ...NONE };
      if (!input.buyerOrgId) return { status: 'no_business', ...NONE };
      if (!input.canPlace) return { status: 'not_allowed', ...NONE };
      const sellers = await sellersOfCart(input.customerId);
      if (sellers.length > 1) return { status: 'several_suppliers', ...NONE };
      const supplierOrgId = sellers[0];
      const account = supplierOrgId
        ? await accounts.between(supplierOrgId, input.buyerOrgId)
        : undefined;
      if (!supplierOrgId || !account || !(await accounts.offered(supplierOrgId)).offered) {
        return { status: 'no_account', ...NONE, supplierOrgId: supplierOrgId ?? null };
      }
      const open = await openEntriesOf(db, account.id);
      const figures = figuresOf(account, open, todayOf(ctx), overdueRuleOf(ctx, supplierOrgId));
      // MP2: the days an order placed now gets: the account's, capped for an MSME supplier.
      const maxDays = msmeMaxDays(
        msmeRuleOf(ctx),
        await accounts.udyamOf(supplierOrgId),
        account.writtenAgreement,
      );
      const known = {
        supplierOrgId,
        accountId: account.id,
        limitPaise: account.limitPaise,
        availablePaise: figures.availablePaise,
        termsDays: cappedDays(account.termsDays, maxDays),
        mayAsk: overLimits.mayAsk(supplierOrgId),
      };
      const required = settings.at(
        CREDIT_REQUIRE_ACCEPTANCE,
        clock.now(),
        supplierScope(supplierOrgId),
      );
      if (account.status !== 'active') return { status: 'paused', ...known };
      if (!termsAccepted(account, required)) return { status: 'terms', ...known };
      if (figures.blocked) return { status: 'overdue', ...known };
      return { status: 'ready', ...known };
    },

    /**
     * D5, D6, D9: everything a checkout on credit needs of the account, before anything is priced
     * held or opened at Payments: the switches, the account, its terms accepted, nothing overdue,
     * the amount available or an approval. Refusals are the design's codes. Asked again under the
     * account's lock when the checkout commits.
     */
    async preflight(input: {
      buyerOrgId: string;
      supplierOrgId: string;
      amountPaise: bigint;
      overLimitId: string | null;
    }): Promise<PreparedCredit> {
      if (!featureOn()) throw unavailable();
      const account = await accounts.between(input.supplierOrgId, input.buyerOrgId);
      if (!account || !(await accounts.takesNewOrders(account))) throw unavailable();
      if (input.overLimitId) {
        await overLimits.assertUsable(account.id, input.overLimitId, input.amountPaise);
      }
      let open = await openEntriesOf(db, account.id);
      const today = todayOf(ctx);
      // D11: an entry flagged past due is looked at in Payments before it blocks a new order.
      const late = open.filter(
        (e) => e.dueOn !== null && standingOf({ ...e, disputed: false }, today) === 'overdue',
      );
      if (late.length > 0) {
        await reminders.refreshDisputes(late);
        open = await openEntriesOf(db, account.id);
      }
      assertTakes(
        ctx,
        account,
        open,
        input.amountPaise,
        overLimits.mayAsk(input.supplierOrgId),
        input.overLimitId !== null,
      );
      return {
        accountId: account.id,
        supplierOrgId: input.supplierOrgId,
        buyerOrgId: input.buyerOrgId,
        amountPaise: input.amountPaise,
        overLimitId: input.overLimitId,
        // MP2: read here, outside the checkout's transaction; the entry is capped by it.
        udyamNumber: await accounts.udyamOf(input.supplierOrgId),
      };
    },

    /** The checkout's entries, in its transaction under the account's lock (SC2). */
    take: ledger.take,

    /** D8: an order delivered in full has its due day. */
    delivered: (tx: Tx, order: Pick<MaterialsOrder, 'id' | 'deliveredAt'>) =>
      ledger.delivered(tx, order),

    /** SC3: a checkout that lapsed unpaid gives its orders' exposure back, and its approval. */
    lapsed: (tx: Tx, checkoutId: string) => ledger.lapsed(tx, checkoutId),

    /** D12, SC3: Payments' refund of an order's hold gives that amount back, once by its id. */
    async applyPaymentEvent(tx: Tx, event: KnownEvent): Promise<void> {
      if (event.type !== 'payments.hold.refunded.v1') return;
      const data = event.data;
      if (data.purpose !== 'order' || !data.purposeRef.startsWith('mto_')) return;
      await ledger.refunded(
        tx,
        data.purposeRef,
        data.holdId,
        data.refundId,
        BigInt(data.amountPaise),
      );
    },

    /**
     * The sweep: approvals past their hours expire, delivered orders are given their due day (the
     * delivery hook's backstop) and reminders go out. Returns how many things it moved.
     */
    async sweep(): Promise<number> {
      let moved = await overLimits.expireDue();
      for (const { orderId, deliveredAt } of await ledger.undated(50)) {
        await db.transaction((tx) => ledger.delivered(tx, { id: orderId, deliveredAt }));
        moved += 1;
      }
      return moved + (await reminders.sweep());
    },
  };
}

export type SupplierCredit = ReturnType<typeof createSupplierCredit>;
