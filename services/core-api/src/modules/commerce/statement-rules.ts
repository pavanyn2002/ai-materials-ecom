// Trade statements' rules (docs/design/trade-extras.md E2, Q2): a calendar month in IST, and the
// month's goods invoices and credit notes summed, credit notes subtracting, in total and by the
// buyer's client label. Pure: the documents come from Payments each time, never stored as money.
import { AppError } from '@platform/kernel';

export const STATEMENT_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const IST_MS = 330 * 60_000;

/** Q2: the month's first instant in IST and the next month's, so `from <= issuedAt < to`. */
export function istMonthBounds(month: string): { from: Date; to: Date } {
  if (!STATEMENT_MONTH.test(month)) {
    throw new AppError('MONTH_INVALID', 422, 'Give the month as YYYY-MM.');
  }
  const [year, mon] = month.split('-').map(Number) as [number, number];
  return {
    from: new Date(Date.UTC(year, mon - 1, 1) - IST_MS),
    to: new Date(Date.UTC(year, mon, 1) - IST_MS),
  };
}

/** A goods invoice, credit note or debit note (FG-05) as Payments issued it, in paise. */
export interface StatementDocument {
  kind: 'supply' | 'credit_note' | 'debit_note';
  taxablePaise: bigint;
  cgstPaise: bigint;
  sgstPaise: bigint;
  igstPaise: bigint;
  totalPaise: bigint;
}

export interface StatementTotals {
  taxablePaise: bigint;
  cgstPaise: bigint;
  sgstPaise: bigint;
  igstPaise: bigint;
  totalPaise: bigint;
}

const ZERO: StatementTotals = {
  taxablePaise: 0n,
  cgstPaise: 0n,
  sgstPaise: 0n,
  igstPaise: 0n,
  totalPaise: 0n,
};

/** E2: a document's amounts as the statement counts them: a credit note's are negative. */
export function signed(doc: StatementDocument): StatementTotals {
  const sign = doc.kind === 'credit_note' ? -1n : 1n;
  return {
    taxablePaise: sign * doc.taxablePaise,
    cgstPaise: sign * doc.cgstPaise,
    sgstPaise: sign * doc.sgstPaise,
    igstPaise: sign * doc.igstPaise,
    totalPaise: sign * doc.totalPaise,
  };
}

/** E2: the documents' sums, credit notes subtracting; zero for none (§7). */
export function statementTotals(docs: readonly StatementDocument[]): StatementTotals {
  return docs.map(signed).reduce(
    (acc, d) => ({
      taxablePaise: acc.taxablePaise + d.taxablePaise,
      cgstPaise: acc.cgstPaise + d.cgstPaise,
      sgstPaise: acc.sgstPaise + d.sgstPaise,
      igstPaise: acc.igstPaise + d.igstPaise,
      totalPaise: acc.totalPaise + d.totalPaise,
    }),
    ZERO,
  );
}

/** E1, E2: the documents grouped by client label, named ones first by name, unlabelled last. */
export function byClient<T extends StatementDocument & { clientLabel: string | null }>(
  docs: readonly T[],
): { client: string | null; documents: number; totals: StatementTotals }[] {
  const groups = new Map<string | null, T[]>();
  for (const doc of docs)
    groups.set(doc.clientLabel, [...(groups.get(doc.clientLabel) ?? []), doc]);
  return [...groups.entries()]
    .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b)))
    .map(([client, group]) => ({
      client,
      documents: group.length,
      totals: statementTotals(group),
    }));
}

/** FG-23 (off-platform-purchases.md O-V1): an outside supplier's confirmed invoice or credit note. */
export interface OutsideStatementDocument {
  kind: 'invoice' | 'credit_note';
  taxablePaise: bigint;
  gstPaise: bigint;
  totalPaise: bigint;
}

export interface OutsideStatementTotals {
  taxablePaise: bigint;
  gstPaise: bigint;
  totalPaise: bigint;
}

/** O-V1: the outside documents' sums, credit notes subtracting; kept apart from the platform's. */
export function outsideStatementTotals(
  docs: readonly OutsideStatementDocument[],
): OutsideStatementTotals {
  return docs.reduce(
    (acc, d) => {
      const sign = d.kind === 'credit_note' ? -1n : 1n;
      return {
        taxablePaise: acc.taxablePaise + sign * d.taxablePaise,
        gstPaise: acc.gstPaise + sign * d.gstPaise,
        totalPaise: acc.totalPaise + sign * d.totalPaise,
      };
    },
    { taxablePaise: 0n, gstPaise: 0n, totalPaise: 0n },
  );
}

/** O-V1: the month's first day and the next month's, as calendar days (`from <= day < to`). */
export function monthDays(month: string): { from: string; to: string } {
  const { from, to } = istMonthBounds(month);
  const day = (at: Date) => new Date(at.getTime() + IST_MS).toISOString().slice(0, 10);
  return { from: day(from), to: day(to) };
}
