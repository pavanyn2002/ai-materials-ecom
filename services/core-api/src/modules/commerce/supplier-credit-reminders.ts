// Due-date reminders (docs/design/supplier-credit.md D11, D13, SC6; TD-17): a sweep that tells the
// buying business what it owes its supplier on credit, on the days the supplier's settings name
// around each entry's due day, once each. The balance is the one read under the entry's lock when
// the reminder is written to the outbox, and none goes for an entry paid, reversed in full or
// disputed. The platform sends a reminder and nothing else: it never collects or chases.
import { SupplierCreditReminderV1 } from '@platform/contracts';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { OrderPayments } from './ports';
import {
  commerceSupplierCreditAccounts,
  commerceSupplierCreditEntries,
  type CreditEntry,
} from './schema-supplier-credit';
import {
  CREDIT_ENABLED,
  CREDIT_REMINDERS_ENABLED,
  CREDIT_REMINDER_OFFSETS,
} from './supplier-credit-settings';
import { msmeOffsets } from './msme-payment-rules';
import { owedOn, reminderPlan, standingOf, validOffsets } from './supplier-credit-rules';
import {
  aggregateOf,
  lockAccount,
  msmeRuleOf,
  patchEntry,
  supplierScope,
  todayOf,
  type CreditContext,
} from './supplier-credit-store';

const SWEEP_BATCH = 100;

