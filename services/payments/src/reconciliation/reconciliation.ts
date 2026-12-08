// Settlement import and daily reconciliation (payments-ledger.md §9, §10, I4, I7; ADR-0012).
// Import stores the aggregator's report for a day that is over, matches each line to a ledger
// record and posts F5 and F8. A run then opens a break for every disagreement, one run per day,
// and Finance explains or writes it off.
// Providers from the console (adaptability.md §8, R3-33): reconciliation runs per aggregator
// instance: each one in force (the environment's and each instance) has its own settlement
// reports, imported from it; the day's run checks every line and record, and the escrow balance
// against what the aggregators in force report together.
import { ReconciliationBreakFoundV1 } from '@platform/contracts';
import { AppError, newId, type Clock } from '@platform/kernel';
import { emitMetric, type Logger } from '@platform/kernel/logger';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  like,
  lte,
  notExists,
  sql,
  type Column,
} from 'drizzle-orm';
import {
  holds,
  journalEntries,
  paymentIntents,
  payouts,
  postings,
  reconciliationBreaks,
  reconciliationRuns,
  refunds,
  settlementLines,
  settlementReports,
  subMerchants,
  type BreakKind,
} from '../db/schema';
import { paFeeEntry, platformSettledEntry } from '../holds/flows';
import type { BillingService } from '../billing/subscriptions';
import { audit, isUniqueViolation, openBreak, type Actor } from '../holds/shared';
import { balanceOf, postEntry, trialBalance } from '../ledger/journal';
import { kindProviders, type KindProviders } from '../provider-instances';
import { ProviderUnavailableError, type PaymentProvider } from '../providers/types';
import { LIMIT_DEFAULTS, shippedLimits, type LimitKey, type Limits } from '../limits';
import { levyPostingDrift } from '../invoices/levy-postings';
import { unpayable } from '../releases/submerchants';
import { repairWithholdingTotals, withholdingTotalsDrift } from '../releases/withholding-totals';

/** How long the aggregator has to report a ledger record before it counts as missing. */
// `finance.reconciliation.grace_days` (2), `…lookback_days` (30), `…run_after_minutes_ist` (06:30,
// once the aggregator's report for yesterday is out) and `…payout_wait_hours` (24: a payout
// pending that long with nothing happening to it reaches Finance as a break, SVC-17) live on
// core-api's register (configuration.md S3, limits.ts).
export const GRACE_DAYS = LIMIT_DEFAULTS['finance.reconciliation.grace_days'];
export const PAYOUT_WAIT_HOURS = LIMIT_DEFAULTS['finance.reconciliation.payout_wait_hours'];
const DAY_MS = 24 * 60 * 60_000;
const IST_OFFSET_MS = 330 * 60_000;

export type Line = typeof settlementLines.$inferSelect;
export type Run = typeof reconciliationRuns.$inferSelect;
export type Break = typeof reconciliationBreaks.$inferSelect;
type Matched = {
  type: 'capture' | 'refund' | 'payout' | 'subscription_charge';
  id: string;
  amountPaise: bigint;
};

/** The IST calendar day of a moment, `YYYY-MM-DD`. */
export const istDate = (at: Date) =>
  new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
/** The first instant of an IST day. */
export const istDayStart = (date: string) => new Date(Date.parse(`${date}T00:00:00+05:30`));
/**
 * Where a run of `runDate` looks back to: the end of its IST day less the lookback, never now, so a
 * day run again later (or run late) reads the lines its own window holds.
 */
export const lookbackStart = (runDate: string, lookbackDays: number) =>
  new Date(istDayStart(runDate).getTime() + DAY_MS - lookbackDays * DAY_MS);

