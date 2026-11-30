// What the supplier-credit services share (docs/design/supplier-credit.md; TD-17): the context each
// is built with, locking and patching an account, reading its entries, and the figures an account
// shows. Every change to an account's entries, payments or approvals takes the account's row lock
// first (SC2), so the figures read under it are the figures decided on.
import type { EventDefinition } from '@platform/contracts';
import { AppError, istDate, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { z } from 'zod';
import type { SettingsReader } from '../settings';
import type { MsmeRule } from './msme-payment-rules';
import {
  MSME_DAYS_WITH_AGREEMENT,
  MSME_DAYS_WITHOUT_AGREEMENT,
  MSME_ENABLED,
  MSME_WARN_DAYS,
} from './msme-payment-settings';
import { CREDIT_BLOCK_OVERDUE, CREDIT_BLOCK_OVERDUE_DAYS } from './supplier-credit-settings';
import {
  commerceSupplierCreditAccounts,
  commerceSupplierCreditEntries,
  type CreditAccount,
  type CreditEntry,
} from './schema-supplier-credit';
import {
  availableOf,
  exposureOf,
  overdueBlocks,
  owedOn,
  standingOf,
  type OverdueRule,
} from './supplier-credit-rules';
import type { Actor } from './store';

/** What every supplier-credit service is built from. */
export interface CreditContext {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  audit: (
    tx: Tx,
    actor: Actor | null,
    action: string,
    aggregate: { type: string; id: string },
    after: unknown,
  ) => Promise<unknown>;
  publish: <TType extends string, TData extends z.ZodObject>(
    tx: Tx,
    definition: EventDefinition<TType, TData>,
    data: z.input<TData>,
  ) => Promise<unknown>;
}

export const accountNotFound = () => new AppError('NOT_FOUND', 404, 'No such credit account.');

export const aggregateOf = (id: string, type = 'supplier_credit_account') => ({ type, id });

/** The IST day now: due days, payment days and reminders are all IST days. */
export const todayOf = (ctx: Pick<CreditContext, 'clock'>): string => istDate(ctx.clock.now());

/** The supplier's scope for its settings. */
export const supplierScope = (supplierOrgId: string): string => `party:${supplierOrgId}`;

/** D9's rule for one supplier, as its settings stand now. */
export function overdueRuleOf(ctx: CreditContext, supplierOrgId: string): OverdueRule {
  const now = ctx.clock.now();
  const scope = supplierScope(supplierOrgId);
  return {
    enabled: ctx.settings.at(CREDIT_BLOCK_OVERDUE, now, scope),
    graceDays: ctx.settings.at(CREDIT_BLOCK_OVERDUE_DAYS, now, scope),
  };
}

/** FG-03 (msme-payments.md MP1): the MSMED Act's days as the settings stand now. */
export function msmeRuleOf(ctx: Pick<CreditContext, 'clock' | 'settings'>): MsmeRule {
  const now = ctx.clock.now();
  return {
    enabled: ctx.settings.at(MSME_ENABLED, now),
    withAgreementDays: ctx.settings.at(MSME_DAYS_WITH_AGREEMENT, now),
    withoutAgreementDays: ctx.settings.at(MSME_DAYS_WITHOUT_AGREEMENT, now),
    warnDaysBefore: ctx.settings.at(MSME_WARN_DAYS, now),
  };
}

export async function lockAccount(tx: Tx, accountId: string): Promise<CreditAccount> {
  const [row] = await tx
    .select()
    .from(commerceSupplierCreditAccounts)
    .where(eq(commerceSupplierCreditAccounts.id, accountId))
    .for('update');
  if (!row) throw accountNotFound();
  return row;
}

/** An account changed, its version up; always under its lock. */
export async function patchAccount(
  ctx: CreditContext,
  tx: Tx,
  row: CreditAccount,
  set: Partial<CreditAccount>,
): Promise<CreditAccount> {
  const [updated] = await tx
    .update(commerceSupplierCreditAccounts)
    .set({ ...set, version: row.version + 1, updatedAt: ctx.clock.now() })
    .where(eq(commerceSupplierCreditAccounts.id, row.id))
    .returning();
  return updated!;
}

export const entriesOf = (exec: Db | Tx, accountId: string): Promise<CreditEntry[]> =>
  exec
    .select()
    .from(commerceSupplierCreditEntries)
    .where(eq(commerceSupplierCreditEntries.accountId, accountId))
    .orderBy(asc(commerceSupplierCreditEntries.createdAt), asc(commerceSupplierCreditEntries.id));

/** The entries that still count: open ones. */
export const openEntriesOf = (exec: Db | Tx, accountId: string): Promise<CreditEntry[]> =>
  exec
    .select()
    .from(commerceSupplierCreditEntries)
    .where(
      and(
        eq(commerceSupplierCreditEntries.accountId, accountId),
        eq(commerceSupplierCreditEntries.status, 'open'),
      ),
    )
    .orderBy(asc(commerceSupplierCreditEntries.createdAt), asc(commerceSupplierCreditEntries.id));

/** An entry changed, its version up; always under its account's lock. */
export async function patchEntry(
  ctx: CreditContext,
  tx: Tx,
  row: CreditEntry,
  set: Partial<CreditEntry>,
): Promise<CreditEntry> {
  const [updated] = await tx
    .update(commerceSupplierCreditEntries)
    .set({ ...set, version: row.version + 1, updatedAt: ctx.clock.now() })
    .where(eq(commerceSupplierCreditEntries.id, row.id))
    .returning();
  return updated!;
}

/** Entries by account, for the accounts a list shows. */
export async function entriesByAccount(
  exec: Db | Tx,
  accountIds: readonly string[],
): Promise<Map<string, CreditEntry[]>> {
  const byAccount = new Map<string, CreditEntry[]>();
  if (accountIds.length === 0) return byAccount;
  const rows = await exec
    .select()
    .from(commerceSupplierCreditEntries)
    .where(inArray(commerceSupplierCreditEntries.accountId, [...accountIds]))
    .orderBy(asc(commerceSupplierCreditEntries.createdAt), asc(commerceSupplierCreditEntries.id));
  for (const row of rows)
    byAccount.set(row.accountId, [...(byAccount.get(row.accountId) ?? []), row]);
  return byAccount;
}

/** The figures of an account, from its entries (D6, D9). */
export interface Figures {
  exposurePaise: bigint;
  availablePaise: bigint;
  /** What is owed on entries past their due day and not disputed. */
  overduePaise: bigint;
  /** What is owed on entries due today or earlier, disputed or not. */
  dueNowPaise: bigint;
  openEntries: number;
  /** Whether an undisputed entry blocks a new order today (D9). */
  blocked: boolean;
}

export function figuresOf(
  account: Pick<CreditAccount, 'limitPaise'>,
  entries: readonly CreditEntry[],
  today: string,
  rule: OverdueRule,
): Figures {
  const open = entries.filter((e) => e.status === 'open');
  const exposurePaise = exposureOf(open);
  const standings = open.map((e) => ({ e, standing: standingOf(e, today) }));
  const sum = (pick: (s: (typeof standings)[number]) => boolean) =>
    standings.filter(pick).reduce((total, s) => total + owedOn(s.e), 0n);
  return {
    exposurePaise,
    availablePaise: availableOf(account.limitPaise, exposurePaise),
    overduePaise: sum((s) => s.standing === 'overdue'),
    dueNowPaise: sum((s) => s.standing === 'overdue' || s.standing === 'due'),
    openEntries: open.length,
    blocked: overdueBlocks(open, today, rule),
  };
}