export function createCreditReminders(
  ctx: CreditContext,
  deps: {
    payments?: Pick<OrderPayments, 'holdView'> | undefined;
    names?: ((orgIds: readonly string[]) => Promise<Map<string, string>>) | undefined;
  },
) {
  const { db, clock, settings } = ctx;

  /**
   * D13 and FG-03's MP4: the offsets an entry is reminded on: its supplier's (none when it switched
   * them off), and for an MSME order the warning before its due day as well.
   */
  function offsetsOf(entry: Pick<CreditEntry, 'udyamNumber'>, supplierOrgId: string): number[] {
    const now = clock.now();
    const scope = supplierScope(supplierOrgId);
    const own = settings.at(CREDIT_REMINDERS_ENABLED, now, scope)
      ? settings.at(CREDIT_REMINDER_OFFSETS, now, scope)
      : [];
    const supplier = validOffsets(own) ? own : [];
    const msme = msmeRuleOf(ctx);
    return msmeOffsets(supplier, msme.enabled && entry.udyamNumber !== null, msme.warnDaysBefore);
  }

  /** D11: whether the entry's hold carries an open dispute at Payments, as it is now; null: unknown. */
  async function disputedNow(holdId: string): Promise<boolean | null> {
    if (!deps.payments?.holdView) return null;
    try {
      return (await deps.payments.holdView(holdId)).disputes.length > 0;
    } catch {
      return null;
    }
  }

  /** The dispute flag kept on the entry as last seen, set without disturbing writers (D11). */
  async function keepDisputeFlag(entry: CreditEntry, disputed: boolean): Promise<void> {
    if (entry.disputed === disputed) return;
    await db
      .update(commerceSupplierCreditEntries)
      .set({
        disputed,
        version: sql`${commerceSupplierCreditEntries.version} + 1`,
        updatedAt: clock.now(),
      })
      .where(eq(commerceSupplierCreditEntries.id, entry.id));
  }

  /** One entry's reminder, if one is owed, written in a transaction under its locks. */
  async function remind(entryId: string, supplierName: string): Promise<boolean> {
    return db.transaction(async (tx) => {
      const [found] = await tx
        .select({ accountId: commerceSupplierCreditEntries.accountId })
        .from(commerceSupplierCreditEntries)
        .where(eq(commerceSupplierCreditEntries.id, entryId));
      if (!found) return false;
      const account = await lockAccount(tx, found.accountId);
      const [entry] = await tx
        .select()
        .from(commerceSupplierCreditEntries)
        .where(eq(commerceSupplierCreditEntries.id, entryId))
        .for('update');
      if (!entry || entry.status !== 'open' || entry.disputed || entry.dueOn === null) return false;
      const owed = owedOn(entry);
      if (owed <= 0n) return false;
      const offsets = offsetsOf(entry, account.supplierOrgId);
      if (offsets.length === 0) return false;
      const today = todayOf(ctx);
      const plan = reminderPlan(entry.dueOn, today, offsets, entry.remindedOffsets);
      if (plan.send === null) return false;
      await ctx.publish(tx, SupplierCreditReminderV1, {
        accountId: account.id,
        entryId: entry.id,
        orderId: entry.orderId,
        supplierOrgId: account.supplierOrgId,
        buyerOrgId: account.buyerOrgId,
        supplierName,
        owedPaise: String(owed),
        dueOn: entry.dueOn,
        offsetDays: plan.send,
        overdue: standingOf(entry, today) === 'overdue',
        // MP4: the supplier is an MSME: the buyer's words say the Act's day and the tax at stake.
        msme: entry.udyamNumber !== null,
      });
      await patchEntry(ctx, tx, entry, { remindedOffsets: plan.passed });
      await ctx.audit(
        tx,
        null,
        'commerce.supplier_credit.reminded',
        aggregateOf(entry.id, 'supplier_credit_entry'),
        {
          offsetDays: plan.send,
          owedPaise: String(owed),
        },
      );
      return true;
    });
  }

  return {
    /**
     * The sweep, least recently looked at first: each open entry with a due day, whose supplier's
     * reminders are on, is looked at once per pass. Returns how many reminders were written.
     * Payments being down leaves the dispute check unknown, and the entry waits for its next turn.
     */
    async sweep(): Promise<number> {
      const now = clock.now();
      if (!settings.at(CREDIT_ENABLED, now)) return 0;
      const batch = await db
        .select({
          entry: commerceSupplierCreditEntries,
          supplierOrgId: commerceSupplierCreditAccounts.supplierOrgId,
        })
        .from(commerceSupplierCreditEntries)
        .innerJoin(
          commerceSupplierCreditAccounts,
          eq(commerceSupplierCreditAccounts.id, commerceSupplierCreditEntries.accountId),
        )
        .where(
          and(
            eq(commerceSupplierCreditEntries.status, 'open'),
            sql`${commerceSupplierCreditEntries.dueOn} is not null`,
          ),
        )
        .orderBy(
          asc(commerceSupplierCreditEntries.updatedAt),
          asc(commerceSupplierCreditEntries.id),
        )
        .limit(SWEEP_BATCH);
      if (batch.length === 0) return 0;
      await db
        .update(commerceSupplierCreditEntries)
        .set({ updatedAt: now })
        .where(
          inArray(
            commerceSupplierCreditEntries.id,
            batch.map((b) => b.entry.id),
          ),
        );
      const today = todayOf(ctx);
      const names = deps.names
        ? await deps
            .names([...new Set(batch.map((b) => b.supplierOrgId))])
            .catch(() => new Map<string, string>())
        : new Map<string, string>();
      let sent = 0;
      for (const { entry, supplierOrgId } of batch) {
        const offsets = offsetsOf(entry, supplierOrgId);
        if (offsets.length === 0 || entry.dueOn === null) continue;

        if (reminderPlan(entry.dueOn, today, offsets, entry.remindedOffsets).send === null)
          continue;
        const disputed = await disputedNow(entry.holdId);
        if (disputed === null) continue;
        await keepDisputeFlag(entry, disputed);
        if (disputed) continue;
        if (await remind(entry.id, names.get(supplierOrgId) ?? 'your supplier')) sent += 1;
      }
      return sent;
    },

    /** D9, D11: the entries' dispute flags refreshed from Payments, as the checkout looks at them. */
    async refreshDisputes(entries: readonly CreditEntry[]): Promise<void> {
      for (const entry of entries) {
        const disputed = await disputedNow(entry.holdId);
        if (disputed !== null) await keepDisputeFlag(entry, disputed);
      }
    },
  };
}

export type CreditReminders = ReturnType<typeof createCreditReminders>;
