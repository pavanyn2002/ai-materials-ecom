// Reconciliation against the escrow bank's statement (docs/design/bank-escrow.md EB5, §7). A
// day's statement is imported once the day is over; each line is matched to the record that moved
// the money (a credit, a payout, {Brand}'s share, a refund), and every disagreement is a break in
// Finance's reconciliation queue: a line the books cannot explain, an amount that differs, a
// record the bank never booked, and a closing balance that is not funds_at_escrow_bank.
// Providers from the console (adaptability.md §8, R3-33): each escrow bank in force (the
// environment's and each instance) has its own statements, matched against its own projects'
// records. With more than one bank, funds_at_escrow_bank is checked against their closings
// together, once every bank's statement for the day is in.
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import { type Db, type Tx } from '@platform/outbox';
import {
  and,
  desc,
  eq,
  exists,
  gte,
  inArray,
  isNull,
  lte,
  min,
  notExists,
  sql,
  type SQL,
} from 'drizzle-orm';
import {
  escrowAccounts,
  escrowCredits,
  escrowDeposits,
  escrowPlatformShares,
  escrowStatementBreaks,
  escrowStatementLines,
  escrowStatements,
  holds,
  payouts,
  reconciliationBreaks,
  refunds,
  type BreakKind,
} from '../db/schema';
import { audit, openBreak, type Actor } from '../holds/shared';
import { balanceOf } from '../ledger/journal';
import { shippedLimits, type Limits } from '../limits';
import { kindProviders, type KindProviders } from '../provider-instances';
import type { EscrowBankProvider } from '../providers/escrow-bank';
import { ProviderUnavailableError } from '../providers/types';
import { istDate, istDayStart } from '../reconciliation/reconciliation';
import { checkStatement } from './statement-input';

const DAY_MS = 24 * 60 * 60_000;
const IST_OFFSET_MS = 330 * 60_000;

export type EscrowStatementRow = typeof escrowStatements.$inferSelect;
export type EscrowLine = typeof escrowStatementLines.$inferSelect;
type Matched = {
  type: 'credit' | 'payout' | 'platform_share' | 'refund';
  id: string;
  amount: bigint;
};

/** One escrow bank: the environment's (instance null) or an instance in force (§8). */
interface Bank {
  instance: string | null;
  provider: EscrowBankProvider;
}

/** How a bank is named in locks and break refs: the environment's by its name, as before. */
const labelOf = (bank: Bank) => bank.instance ?? bank.provider.name;

