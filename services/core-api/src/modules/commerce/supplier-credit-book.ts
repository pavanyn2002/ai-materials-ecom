// The credit book (docs/design/supplier-credit.md §12; TD-17): what a buying business owes a
// supplier on its credit account, read as a period's statement with running balances for the
// account's parties and Ops, and as a section of the supplier's TD-18 statement by buyer. The
// ledger writes each movement in its own change's transaction (`writeMovement`); this reads them
// and moves nothing.
import { istDate, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, gte, lt, sql, type SQL } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import { statementPeriod, type StatementPeriod } from './supplier-account-rules';
import {
  commerceSupplierCreditAccounts,
  commerceSupplierCreditMovements,
  type CreditAccount,
} from './schema-supplier-credit';
import {
  BOOK_KINDS,
  bookStatement,
  emptyBookTotals,
  type BookKind,
  type BookTotals,
} from './supplier-credit-book-rules';
import type { AccountView, CreditAccounts, Viewer } from './supplier-credit-accounts';
import { LINES_MAX, RANGE_DAYS_MAX } from './supplier-statement-settings';

const mv = commerceSupplierCreditMovements;

/** Buyers listed in the supplier's section; the totals cover all of them. */
const BUYERS_MAX = 500;

export interface MovementInput {
  account: Pick<CreditAccount, 'id' | 'supplierOrgId' | 'buyerOrgId'>;
  kind: BookKind;
  /** Signed: + adds to what the buyer owes. Zero writes nothing. */
  amountPaise: bigint;
  occurredAt: Date;
  orderId?: string | null;
  paymentId?: string | null;
  ref: string;
  postedAt: Date;
}

/**
 * CB3, CB4: one movement, in the caller's transaction under the account's lock. Its key (the
 * account, kind and record) refuses a second; a zero moves nothing and is not written.
 */
export async function writeMovement(tx: Tx, input: MovementInput): Promise<void> {
  if (input.amountPaise === 0n) return;
  await tx
    .insert(mv)
    .values({
      id: newId('ccm'),
      accountId: input.account.id,
      supplierOrgId: input.account.supplierOrgId,
      buyerOrgId: input.account.buyerOrgId,
      kind: input.kind,
      amountPaise: input.amountPaise,
      occurredAt: input.occurredAt,
      orderId: input.orderId ?? null,
      paymentId: input.paymentId ?? null,
      ref: input.ref.slice(0, 200),
      postedAt: input.postedAt,
    })
    .onConflictDoNothing();
}

export interface BookLine {
  id: string;
  kind: BookKind;
  amountPaise: bigint;
  /** What the buyer owed after it. */
  balancePaise: bigint;
  occurredAt: Date;
  postedAt: Date;
  orderId: string | null;
  paymentId: string | null;
  ref: string;
}

export interface AccountBookStatement {
  account: AccountView;
  from: string;
  to: string;
  openingPaise: bigint;
  totals: BookTotals;
  closingPaise: bigint;
  lines: BookLine[];
  /** Movements of the period beyond those listed; the totals cover them. */
  linesOmitted: number;
}

export interface BuyerBook {
  accountId: string;
  buyerOrgId: string;
  buyerName: string | null;
  openingPaise: bigint;
  totals: BookTotals;
  closingPaise: bigint;
}

/** The supplier's TD-18 section (CB5): its own opening and closing, never added to held money. */
export interface SupplierCreditBook {
  openingPaise: bigint;
  totals: BookTotals;
  closingPaise: bigint;
  byBuyer: BuyerBook[];
}

const big = (value: string | number | bigint | null | undefined) => BigInt(value ?? 0);

