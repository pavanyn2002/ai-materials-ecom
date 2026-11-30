// MSME dues (docs/design/msme-payments.md MP5, MP6; FG-03): the orders a business bought on an
// MSME supplier's credit that are delivered and not yet paid, for the buyer (what it owes and when
// its income-tax deduction is at stake, s.43B(h)) and for the supplier (what it is owed past the
// MSMED Act's day). Each party sees only its own accounts' orders. Reads only.
import { and, asc, eq, isNotNull } from 'drizzle-orm';
import { deductionOf, type Deduction } from './msme-payment-rules';
import {
  commerceSupplierCreditAccounts,
  commerceSupplierCreditEntries,
} from './schema-supplier-credit';
import { daysPastDue, owedOn, standingOf, type Standing } from './supplier-credit-rules';
import { todayOf, type CreditContext } from './supplier-credit-store';

/** At most this many of a business's dues in one list, soonest due first. */
export const MSME_DUES_MAX = 200;

export interface MsmeDue {
  accountId: string;
  entryId: string;
  orderId: string;
  supplierOrgId: string;
  buyerOrgId: string;
  /** The other party's name, as the reader sees it. */
  counterpartyName: string | null;
  udyamNumber: string;
  writtenAgreement: boolean;
  termsDays: number;
  owedPaise: bigint;
  deliveredOn: string;
  dueOn: string;
  standing: Standing;
  daysPastDue: number;
  deduction: Deduction;
  purchaseYear: string;
  yearEndsOn: string;
}

export function createMsmeDues(
  ctx: CreditContext,
  deps: { names?: ((orgIds: readonly string[]) => Promise<Map<string, string>>) | undefined },
) {
  const e = commerceSupplierCreditEntries;
  const a = commerceSupplierCreditAccounts;
  return {
    /** MP5, MP6: the party's open, delivered MSME orders with something owed, soonest due first. */
    async list(viewer: { kind: 'buyer' | 'supplier'; orgId: string }): Promise<MsmeDue[]> {
      const mine =
        viewer.kind === 'buyer'
          ? eq(a.buyerOrgId, viewer.orgId)
          : eq(a.supplierOrgId, viewer.orgId);
      const rows = await ctx.db
        .select({ entry: e, supplierOrgId: a.supplierOrgId, buyerOrgId: a.buyerOrgId })
        .from(e)
        .innerJoin(a, eq(a.id, e.accountId))
        .where(and(mine, eq(e.status, 'open'), isNotNull(e.udyamNumber), isNotNull(e.dueOn)))
        .orderBy(asc(e.dueOn), asc(e.createdAt), asc(e.id))
        .limit(MSME_DUES_MAX);
      const other = (r: (typeof rows)[number]) =>
        viewer.kind === 'buyer' ? r.supplierOrgId : r.buyerOrgId;
      const names =
        deps.names && rows.length > 0
          ? await deps.names([...new Set(rows.map(other))]).catch(() => new Map<string, string>())
          : new Map<string, string>();
      const today = todayOf(ctx);
      return rows.flatMap((r): MsmeDue[] => {
        const { entry } = r;
        const owed = owedOn(entry);
        if (owed <= 0n || entry.dueOn === null || entry.deliveredOn === null) return [];
        const tax = deductionOf(entry.deliveredOn, entry.dueOn, today);
        return [
          {
            accountId: entry.accountId,
            entryId: entry.id,
            orderId: entry.orderId,
            supplierOrgId: r.supplierOrgId,
            buyerOrgId: r.buyerOrgId,
            counterpartyName: names.get(other(r)) ?? null,
            udyamNumber: entry.udyamNumber!,
            writtenAgreement: entry.writtenAgreement,
            termsDays: entry.termsDays,
            owedPaise: owed,
            deliveredOn: entry.deliveredOn,
            dueOn: entry.dueOn,
            standing: standingOf(entry, today),
            daysPastDue: daysPastDue(entry.dueOn, today),
            ...tax,
          },
        ];
      });
    },
  };
}

export type MsmeDues = ReturnType<typeof createMsmeDues>;