export function createReconciliationService(deps: {
  db: Db;
  clock: Clock;
  provider: PaymentProvider;
  /** The aggregator's instances (adaptability.md §8); unset: the environment's alone. */
  providers?: KindProviders<PaymentProvider> | undefined;
  limits?: Limits | undefined;
  /** The Pro subscription's charges, each with its entry and invoice (pro-subscription.md P4). */
  billing?: Pick<BillingService, 'unmatched'> | undefined;
  logger?: Logger | false | undefined;
  /** Local rehearsals only (config's RECONCILE_TODAY, refused in production): today counts too. */
  reconcileToday?: boolean | undefined;
}) {
  const { db, clock, provider } = deps;
  const providers = deps.providers ?? kindProviders('payments', provider, (p) => p.name);
  const limits = deps.limits ?? shippedLimits;
  const days = (key: LimitKey) => limits.number(key);
  /** One aggregator's reports: the environment's (instance null) or an instance's. */
  const reportsOf = (name: string, instance: string | null) =>
    and(
      eq(settlementReports.provider, name),
      instance
        ? eq(settlementReports.providerInstance, instance)
        : isNull(settlementReports.providerInstance),
    );

  async function findRecord(tx: Tx, line: Line): Promise<Matched | null> {
    if (line.lineType === 'payment') {
      // A Pro subscription's charge, should the aggregator report it with the others (§2).
      const [charge] = await tx
        .select({ id: journalEntries.id, amount: postings.amountPaise })
        .from(journalEntries)
        .innerJoin(postings, eq(postings.entryId, journalEntries.id))
        .where(
          and(
            eq(journalEntries.idempotencyKey, `subscription_charge:${line.providerRef}`),
            eq(postings.accountCode, 'own_funds_at_pa'),
          ),
        );
      if (charge) {
        return { type: 'subscription_charge', id: charge.id, amountPaise: charge.amount };
      }
      const [row] = await tx
        .select({ id: journalEntries.id, amount: postings.amountPaise })
        .from(journalEntries)
        .innerJoin(postings, eq(postings.entryId, journalEntries.id))
        .where(
          and(
            eq(journalEntries.idempotencyKey, `capture:${line.providerRef}`),
            eq(postings.accountCode, 'funds_at_pa'),
          ),
        );
      return row ? { type: 'capture', id: row.id, amountPaise: row.amount } : null;
    }
    if (line.lineType === 'refund') {
      const [row] = await tx
        .select()
        .from(refunds)
        .where(
          and(eq(refunds.providerRefundRef, line.providerRef), eq(refunds.status, 'completed')),
        );
      return row ? { type: 'refund', id: row.id, amountPaise: row.amountPaise } : null;
    }
    if (line.lineType === 'transfer') {
      const [row] = await tx
        .select()
        .from(payouts)
        .where(
          and(eq(payouts.providerTransferRef, line.providerRef), eq(payouts.status, 'settled')),
        );
      return row ? { type: 'payout', id: row.id, amountPaise: row.amountPaise } : null;
    }
    return null;
  }

  /** Matches a line to its ledger record; returns the record so amounts can be compared. */
  async function match(tx: Tx, line: Line): Promise<Matched | null> {
    const record = await findRecord(tx, line);
    if (record) {
      await tx
        .update(settlementLines)
        .set({ matchedRecordType: record.type, matchedRecordId: record.id })
        .where(eq(settlementLines.id, line.id));
    }
    return record;
  }

  /**
   * F5 for {Brand}'s own settlements and F8 for the fee on a payment: a Pro subscription's charge
   * pays its fee from {Brand}'s own takings, not escrow (pro-subscription.md U13, U18).
   */
  async function postLine(tx: Tx, line: Line, record: Matched | null, actor: Actor): Promise<void> {
    if (line.lineType === 'settlement') {
      const entry = await postEntry(
        tx,
        platformSettledEntry(
          { settlementRef: line.providerRef, amountPaise: line.amountPaise, lineId: line.id },
          actor.ref,
        ),
        clock,
      );
      await tx
        .update(settlementLines)
        .set({ matchedRecordType: 'entry', matchedRecordId: entry.id })
        .where(eq(settlementLines.id, line.id));
      return;
    }
    if (line.lineType === 'payment' && line.feePaise + line.taxPaise > 0n) {
      await postEntry(
        tx,
        paFeeEntry(
          {
            providerRef: line.providerRef,
            feePaise: line.feePaise,
            taxPaise: line.taxPaise,
            lineId: line.id,
            from: record?.type === 'subscription_charge' ? 'own_funds_at_pa' : 'funds_at_pa',
          },
          actor.ref,
        ),
        clock,
      );
    }
  }

  /**
   * Opens a break unless the same disagreement was already raised (open or resolved), so an
   * explained break does not come back every day. Returns the id if new.
   */
  async function raise(
    tx: Tx,
    runId: string,
    input: {
      kind: BreakKind;
      amountPaise: bigint;
      ref: string;
      ledger: boolean;
      note: string;
      holdId?: string;
    },
  ): Promise<string | null> {
    const refColumn = input.ledger
      ? reconciliationBreaks.ledgerRef
      : reconciliationBreaks.providerRef;
    const [open] = await tx
      .select({ id: reconciliationBreaks.id })
      .from(reconciliationBreaks)
      .where(and(eq(reconciliationBreaks.kind, input.kind), eq(refColumn, input.ref)));
    if (open) return null;
    const amount = input.amountPaise < 0n ? -input.amountPaise : input.amountPaise;
    const id = await openBreak(
      tx,
      {
        kind: input.kind,
        amountPaise: amount,
        runId,
        note: input.note,
        ...(input.ledger ? { ledgerRef: input.ref } : { providerRef: input.ref }),
        ...(input.holdId ? { holdId: input.holdId } : {}),
      },
      clock,
    );
    await enqueueEvent(
      tx,
      ReconciliationBreakFoundV1,
      {
        data: { runId, breakId: id, kind: input.kind, amountPaise: amount.toString() },
        producer: 'payments',
      },
      clock,
    );
    return id;
  }

  /** Lines the aggregator reported that the ledger cannot explain, or explains differently. */
  async function checkLines(tx: Tx, runId: string, runDate: string): Promise<number> {
    let found = 0;
    const from = lookbackStart(runDate, await days('finance.reconciliation.lookback_days'));
    const lines = await tx
      .select()
      .from(settlementLines)
      .where(
        and(
          sql`${settlementLines.lineType} <> 'settlement'`,
          gte(settlementLines.occurredAt, from),
        ),
      )
      .orderBy(asc(settlementLines.createdAt));
    for (const line of lines) {
      const record =
        line.matchedRecordId === null ? await match(tx, line) : await findRecord(tx, line);
      const issue = !record
        ? { kind: 'MISSING_IN_LEDGER' as const, amountPaise: line.amountPaise }
        : record.amountPaise !== line.amountPaise
          ? { kind: 'AMOUNT_DIFFERS' as const, amountPaise: record.amountPaise - line.amountPaise }
          : null;
      if (!issue) continue;
      const note = `${line.lineType} ${line.providerRef}: aggregator ${line.amountPaise}, ledger ${record?.amountPaise ?? 'none'}.`;
      if (await raise(tx, runId, { ...issue, ref: line.providerRef, ledger: false, note }))
        found += 1;
    }
    return found;
  }

  /** Ledger records the aggregator should have reported by now but has not. */
  async function checkLedger(tx: Tx, runId: string, runDate: string): Promise<number> {
    const grace = await days('finance.reconciliation.grace_days');
    const cutoff = new Date(istDayStart(runDate).getTime() + DAY_MS - grace * DAY_MS);
    const from = new Date(
      cutoff.getTime() - (await days('finance.reconciliation.lookback_days')) * DAY_MS,
    );
    const unmatched = (type: string, id: Column) =>
      sql`not exists (select 1 from ${settlementLines} where ${settlementLines.matchedRecordType} = ${type} and ${settlementLines.matchedRecordId} = ${id})`;
    const captures = await tx
      .select({
        id: journalEntries.id,
        key: journalEntries.idempotencyKey,
        amount: postings.amountPaise,
      })
      .from(journalEntries)
      .innerJoin(postings, eq(postings.entryId, journalEntries.id))
      .where(
        and(
          like(journalEntries.idempotencyKey, 'capture:%'),
          eq(postings.accountCode, 'funds_at_pa'),
          gte(journalEntries.effectiveAt, from),
          lte(journalEntries.effectiveAt, cutoff),
          unmatched('capture', journalEntries.id),
        ),
      );
    const done = await tx
      .select()
      .from(refunds)
      .where(
        and(
          eq(refunds.status, 'completed'),
          gte(refunds.completedAt, from),
          lte(refunds.completedAt, cutoff),
          unmatched('refund', refunds.id),
          // An escrow hold's refund is the bank's, on its statement (bank-escrow.md EB5); a
          // supplier-credit hold's moved no money, so no report has it (supplier-credit.md SC1).
          notExists(
            tx
              .select({ id: holds.id })
              .from(holds)
              .where(
                and(
                  eq(holds.id, refunds.holdId),
                  inArray(holds.custody, ['escrow_bank', 'supplier_credit']),
                ),
              ),
          ),
        ),
      );
    const paid = await tx
      .select()
      .from(payouts)
      .where(
        and(
          eq(payouts.status, 'settled'),
          // Only the aggregators' own transfers; the escrow bank's are on its statement.
          notExists(
            tx
              .select({ id: holds.id })
              .from(holds)
              .where(and(eq(holds.id, payouts.holdId), eq(holds.custody, 'escrow_bank'))),
          ),
          gte(payouts.settledAt, from),
          lte(payouts.settledAt, cutoff),
          unmatched('payout', payouts.id),
        ),
      );
    const missing = [
      ...captures.map((c) => ({ ref: c.id, amount: c.amount, what: `capture ${c.key.slice(8)}` })),
      ...done.map((r) => ({
        ref: r.id,
        amount: r.amountPaise,
        what: `refund ${r.providerRefundRef}`,
      })),
      ...paid.map((p) => ({
        ref: p.id,
        amount: p.amountPaise,
        what: `payout ${p.providerTransferRef}`,
      })),
    ];
    let found = 0;
    for (const m of missing) {
      const note = `${m.what} is not in any settlement report after ${grace} days.`;
      const raised = await raise(tx, runId, {
        kind: 'MISSING_IN_REPORT',
        amountPaise: m.amount,
        ref: m.ref,
        ledger: true,
        note,
      });
      if (raised) found += 1;
    }
    return found;
  }

  /** P4: a subscription charge without its entry or invoice, or with other amounts, once each. */
  async function checkSubscriptionCharges(tx: Tx, runId: string, runDate: string) {
    if (!deps.billing) return 0;
    const to = new Date(istDayStart(runDate).getTime() + DAY_MS);
    const from = new Date(
      to.getTime() - (await days('finance.reconciliation.lookback_days')) * DAY_MS,
    );
    let found = 0;
    for (const charge of await deps.billing.unmatched(tx, from, to)) {
      const note = `Subscription charge ${charge.id} (${charge.providerPaymentRef}) disagrees with its entry or invoice.`;
      const raised = await raise(tx, runId, {
        kind: 'SUBSCRIPTION_UNMATCHED',
        amountPaise: charge.amountPaise,
        ref: charge.id,
        ledger: true,
        note,
      });
      if (raised) found += 1;
    }
    return found;
  }

  /**
   * Payouts pending PAYOUT_WAIT_HOURS untouched (SVC-17). They used to fail after three refused
   * transfers, with an alarm; now they wait for their payee, so Finance hears of it here: a break
   * (its event emails Finance) and the `payout waiting too long` error line, once per payout.
   */
  async function checkWaitingPayouts(tx: Tx, runId: string): Promise<number> {
    const waitHours = await limits.number('finance.reconciliation.payout_wait_hours');
    const cutoff = new Date(clock.now().getTime() - waitHours * 60 * 60_000);
    const waiting = await tx
      .select({ payout: payouts, payee: subMerchants })
      .from(payouts)
      .innerJoin(holds, eq(holds.id, payouts.holdId))
      .innerJoin(paymentIntents, eq(paymentIntents.id, holds.paymentIntentId))
      // The payee's account at the aggregator instance the payout's money is on (§8).
      .leftJoin(
        subMerchants,
        and(
          eq(subMerchants.partyRef, payouts.payeeRef),
          isNull(subMerchants.closedAt),
          sql`${subMerchants.providerInstance} is not distinct from ${paymentIntents.providerInstance}`,
        ),
      )
      .where(and(eq(payouts.status, 'pending'), lte(payouts.updatedAt, cutoff)))
      .orderBy(asc(payouts.updatedAt));
    let found = 0;
    for (const { payout, payee } of waiting) {
      const reason =
        unpayable(payee ?? undefined)?.code ?? payout.lastError ?? 'no reason recorded';
      const since = payout.updatedAt.toISOString();
      const raised = await raise(tx, runId, {
        kind: 'PAYOUT_WAITING',
        amountPaise: payout.amountPaise,
        ref: payout.id,
        ledger: true,
        holdId: payout.holdId,
        note: `payout ${payout.id} to ${payout.payeeRef} has been pending since ${since}: ${reason}.`,
      });
      if (!raised) continue;
      found += 1;
      if (deps.logger) {
        const detail = { payoutId: payout.id, payeeRef: payout.payeeRef, reason, since };
        deps.logger.error(detail, 'payout waiting too long');
      }
    }
    return found;
  }

  /**
   * A payee's year by head against its year totals (R3-17), after the run recomputed any year
   * that disagreed from the stored breakdowns: what still disagrees is the year totals' own, and
   * Finance's. Raised once per difference, so a new one is raised again.
   */
  async function checkWithholdingTotals(tx: Tx, runId: string): Promise<number> {
    let found = 0;
    for (const d of await withholdingTotalsDrift(tx)) {
      const tds = d.tdsPaise - d.ecomTdsPaise;
      const tcs = d.tcsPaise - d.gstTcsPaise;
      const raised = await raise(tx, runId, {
        kind: 'WITHHOLDING_TOTALS_DIFFER',
        amountPaise: (tds < 0n ? -tds : tds) + (tcs < 0n ? -tcs : tcs),
        ref: `withholding:${d.partyRef}:${d.financialYear}:${tds}:${tcs}`,
        ledger: true,
        note: `${d.partyRef} ${d.financialYear}: TDS ${d.tdsPaise}, ECOM_TDS ${d.ecomTdsPaise}; TCS ${d.tcsPaise}, GST_TCS ${d.gstTcsPaise}.`,
      });
      if (raised) found += 1;
    }
    return found;
  }

  /**
   * A levy {Brand} invoiced (a s.9(5) supply's, R3-16) against its release entry's `levy_payable`
   * postings, per entry and code over the lookback: raised once per difference.
   */
  async function checkLevyPostings(tx: Tx, runId: string, runDate: string): Promise<number> {
    const to = new Date(istDayStart(runDate).getTime() + DAY_MS);
    const from = new Date(
      to.getTime() - (await days('finance.reconciliation.lookback_days')) * DAY_MS,
    );
    let found = 0;
    for (const d of await levyPostingDrift(tx, from, to)) {
      const raised = await raise(tx, runId, {
        kind: 'LEVY_POSTING_DIFFERS',
        amountPaise: d.invoicedPaise - d.postedPaise,
        ref: `levy:${d.entryId}:${d.code}:${d.invoicedPaise}:${d.postedPaise}`,
        ledger: true,
        ...(d.holdId ? { holdId: d.holdId } : {}),
        note: `Entry ${d.entryId}: ${d.code} invoiced ${d.invoicedPaise} paise, posted ${d.postedPaise}.`,
      });
      if (raised) found += 1;
    }
    return found;
  }

  /**
   * Breaks opened outside a run (a capture that differs from its order, a second transfer for a
   * payout) are announced by the next run, as its own are: Finance hears of every break once.
   */
  async function announceOthers(tx: Tx, runId: string): Promise<number> {
    const adopted = await tx
      .update(reconciliationBreaks)
      .set({ runId })
      .where(and(isNull(reconciliationBreaks.runId), eq(reconciliationBreaks.status, 'open')))
      .returning();
    for (const found of adopted) {
      const amount = found.amountPaise < 0n ? -found.amountPaise : found.amountPaise;
      await enqueueEvent(
        tx,
        ReconciliationBreakFoundV1,
        {
          data: { runId, breakId: found.id, kind: found.kind, amountPaise: amount.toString() },
          producer: 'payments',
        },
        clock,
      );
    }
    return adopted.length;
  }

  /**
   * The escrow balance the aggregators in force report together (I4); null when any of them
   * offers none (then reconciliation checks transactions only, payments-ledger.md §13).
   */
  async function escrowBalance(): Promise<{ balancePaise: bigint } | null> {
    let total = 0n;
    for (const { provider: pa } of providers.inForce()) {
      const balance = pa.fetchEscrowBalance ? await pa.fetchEscrowBalance() : null;
      if (!balance) return null;
      total += balance.balancePaise;
    }
    return { balancePaise: total };
  }

  /** A day is imported or reconciled once it is over in India; until then it is still filling. */
  function assertDayOver(date: string): void {
    const start = istDayStart(date);
    if (Number.isNaN(start.getTime()) || istDate(start) !== date) {
      throw new AppError('DAY_INVALID', 422, 'That is not a calendar day.');
    }
    const today = istDate(clock.now());
    if (date > today || (date === today && !deps.reconcileToday)) {
      const message = 'A day is imported and reconciled once it is over: yesterday or earlier.';
      throw new AppError('DAY_NOT_OVER', 422, message);
    }
  }

  /** One import, or one run, of a day at a time (any number of instances may try at once). */
  const lockDay = (tx: Tx, what: string, date: string) =>
    tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`payments.${what}:${date}`}))`);

  async function unbalancedEntries(tx: Tx): Promise<string[]> {
    const rows = await tx
      .select({ entryId: postings.entryId })
      .from(postings)
      .groupBy(postings.entryId)
      .having(sql`sum(${postings.amountPaise}) <> 0`);
    return rows.map((r) => r.entryId);
  }

  const service = {
    /**
     * Imports one day's report, once the day is over (SVC-23). Importing a day again fetches it
     * again and adds the lines the aggregator reported since; lines already imported stay as they
     * were, since their entries are posted, and no transaction is ever imported twice. `instance`
     * names an aggregator instance (§8); none: the environment's aggregator.
     */
    async importReport(reportDate: string, actor: Actor, instance: string | null = null) {
      assertDayOver(reportDate);
      const at = providers.inForce().find((p) => p.instance === instance);
      if (!at) {
        const message = `The aggregator ${instance} is not in force.`;
        throw new AppError('PROVIDER_UNAVAILABLE', 503, message);
      }
      const pa = at.provider;
      const label = instance ?? pa.name;
      let lines;
      try {
        lines = await pa.fetchSettlementReport(reportDate);
      } catch (error) {
        if (!(error instanceof ProviderUnavailableError)) throw error;
        throw new AppError('PROVIDER_UNAVAILABLE', 503, 'The settlement report is unavailable.');
      }
      return db.transaction(async (tx) => {
        await lockDay(tx, 'settlement_import', `${label}:${reportDate}`);
        const now = clock.now();
        const [existing] = await tx
          .select()
          .from(settlementReports)
          .where(and(reportsOf(pa.name, instance), eq(settlementReports.reportDate, reportDate)));
        const stamp = { lineCount: lines.length, importedBy: actor.ref, importedAt: now };
        const [report] = existing
          ? await tx
              .update(settlementReports)
              .set(stamp)
              .where(eq(settlementReports.id, existing.id))
              .returning()
          : await tx
              .insert(settlementReports)
              .values({
                id: newId('sr'),
                provider: pa.name,
                providerInstance: instance,
                reportDate,
                ...stamp,
              })
              .returning();
        const reportId = (report as typeof settlementReports.$inferSelect).id;
        let added = 0;
        for (const input of lines) {
          const [line] = await tx
            .insert(settlementLines)
            .values({
              id: newId('sl'),
              reportId,
              lineType: input.type,
              providerRef: input.providerRef,
              amountPaise: input.amountPaise,
              feePaise: input.feePaise,
              taxPaise: input.taxPaise,
              occurredAt: input.occurredAt,
              createdAt: now,
            })
            // A transaction imported before, in this report or a later one, is already here.
            .onConflictDoNothing()
            .returning();
          if (!line) continue;
          added += 1;
          await postLine(tx, line, await match(tx, line), actor);
        }
        await audit(
          tx,
          actor,
          existing ? 'settlement_report.reimported' : 'settlement_report.imported',
          { type: 'settlement_report', id: reportId },
          {
            reportDate,
            lineCount: lines.length,
            added,
            ...(instance ? { providerInstance: instance } : {}),
          },
          clock,
        );
        return report as typeof settlementReports.$inferSelect;
      });
    },

    /**
     * Checks the books against the aggregator (I4) and against themselves (I1, I7), for a day that
     * is over. One run per day (SVC-23): running a day again re-checks it and rewrites its row, so
     * `breaksFound` is what the latest check found new; two runs of a day at once take turns.
     */
    async run(runDate: string, actor: Actor): Promise<Run> {
      assertDayOver(runDate);
      const escrow = await escrowBalance();
      // Totals by head that a release from an older instance left behind are recomputed first.
      const recomputed = await repairWithholdingTotals(db);
      if (recomputed.length > 0 && deps.logger) {
        deps.logger.warn({ years: recomputed }, 'withholding totals recomputed');
      }
      const run = await db.transaction(async (tx) => {
        await lockDay(tx, 'reconciliation_run', runDate);
        const [earlier] = await tx
          .select({ id: reconciliationRuns.id })
          .from(reconciliationRuns)
          .where(eq(reconciliationRuns.runDate, runDate));
        const runId = earlier?.id ?? newId('rr');
        const startedAt = clock.now();
        let breaks = await announceOthers(tx, runId);
        breaks += await checkLines(tx, runId, runDate);
        breaks += await checkLedger(tx, runId, runDate);
        breaks += await checkWaitingPayouts(tx, runId);
        breaks += await checkSubscriptionCharges(tx, runId, runDate);
        breaks += await checkWithholdingTotals(tx, runId);
        breaks += await checkLevyPostings(tx, runId, runDate);

        const fundsAtPa = await balanceOf(tx, { account: 'funds_at_pa' });
        if (escrow && escrow.balancePaise !== fundsAtPa) {
          const raised = await raise(tx, runId, {
            kind: 'ESCROW_BALANCE',
            amountPaise: escrow.balancePaise - fundsAtPa,
            ref: `escrow:${runDate}`,
            ledger: true,
            note: `Aggregator escrow ${escrow.balancePaise}, ledger funds_at_pa ${fundsAtPa}.`,
          });
          if (raised) breaks += 1;
        }
        const total = await trialBalance(tx);
        const unbalanced = await unbalancedEntries(tx);
        if (total !== 0n || unbalanced.length > 0) {
          const raised = await raise(tx, runId, {
            kind: 'TRIAL_BALANCE',
            amountPaise: total,
            ref: `trial:${runDate}`,
            ledger: true,
            note: `Trial balance ${total}; unbalanced entries: ${unbalanced.join(', ') || 'none'}.`,
          });
          if (raised) breaks += 1;
          // The alarm: this should be impossible while the database triggers stand (ADR-0009).
          if (deps.logger) {
            deps.logger.error({ total, unbalanced }, 'trial balance failed');
            emitMetric(deps.logger, { namespace: 'platform/payments', name: 'TrialBalanceFailed' });
          }
        }
        const checked = {
          ledgerFundsAtPaPaise: fundsAtPa,
          paEscrowBalancePaise: escrow?.balancePaise ?? null,
          trialBalancePaise: total,
          breaksFound: breaks,
          startedBy: actor.ref,
          startedAt,
          finishedAt: clock.now(),
        };
        const [row] = earlier
          ? await tx
              .update(reconciliationRuns)
              .set(checked)
              .where(eq(reconciliationRuns.id, runId))
              .returning()
          : await tx
              .insert(reconciliationRuns)
              .values({ id: runId, runDate, ...checked })
              .returning();
        await audit(
          tx,
          actor,
          'reconciliation.run',
          { type: 'reconciliation_run', id: runId },
          { runDate, breaksFound: breaks },
          clock,
        );
        return row as Run;
      });
      if (run.breaksFound > 0 && deps.logger) {
        deps.logger.warn({ runId: run.id, breaks: run.breaksFound }, 'reconciliation breaks found');
      }
      return run;
    },

    /** The latest runs, newest first. */
    listRuns: () =>
      db.select().from(reconciliationRuns).orderBy(desc(reconciliationRuns.startedAt)).limit(50),

    async getRun(id: string): Promise<Run> {
      const [row] = await db.select().from(reconciliationRuns).where(eq(reconciliationRuns.id, id));
      if (!row) throw new AppError('NOT_FOUND', 404, 'Reconciliation run not found.');
      return row;
    },

    listBreaks(filter: { status?: Break['status'] | undefined; runId?: string | undefined }) {
      return db
        .select()
        .from(reconciliationBreaks)
        .where(
          and(
            filter.status ? eq(reconciliationBreaks.status, filter.status) : undefined,
            filter.runId ? eq(reconciliationBreaks.runId, filter.runId) : undefined,
          ),
        )
        .orderBy(desc(reconciliationBreaks.createdAt))
        .limit(200);
    },

    /**
     * Explain a break, or write it off against an approved F11 entry. The write-off entry went
     * through maker-checker (ADR-0009), so dual control is already satisfied.
     */
    async resolve(
      id: string,
      input: { action: 'explain' | 'write_off'; note: string; entryId?: string | undefined },
      actor: Actor,
    ): Promise<Break> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(reconciliationBreaks)
          .where(eq(reconciliationBreaks.id, id))
          .for('update');
        if (!row) throw new AppError('NOT_FOUND', 404, 'Break not found.');
        if (row.status !== 'open') {
          throw new AppError('BREAK_NOT_OPEN', 409, `This break is already ${row.status}.`);
        }
        let resolutionEntryId: string | null = null;
        if (input.action === 'write_off') {
          const [entry] = input.entryId
            ? await tx.select().from(journalEntries).where(eq(journalEntries.id, input.entryId))
            : [];
          if (!entry || entry.kind !== 'write_off') {
            throw new AppError(
              'WRITE_OFF_ENTRY_REQUIRED',
              422,
              'Name the approved write-off entry this break is written off against.',
            );
          }
          // F2: the entry writes off exactly this break's amount, and clears no other break.
          const [written] = await tx
            .select({ total: sql<string>`coalesce(sum(${postings.amountPaise}), 0)` })
            .from(postings)
            .where(and(eq(postings.entryId, entry.id), sql`${postings.amountPaise} > 0`));
          const amount = row.amountPaise < 0n ? -row.amountPaise : row.amountPaise;
          if (BigInt(written?.total ?? '0') !== amount) {
            throw new AppError(
              'WRITE_OFF_AMOUNT_MISMATCH',
              422,
              'The write-off entry is for a different amount than this break.',
            );
          }
          const [used] = await tx
            .select({ id: reconciliationBreaks.id })
            .from(reconciliationBreaks)
            .where(eq(reconciliationBreaks.resolutionEntryId, entry.id));
          if (used) {
            throw new AppError(
              'WRITE_OFF_ENTRY_USED',
              409,
              'This write-off entry already cleared another break.',
            );
          }
          resolutionEntryId = entry.id;
        }
        const [updated] = await tx
          .update(reconciliationBreaks)
          .set({
            status: input.action === 'explain' ? 'explained' : 'written_off',
            note: input.note,
            resolvedBy: actor.ref,
            resolvedAt: clock.now(),
            resolutionEntryId,
          })
          .where(eq(reconciliationBreaks.id, id))
          .returning()
          .catch((error: unknown) => {
            // Another break took the same entry at the same moment (the unique index).
            if (isUniqueViolation(error)) {
              throw new AppError(
                'WRITE_OFF_ENTRY_USED',
                409,
                'This write-off entry already cleared another break.',
              );
            }
            throw error;
          });
        await audit(
          tx,
          actor,
          `reconciliation_break.${input.action}`,
          { type: 'reconciliation_break', id },
          { note: input.note, resolutionEntryId },
          clock,
        );
        return updated as Break;
      });
    },

    /** The scheduled part: yesterday's import and run, once each, after 06:30 IST. */
    async dailyIfDue(): Promise<number> {
      const now = clock.now();
      const ist = new Date(now.getTime() + IST_OFFSET_MS);
      const after = await limits.number('finance.reconciliation.run_after_minutes_ist');
      if (ist.getUTCHours() * 60 + ist.getUTCMinutes() < after) return 0;
      const yesterday = istDate(new Date(now.getTime() - DAY_MS));
      const system: Actor = { ref: 'svc_payments', type: 'system', permissions: [] };
      let done = 0;
      // Each aggregator's own report (§8); the run waits until every one is in.
      let failed: unknown;
      for (const at of providers.inForce()) {
        const [report] = await db
          .select({ id: settlementReports.id })
          .from(settlementReports)
          .where(
            and(
              reportsOf(at.provider.name, at.instance),
              eq(settlementReports.reportDate, yesterday),
            ),
          );
        if (report) continue;
        try {
          await service.importReport(yesterday, system, at.instance);
          done += 1;
        } catch (error) {
          failed ??= error;
        }
      }
      if (failed) throw failed;
      const [run] = await db
        .select({ id: reconciliationRuns.id })
        .from(reconciliationRuns)
        .where(eq(reconciliationRuns.runDate, yesterday));
      if (!run) {
        await service.run(yesterday, system);
        done += 1;
      }
      return done;
    },
  };
  return service;
}

export type ReconciliationService = ReturnType<typeof createReconciliationService>;