export function createCreditBook(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  accounts: Pick<CreditAccounts, 'visible' | 'views' | 'detail'>;
}) {
  const { db, clock, settings, accounts } = deps;

  /** Opening and the period's sums by kind, for one account or every account of a supplier. */
  async function sumsBy(scope: SQL, period: StatementPeriod) {
    const start = period.start.toISOString();
    return db
      .select({
        accountId: mv.accountId,
        buyerOrgId: mv.buyerOrgId,
        kind: mv.kind,
        opening: sql<string>`coalesce(sum(${mv.amountPaise}) filter (where ${mv.occurredAt} < ${start}::timestamptz), 0)`,
        moved: sql<string>`coalesce(sum(${mv.amountPaise}) filter (where ${mv.occurredAt} >= ${start}::timestamptz), 0)`,
        count: sql<number>`(count(*) filter (where ${mv.occurredAt} >= ${start}::timestamptz))::int`,
      })
      .from(mv)
      .where(and(scope, lt(mv.occurredAt, period.end)))
      .groupBy(mv.accountId, mv.buyerOrgId, mv.kind);
  }

  async function ofAccount(accountId: string, period: StatementPeriod) {
    const sums = await sumsBy(eq(mv.accountId, accountId), period);
    let openingPaise = 0n;
    let counted = 0;
    const totals = emptyBookTotals();
    for (const row of sums) {
      openingPaise += big(row.opening);
      totals[row.kind] += big(row.moved);
      counted += Number(row.count);
    }
    const rows = await db
      .select()
      .from(mv)
      .where(
        and(
          eq(mv.accountId, accountId),
          gte(mv.occurredAt, period.start),
          lt(mv.occurredAt, period.end),
        ),
      )
      .orderBy(asc(mv.occurredAt), asc(mv.postedAt), asc(mv.id))
      .limit(settings.at(LINES_MAX, clock.now()));
    // The running balances of the lines listed step from the opening (CB2); the totals and the
    // closing cover every movement of the period, listed or not.
    const listed = bookStatement(openingPaise, rows);
    const closingPaise = openingPaise + BOOK_KINDS.reduce((acc, k) => acc + totals[k], 0n);
    return {
      openingPaise,
      totals,
      closingPaise,
      lines: listed.lines.map((l) => ({
        id: l.id,
        kind: l.kind,
        amountPaise: l.amountPaise,
        balancePaise: l.balancePaise,
        occurredAt: l.occurredAt,
        postedAt: l.postedAt,
        orderId: l.orderId,
        paymentId: l.paymentId,
        ref: l.ref,
      })),
      linesOmitted: Math.max(0, counted - rows.length),
    };
  }

  return {
    /** S3's period (TD-18's rule and its `range_days_max`); the current IST month by default. */
    period(input: {
      month?: string | undefined;
      from?: string | undefined;
      to?: string | undefined;
    }) {
      const now = clock.now();
      return statementPeriod(input, istDate(now), settings.at(RANGE_DAYS_MAX, now));
    },

    /** CB2, CB6: one account's statement for its buyer, its supplier or Ops; another's is 404. */
    async statement(
      accountId: string,
      viewer: Viewer,
      period: StatementPeriod,
    ): Promise<AccountBookStatement> {
      // The detail read answers 404 for another's account (SC7) and gives the figures now.
      const detail = await accounts.detail(accountId, viewer);
      const book = await ofAccount(accountId, period);
      return { account: detail.account, from: period.from, to: period.to, ...book };
    },

    /** CB5: the supplier's section of its TD-18 statement, over every account, by buyer. */
    async ofSupplier(supplierOrgId: string, period: StatementPeriod): Promise<SupplierCreditBook> {
      const sums = await sumsBy(eq(mv.supplierOrgId, supplierOrgId), period);
      const byAccount = new Map<string, BuyerBook>();
      const all = { openingPaise: 0n, totals: emptyBookTotals(), closingPaise: 0n };
      for (const row of sums) {
        let found = byAccount.get(row.accountId);
        if (!found) {
          found = {
            accountId: row.accountId,
            buyerOrgId: row.buyerOrgId,
            buyerName: null,
            openingPaise: 0n,
            totals: emptyBookTotals(),
            closingPaise: 0n,
          };
          byAccount.set(row.accountId, found);
        }
        const opening = big(row.opening);
        const moved = big(row.moved);
        found.openingPaise += opening;
        found.totals[row.kind] += moved;
        found.closingPaise += opening + moved;
        all.openingPaise += opening;
        all.totals[row.kind] += moved;
        all.closingPaise += opening + moved;
      }
      const ids = [...byAccount.keys()];
      if (ids.length > 0) {
        const rows = await db
          .select()
          .from(commerceSupplierCreditAccounts)
          .where(eq(commerceSupplierCreditAccounts.supplierOrgId, supplierOrgId));
        const names = new Map(
          (await accounts.views(rows.filter((r) => byAccount.has(r.id)))).map((v) => [
            v.id,
            v.buyerName,
          ]),
        );
        for (const b of byAccount.values()) b.buyerName = names.get(b.accountId) ?? null;
      }
      const byBuyer = [...byAccount.values()]
        .sort(
          (x, y) =>
            (x.buyerName ?? x.buyerOrgId).localeCompare(y.buyerName ?? y.buyerOrgId) ||
            x.accountId.localeCompare(y.accountId),
        )
        .slice(0, BUYERS_MAX);
      return { ...all, byBuyer };
    },
  };
}

export type CreditBook = ReturnType<typeof createCreditBook>;
