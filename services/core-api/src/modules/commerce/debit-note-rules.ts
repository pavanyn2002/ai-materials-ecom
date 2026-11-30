// A price increase after a seller order was invoiced (docs/design/gst-documents.md §3; FG-05):
// the lines a seller may debit and their GST, the states a note moves through, and what the
// order's release adds for it. Pure; money in integer paise.
import { Money } from '@platform/kernel';
import type { OrderLine } from './rules';

export const DEBIT_NOTE_STATUSES = [
  /** The seller asked; the buyer has not paid. */
  'proposed',
  /** The buyer opened the top-up that pays it; not captured yet. */
  'accepted',
  /** The money is in the order's hold; the debit note is not issued yet. */
  'paid',
  /** Payments issued the debit note. */
  'issued',
  'declined',
  'withdrawn',
  /** The order ended before it was paid, or before a paid one was issued (its money went back). */
  'lapsed',
  /**
   * FG-12 (money-edges.md M5): stuck `paid`, voided by Ops with a reason: its money went back to
   * the buyer and no document was issued.
   */
  'voided',
] as const;
export type DebitNoteStatus = (typeof DEBIT_NOTE_STATUSES)[number];

/** Open: blocks another increase on the order. */
export const OPEN_DEBIT_STATUSES: readonly DebitNoteStatus[] = ['proposed', 'accepted', 'paid'];

/**
 * D3: money on its way or in the hold without its document: the order is not released (nor its
 * release scheduled) until the note is issued or ends.
 */
export const releaseWaits = (status: DebitNoteStatus): boolean =>
  status === 'accepted' || status === 'paid';

/** The order statuses an increase is proposed and paid in: invoiced, not yet delivered. */
export const DEBITABLE_ORDER_STATUSES = ['dispatched'] as const;

/** One debited line, as stored (strings) and as sent to Payments. */
export interface StoredDebitLine {
  lineNo: number;
  /** Further quantity, up to three decimals; "0" when only the price rose. */
  quantity: string;
  taxablePaise: string;
  gstPaise: string;
}

export interface DebitLineInput {
  lineNo: number;
  quantity: string;
  taxablePaise: bigint;
}

export type DebitProblem =
  | { line: number; problem: 'unknown' | 'repeated' | 'levied' | 'amount' | 'quantity' }
  | { line: null; problem: 'lines' | 'total' };

const QUANTITY = /^\d{1,7}(\.\d{1,3})?$/;
/** Most lines one note debits; and the most one note may add, ₹1 crore, a sanity bound. */
export const MAX_DEBIT_LINES = 100;
export const MAX_DEBIT_PAISE = 1_000_000_000n;

/** The GST on a further taxable value at the line's rate, rounded as Payments checks it. */
export const debitGst = (taxablePaise: bigint, gstRateBps: number): bigint =>
  Money.percentage(Money.ofPaise(taxablePaise), BigInt(gstRateBps)).amountPaise;

/**
 * The problems of a proposed increase against the order's lines; none means it may be proposed.
 * A line bearing a levy besides GST is not debited (D4): its levy's base would change too.
 */
export function debitProblems(
  orderLines: readonly Pick<OrderLine, 'lineNo' | 'levies'>[],
  lines: readonly DebitLineInput[],
): DebitProblem[] {
  const out: DebitProblem[] = [];
  if (lines.length === 0 || lines.length > MAX_DEBIT_LINES)
    out.push({ line: null, problem: 'lines' });
  const seen = new Set<number>();
  for (const l of lines) {
    const source = orderLines.find((o) => o.lineNo === l.lineNo);
    if (!source) out.push({ line: l.lineNo, problem: 'unknown' });
    else if ((source.levies ?? []).length > 0) out.push({ line: l.lineNo, problem: 'levied' });
    if (seen.has(l.lineNo)) out.push({ line: l.lineNo, problem: 'repeated' });
    seen.add(l.lineNo);
    if (l.taxablePaise <= 0n) out.push({ line: l.lineNo, problem: 'amount' });
    if (!QUANTITY.test(l.quantity)) out.push({ line: l.lineNo, problem: 'quantity' });
  }
  const total = lines.reduce((acc, l) => acc + (l.taxablePaise > 0n ? l.taxablePaise : 0n), 0n);
  if (total > MAX_DEBIT_PAISE) out.push({ line: null, problem: 'total' });
  return out;
}

/** The lines as stored, each with its GST at the order line's rate, and what the buyer pays. */
export function pricedDebit(
  orderLines: readonly Pick<OrderLine, 'lineNo' | 'gstRateBps'>[],
  lines: readonly DebitLineInput[],
): { lines: StoredDebitLine[]; amountPaise: bigint } {
  const priced = lines.map((l) => {
    const rate = orderLines.find((o) => o.lineNo === l.lineNo)?.gstRateBps ?? 0;
    return {
      lineNo: l.lineNo,
      quantity: l.quantity,
      taxablePaise: String(l.taxablePaise),
      gstPaise: String(debitGst(l.taxablePaise, rate)),
    };
  });
  const amountPaise = priced.reduce(
    (acc, l) => acc + BigInt(l.taxablePaise) + BigInt(l.gstPaise),
    0n,
  );
  return { lines: priced, amountPaise };
}

/** The issued notes' lines summed per order line: what the release adds to each line (D2). */
export function debitedByLine(
  notes: readonly { lines: readonly StoredDebitLine[] }[],
): { lineNo: number; taxablePaise: bigint; gstPaise: bigint }[] {
  const by = new Map<number, { taxablePaise: bigint; gstPaise: bigint }>();
  for (const l of notes.flatMap((n) => n.lines)) {
    const seen = by.get(l.lineNo) ?? { taxablePaise: 0n, gstPaise: 0n };
    by.set(l.lineNo, {
      taxablePaise: seen.taxablePaise + BigInt(l.taxablePaise),
      gstPaise: seen.gstPaise + BigInt(l.gstPaise),
    });
  }
  return [...by.entries()].sort(([a], [b]) => a - b).map(([lineNo, v]) => ({ lineNo, ...v }));
}