export function createEscrowStatements(deps: {
  db: Db;
  clock: Clock;
  provider: EscrowBankProvider | undefined;
  /** The escrow bank's instances (adaptability.md §8); unset: the environment's alone. */
  banks?: KindProviders<EscrowBankProvider> | undefined;
  limits?: Limits | undefined;
  logger?: Logger | false | undefined;
}) {
  const { db, clock, provider } = deps;
  const limits = deps.limits ?? shippedLimits;
  const banks = deps.banks ?? kindProviders('escrow_bank', provider, (p) => p.name);

  /** The bank's own statements. */
  const statementsOf = (bank: Bank) =>
    and(
      eq(escrowStatements.provider, bank.provider.name),
      bank.instance
        ? eq(escrowStatements.providerInstance, bank.instance)
        : isNull(escrowStatements.providerInstance),
    );
  /** A project account at this bank. */
  const accountAt = (bank: Bank) =>
    bank.instance
      ? eq(escrowAccounts.providerInstance, bank.instance)
      : isNull(escrowAccounts.providerInstance);
  /** A deposit (matched by `match`) into a project account at this bank. */
  const depositAt = (tx: Tx, bank: Bank, match: SQL) =>
    exists(
      tx
        .select({ id: escrowDeposits.intentId })
        .from(escrowDeposits)
        .innerJoin(escrowAccounts, eq(escrowAccounts.id, escrowDeposits.accountId))
        .where(and(match, accountAt(bank))),
    );

  function assertDayOver(date: string): void {
    const start = istDayStart(date);
    if (Number.isNaN(start.getTime()) || istDate(start) !== date) {
      throw new AppError('DAY_INVALID', 422, 'That is not a calendar day.');
    }
    if (date >= istDate(clock.now())) {
      throw new AppError(
        'DAY_NOT_OVER',
        422,
        'A statement is imported once its day is over: yesterday or earlier.',
      );
    }
  }

  /** A record the line is about, by the bank's reference; only money the books moved too. */
  async function findRecord(tx: Tx, line: EscrowLine, bank: Bank): Promise<Matched | null> {
    if (line.direction === 'credit') {
      const [credit] = await tx
        .select()
        .from(escrowCredits)
        .where(eq(escrowCredits.providerCreditRef, line.providerRef));
      return credit ? { type: 'credit', id: credit.id, amount: credit.amountPaise } : null;
    }
    const [payout] = await tx
      .select()
      .from(payouts)
      .where(
        and(
          eq(payouts.providerTransferRef, line.providerRef),
          // A payout of an escrow hold at this bank (never the aggregator's transfers).
          depositAt(tx, bank, eq(escrowDeposits.holdId, payouts.holdId)),
          eq(payouts.status, 'settled'),
        ),
      );
    if (payout) return { type: 'payout', id: payout.id, amount: payout.amountPaise };
    const [share] = await tx
      .select()
      .from(escrowPlatformShares)
      .where(
        and(
          eq(escrowPlatformShares.providerRef, line.providerRef),
          eq(escrowPlatformShares.status, 'settled'),
        ),
      );
    if (share) return { type: 'platform_share', id: share.id, amount: share.amountPaise };
    const [refund] = await tx
      .select()
      .from(refunds)
      .where(and(eq(refunds.providerRefundRef, line.providerRef), eq(refunds.status, 'completed')));
    return refund ? { type: 'refund', id: refund.id, amount: refund.amountPaise } : null;
  }

  /** Opens a break unless the same disagreement was raised before (open or resolved). */
  async function raise(
    tx: Tx,
    statementId: string,
    input: { kind: BreakKind; amountPaise: bigint; ref: string; ledger: boolean; note: string },
  ): Promise<boolean> {
    const column = input.ledger ? reconciliationBreaks.ledgerRef : reconciliationBreaks.providerRef;
    const [known] = await tx
      .select({ id: reconciliationBreaks.id })
      .from(reconciliationBreaks)
      .where(and(eq(reconciliationBreaks.kind, input.kind), eq(column, input.ref)));
    if (known) return false;
    // Opened outside a run: the next daily run announces it to Finance, as every such break.
    const id = await openBreak(
      tx,
      {
        kind: input.kind,
        amountPaise: input.amountPaise < 0n ? -input.amountPaise : input.amountPaise,
        note: `Escrow bank: ${input.note}`,
        ...(input.ledger ? { ledgerRef: input.ref } : { providerRef: input.ref }),
      },
      clock,
    );
    await tx.insert(escrowStatementBreaks).values({ statementId, breakId: id });
    return true;
  }

  /** Each line of the statement against the books. */
  async function checkLines(tx: Tx, statementId: string, bank: Bank): Promise<number> {
    const lines = await tx
      .select()
      .from(escrowStatementLines)
      .where(eq(escrowStatementLines.statementId, statementId));
    let found = 0;
    for (const line of lines) {
      const record = await findRecord(tx, line, bank);
      if (record && line.matchedRecordId === null) {
        await tx
          .update(escrowStatementLines)
          .set({ matchedRecordType: record.type, matchedRecordId: record.id })
          .where(eq(escrowStatementLines.id, line.id));
      }
      const what = `${line.direction} ${line.kind} ${line.providerRef}`;
      const issue = !record
        ? {
            kind: 'MISSING_IN_LEDGER' as const,
            amountPaise: line.amountPaise,
            note: `${what} of ${line.amountPaise} paise on the statement; the books have no settled record of it.`,
          }
        : record.amount !== line.amountPaise
          ? {
              kind: 'AMOUNT_DIFFERS' as const,
              amountPaise: record.amount - line.amountPaise,
              note: `${what}: statement ${line.amountPaise}, books ${record.amount}.`,
            }
          : null;
      if (
        issue &&
        (await raise(tx, statementId, { ...issue, ref: line.providerRef, ledger: false }))
      )
        found += 1;
    }
    return found;
  }

  /** Money the books moved at the bank that no statement line shows after the grace period. */
  async function checkLedger(
    tx: Tx,
    statementId: string,
    date: string,
    bank: Bank,
  ): Promise<number> {
    const grace = await limits.number('finance.reconciliation.grace_days');
    const lookback = await limits.number('finance.reconciliation.lookback_days');
    const cutoff = new Date(istDayStart(date).getTime() + DAY_MS - grace * DAY_MS);
    const from = new Date(cutoff.getTime() - lookback * DAY_MS);
    const unmatched = (type: Matched['type'], id: SQL): SQL =>
      notExists(
        tx
          .select({ id: escrowStatementLines.id })
          .from(escrowStatementLines)
          .where(
            and(
              eq(escrowStatementLines.matchedRecordType, type),
              sql`${escrowStatementLines.matchedRecordId} = ${id}`,
            ),
          ),
      );
    const credits = await tx
      .select({
        id: escrowCredits.id,
        amount: escrowCredits.amountPaise,
        ref: escrowCredits.providerCreditRef,
        at: escrowCredits.creditedAt,
      })
      .from(escrowCredits)
      .where(
        and(
          gte(escrowCredits.creditedAt, from),
          lte(escrowCredits.creditedAt, cutoff),
          depositAt(tx, bank, eq(escrowDeposits.intentId, escrowCredits.intentId)),
          unmatched('credit', sql`${escrowCredits.id}`),
        ),
      );
    const paid = await tx
      .select({
        id: payouts.id,
        amount: payouts.amountPaise,
        ref: payouts.providerTransferRef,
        at: payouts.settledAt,
      })
      .from(payouts)
      .where(
        and(
          depositAt(tx, bank, eq(escrowDeposits.holdId, payouts.holdId)),
          eq(payouts.status, 'settled'),
          gte(payouts.settledAt, from),
          lte(payouts.settledAt, cutoff),
          unmatched('payout', sql`${payouts.id}`),
        ),
      );
    const shares = await tx
      .select({
        id: escrowPlatformShares.id,
        amount: escrowPlatformShares.amountPaise,
        ref: escrowPlatformShares.providerRef,
        at: escrowPlatformShares.settledAt,
      })
      .from(escrowPlatformShares)
      .where(
        and(
          eq(escrowPlatformShares.status, 'settled'),
          exists(
            tx
              .select({ id: escrowAccounts.id })
              .from(escrowAccounts)
              .where(and(eq(escrowAccounts.id, escrowPlatformShares.accountId), accountAt(bank))),
          ),
          gte(escrowPlatformShares.settledAt, from),
          lte(escrowPlatformShares.settledAt, cutoff),
          unmatched('platform_share', sql`${escrowPlatformShares.id}`),
        ),
      );
    const refunded = await tx
      .select({
        id: refunds.id,
        amount: refunds.amountPaise,
        ref: refunds.providerRefundRef,
        at: refunds.completedAt,
      })
      .from(refunds)
      .where(
        and(
          eq(refunds.status, 'completed'),
          depositAt(tx, bank, eq(escrowDeposits.holdId, refunds.holdId)),
          gte(refunds.completedAt, from),
          lte(refunds.completedAt, cutoff),
          exists(
            tx
              .select({ id: holds.id })
              .from(holds)
              .where(and(eq(holds.id, refunds.holdId), eq(holds.custody, 'escrow_bank'))),
          ),
          unmatched('refund', sql`${refunds.id}`),
        ),
      );
    const missing = [
      ...credits.map((r) => ({ ...r, what: 'credit' })),
      ...paid.map((r) => ({ ...r, what: 'payout' })),
      ...shares.map((r) => ({ ...r, what: "platform's share" })),
      ...refunded.map((r) => ({ ...r, what: 'refund' })),
    ];
    // Only for days whose statement is in: a day the bank has not given yet (the daily job
    // catches up, M3) cannot be missing anything.
    const imported = new Set(
      (
        await tx
          .select({ day: escrowStatements.statementDate })
          .from(escrowStatements)
          .where(and(statementsOf(bank), gte(escrowStatements.statementDate, istDate(from))))
      ).map((r) => r.day),
    );
    let found = 0;
    for (const m of missing) {
      if (!m.at || !imported.has(istDate(m.at))) continue;
      const note = `${m.what} ${m.ref ?? m.id} is on no statement after ${grace} days.`;
      const raised = await raise(tx, statementId, {
        kind: 'MISSING_IN_REPORT',
        amountPaise: m.amount,
        ref: m.id,
        ledger: true,
        note,
      });
      if (raised) found += 1;
    }
    return found;
  }

  /** Each statement's breaks still open. */
  async function openBreaksOf(ids: readonly string[]): Promise<Map<string, number>> {
    if (ids.length === 0) return new Map();
    const rows = await db
      .select({ id: escrowStatementBreaks.statementId, n: sql<number>`count(*)::int` })
      .from(escrowStatementBreaks)
      .innerJoin(reconciliationBreaks, eq(reconciliationBreaks.id, escrowStatementBreaks.breakId))
      .where(
        and(
          inArray(escrowStatementBreaks.statementId, [...ids]),
          eq(reconciliationBreaks.status, 'open'),
        ),
      )
      .groupBy(escrowStatementBreaks.statementId);
    return new Map(rows.map((r) => [r.id, r.n]));
  }

  /**
   * With more than one bank (§8): funds_at_escrow_bank against every bank's closing for the day
   * together, once each bank's statement for it is in; raised once per difference.
   */
  async function checkBanksTogether(
    tx: Tx,
    statementId: string,
    date: string,
    ledger: bigint,
  ): Promise<number> {
    const all = banks.inForce();
    const rows = await tx
      .select()
      .from(escrowStatements)
      .where(eq(escrowStatements.statementDate, date));
    const closings = all.map(
      (bank) =>
        rows.find(
          (r) =>
            r.provider === bank.provider.name && (r.providerInstance ?? null) === bank.instance,
        )?.closingBalancePaise,
    );
    if (closings.some((c) => c === undefined)) return 0;
    const total = closings.reduce<bigint>((sum, c) => sum + (c ?? 0n), 0n);
    if (total === ledger) return 0;
    const raised = await raise(tx, statementId, {
      kind: 'ESCROW_BANK_BALANCE',
      amountPaise: total - ledger,
      ref: `escrow-balance:all:${date}:${total}`,
      ledger: true,
      note: `closing balances of ${all.map(labelOf).join(', ')} on ${date} total ${total}, funds_at_escrow_bank ${ledger}.`,
    });
    return raised ? 1 : 0;
  }

  const service = {
    /**
     * Imports one day's statement and reconciles it. Importing a day again fetches it again: new
     * lines are added, lines already in stay, and the checks run again (a break is raised once).
     * `instance` names a bank instance (§8); none: the environment's bank.
     */
    async importStatement(
      date: string,
      actor: Actor,
      instance: string | null = null,
    ): Promise<EscrowStatementRow & { openBreaks: number }> {
      assertDayOver(date);
      const bank = banks.inForce().find((b) => b.instance === instance);
      if (!bank) {
        if (instance) {
          throw new AppError('PROVIDER_UNAVAILABLE', 503, `The bank ${instance} is not in force.`);
        }
        throw new AppError('ESCROW_BANK_NOT_CONFIGURED', 422, 'Bank escrow is not set up yet.');
      }
      const label = labelOf(bank);
      const many = banks.inForce().length > 1;
      let raw;
      try {
        raw = await bank.provider.fetchStatement(date);
      } catch (error) {
        if (!(error instanceof ProviderUnavailableError)) throw error;
        throw new AppError('PROVIDER_UNAVAILABLE', 503, 'The escrow statement is unavailable.');
      }
      // M4: the day asked for, well-formed lines inside it, a closing that follows; else 422.
      const statement = checkStatement(raw, date);
      const row = await db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`payments.escrow_statement:${label}:${date}`}))`,
        );
        const now = clock.now();
        const endOfDay = new Date(istDayStart(date).getTime() + DAY_MS - 1);
        const ledger = await balanceOf(tx, { account: 'funds_at_escrow_bank', asOf: endOfDay });
        const [earlier] = await tx
          .select()
          .from(escrowStatements)
          .where(and(statementsOf(bank), eq(escrowStatements.statementDate, date)));
        const id = earlier?.id ?? newId('ebs');
        const stamp = {
          openingBalancePaise: statement.openingBalancePaise,
          closingBalancePaise: statement.closingBalancePaise,
          ledgerBalancePaise: ledger,
          lineCount: statement.lines.length,
          breaksFound: 0,
          importedBy: actor.ref,
          importedAt: now,
        };
        if (earlier) {
          await tx.update(escrowStatements).set(stamp).where(eq(escrowStatements.id, id));
        } else {
          await tx.insert(escrowStatements).values({
            id,
            provider: bank.provider.name,
            providerInstance: bank.instance,
            statementDate: date,
            ...stamp,
          });
        }
        let breaks = 0;
        for (const line of statement.lines) {
          const [added] = await tx
            .insert(escrowStatementLines)
            .values({
              id: newId('ebl'),
              statementId: id,
              providerRef: line.providerRef,
              accountRef: line.accountRef,
              direction: line.direction,
              kind: line.kind,
              amountPaise: line.amountPaise,
              occurredAt: line.occurredAt,
              createdAt: now,
            })
            // A movement is on one statement only; a re-import never doubles it.
            .onConflictDoNothing()
            .returning({ id: escrowStatementLines.id });
          if (added) continue;
          // The bank reported this movement before: the same way is a repeat; another way (an
          // amount, a direction, a kind or another day) is a conflict Finance must look at.
          const [known] = await tx
            .select()
            .from(escrowStatementLines)
            .where(eq(escrowStatementLines.providerRef, line.providerRef));
          const same =
            known?.statementId === id &&
            known.amountPaise === line.amountPaise &&
            known.direction === line.direction &&
            known.kind === line.kind;
          if (same || !known) continue;
          const raised = await raise(tx, id, {
            kind: 'ESCROW_STATEMENT_CONFLICT',
            amountPaise: line.amountPaise,
            ref: line.providerRef,
            ledger: false,
            note: `${line.providerRef} is on the statement as ${line.direction} ${line.kind} ${line.amountPaise} on ${date}, and was reported as ${known.direction} ${known.kind} ${known.amountPaise} before.`,
          });
          if (raised) breaks += 1;
        }
        breaks += await checkLines(tx, id, bank);
        breaks += await checkLedger(tx, id, date, bank);
        // The bank's own days follow on: this opening is the day before's closing.
        const dayBefore = istDate(new Date(istDayStart(date).getTime() - DAY_MS / 2));
        const [previous] = await tx
          .select({ closing: escrowStatements.closingBalancePaise })
          .from(escrowStatements)
          .where(and(statementsOf(bank), eq(escrowStatements.statementDate, dayBefore)));
        if (previous && previous.closing !== statement.openingBalancePaise) {
          const raised = await raise(tx, id, {
            kind: 'ESCROW_BANK_BALANCE',
            amountPaise: statement.openingBalancePaise - previous.closing,
            ref: `escrow-opening:${label}:${date}`,
            ledger: true,
            note: `opening balance ${statement.openingBalancePaise} on ${date}, but ${previous.closing} closed ${dayBefore}.`,
          });
          if (raised) breaks += 1;
        }
        if (many) {
          breaks += await checkBanksTogether(tx, id, date, ledger);
        } else if (statement.closingBalancePaise !== ledger) {
          const raised = await raise(tx, id, {
            kind: 'ESCROW_BANK_BALANCE',
            amountPaise: statement.closingBalancePaise - ledger,
            ref: `escrow-balance:${label}:${date}`,
            ledger: true,
            note: `closing balance ${statement.closingBalancePaise} on ${date}, funds_at_escrow_bank ${ledger}.`,
          });
          if (raised) breaks += 1;
        }
        // What is stored for the day: lines dropped as repeats or conflicts are not counted.
        const [stored] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(escrowStatementLines)
          .where(eq(escrowStatementLines.statementId, id));
        const [saved] = await tx
          .update(escrowStatements)
          .set({ breaksFound: breaks, lineCount: stored?.n ?? 0 })
          .where(eq(escrowStatements.id, id))
          .returning();
        await audit(
          tx,
          actor,
          earlier ? 'escrow_statement.reimported' : 'escrow_statement.imported',
          { type: 'escrow_statement', id },
          { date, lineCount: stored?.n ?? 0, breaksFound: breaks },
          clock,
        );
        return saved as EscrowStatementRow;
      });
      if (row.breaksFound > 0 && deps.logger) {
        deps.logger.warn(
          { statementId: row.id, breaks: row.breaksFound },
          'escrow statement breaks',
        );
      }
      return { ...row, openBreaks: (await openBreaksOf([row.id])).get(row.id) ?? 0 };
    },

    /**
     * The scheduled part, after the daily start (06:30 IST): every day over in the look-back
     * window, from the escrow programme's first account on, that has no statement yet (a day
     * the bank could not give is tried again on the next pass). A day that fails is logged and
     * left for the next pass; it never stops the other sweeps.
     */
    async dailyIfDue(): Promise<number> {
      if (banks.inForce().length === 0) return 0;
      const now = clock.now();
      const ist = new Date(now.getTime() + IST_OFFSET_MS);
      const after = await limits.number('finance.reconciliation.run_after_minutes_ist');
      if (ist.getUTCHours() * 60 + ist.getUTCMinutes() < after) return 0;
      const [first] = await db.select({ at: min(escrowAccounts.createdAt) }).from(escrowAccounts);
      if (!first?.at) return 0;
      const firstDay = istDate(first.at);
      const lookback = await limits.number('finance.reconciliation.lookback_days');
      const days: string[] = [];
      for (let back = lookback; back >= 1; back -= 1) {
        const day = istDate(new Date(now.getTime() - back * DAY_MS));
        if (day >= firstDay && !days.includes(day)) days.push(day);
      }
      if (days.length === 0) return 0;
      const system: Actor = { ref: 'svc_payments', type: 'system', permissions: [] };
      let imported = 0;
      // Each bank's own statements (§8): one bank's outage never holds up another's.
      for (const bank of banks.inForce()) {
        const done = await db
          .select({ day: escrowStatements.statementDate })
          .from(escrowStatements)
          .where(and(statementsOf(bank), inArray(escrowStatements.statementDate, days)));
        for (const day of days.filter((d) => !done.some((r) => r.day === d))) {
          try {
            await service.importStatement(day, system, bank.instance);
            imported += 1;
          } catch (err) {
            if (deps.logger) {
              deps.logger.error(
                { err, date: day, bank: labelOf(bank) },
                'escrow statement import failed',
              );
            }
          }
        }
      }
      return imported;
    },

    /**
     * The latest statements, newest day first, each with its breaks still open (M1): a statement
     * reads as reconciled only when none is, whatever its latest import found new.
     */
    async list() {
      const rows = await db
        .select()
        .from(escrowStatements)
        .orderBy(desc(escrowStatements.statementDate))
        .limit(60);
      const open = await openBreaksOf(rows.map((r) => r.id));
      return rows.map((r) => ({ ...r, openBreaks: open.get(r.id) ?? 0 }));
    },

    async get(id: string) {
      const [found] = await db.select().from(escrowStatements).where(eq(escrowStatements.id, id));
      if (!found) throw new AppError('NOT_FOUND', 404, 'Escrow statement not found.');
      const row = { ...found, openBreaks: (await openBreaksOf([id])).get(id) ?? 0 };
      const lines = await db
        .select()
        .from(escrowStatementLines)
        .where(eq(escrowStatementLines.statementId, id))
        .orderBy(escrowStatementLines.occurredAt);
      const links = await db
        .select({ breakId: escrowStatementBreaks.breakId })
        .from(escrowStatementBreaks)
        .where(eq(escrowStatementBreaks.statementId, id));
      const breaks = links.length
        ? await db
            .select()
            .from(reconciliationBreaks)
            .where(
              inArray(
                reconciliationBreaks.id,
                links.map((l) => l.breakId),
              ),
            )
        : [];
      return { statement: row, lines, breaks };
    },
  };
  return service;
}

export type EscrowStatements = ReturnType<typeof createEscrowStatements>;
