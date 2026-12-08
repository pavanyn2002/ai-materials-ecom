// What the Tally export makes of a seller's documents (docs/design/seller-api.md §6.1, §6.2): a
// voucher per goods invoice, counter bill, counter credit note, release's deductions and settled
// payout, each balancing to the paisa (T1) from the amounts as issued.
import { z } from 'zod';
import type { TallyBill, TallyCreditNote, TallyOrder, TallyStatement } from './ports';
import { balances, type Voucher, type VoucherEntry } from './tally-xml';

/** The ledgers a seller's Tally company needs (§6.2), with the names it starts with. */
export const DEFAULT_LEDGERS = {
  marketplace: 'Marketplace Settlement',
  marketplaceSales: 'Sales - Marketplace',
  counterSales: 'Sales - Counter',
  outputCgst: 'Output CGST',
  outputSgst: 'Output SGST',
  outputIgst: 'Output IGST',
  cash: 'Cash',
  upi: 'UPI Collections',
  card: 'Card Collections',
  counterCredit: 'Counter Credit Customers',
  commission: 'Marketplace Commission',
  inputGstFees: 'Input GST on Marketplace Fees',
  tdsReceivable: 'TDS Receivable (e-commerce)',
  tcsReceivable: 'TCS Receivable (GST)',
  bank: 'Bank',
} as const;
export type LedgerKey = keyof typeof DEFAULT_LEDGERS;
export type Ledgers = Record<LedgerKey, string>;
export const LEDGER_KEYS = Object.keys(DEFAULT_LEDGERS) as LedgerKey[];

/** The GST ledgers among them, which the fixture checks are named and used for tax only. */
export const GST_LEDGER_KEYS: readonly LedgerKey[] = [
  'outputCgst',
  'outputSgst',
  'outputIgst',
  'inputGstFees',
];

/** A ledger name: 1–100 characters, no control characters (§6.2). */
export const LedgerName = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\p{Cc}]+$/u, 'no control characters');

export const LedgersBody = z.object(
  Object.fromEntries(LEDGER_KEYS.map((k) => [k, LedgerName])) as Record<
    LedgerKey,
    typeof LedgerName
  >,
);

/** Saved names over the defaults; a key not saved (or not valid any more) keeps its default. */
export function ledgersOf(saved: Readonly<Record<string, unknown>> | null | undefined): Ledgers {
  return Object.fromEntries(
    LEDGER_KEYS.map((k) => {
      const value = LedgerName.safeParse(saved?.[k]);
      return [k, value.success ? value.data : DEFAULT_LEDGERS[k]];
    }),
  ) as Ledgers;
}

/** Entries without the zero ones. */
const entries = (...list: VoucherEntry[]) => list.filter((e) => e.amountPaise !== 0n);
const sum = (list: readonly bigint[]) => list.reduce((a, b) => a + b, 0n);

/** Q8: a line's GST halved, the odd paisa to CGST, as the counter halves it (seller-pos.md P6). */
export function splitGst(
  lineGst: readonly bigint[],
  totalGst: bigint,
): { cgst: bigint; sgst: bigint } {
  const sgst = sum(lineGst.map((g) => g / 2n));
  return { cgst: totalGst - sgst, sgst };
}

/**
 * The ledger a levy besides GST is booked to, by its return column (adaptability.md §4.2, R3-16):
 * `cess` is "Output Cess", `state_levy` "Output State Levy".
 */
export const levyLedger = (returnColumn: string): string =>
  `Output ${returnColumn
    .split('_')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')}`;

/** A goods invoice: the marketplace owes the seller its total (§6.1). */
export function salesVoucher(order: TallyOrder, l: Ledgers): Voucher {
  // Its levies besides GST each in their return column's ledger (R3-16); the rest is its GST.
  const levies = order.levies ?? [];
  const gst = order.amountPaise - order.taxablePaise - sum(levies.map((v) => v.amountPaise));
  const tax: VoucherEntry[] = order.interstate
    ? [{ ledger: l.outputIgst, amountPaise: -gst }]
    : (() => {
        const { cgst, sgst } = splitGst(order.lineGstPaise, gst);
        return [
          { ledger: l.outputCgst, amountPaise: -cgst },
          { ledger: l.outputSgst, amountPaise: -sgst },
        ];
      })();
  return {
    type: 'Sales',
    remoteId: order.id,
    number: order.invoiceNumber,
    date: order.dispatchedAt,
    party: l.marketplace,
    narration: `Marketplace order ${order.id}${order.checkoutId ? ` (checkout ${order.checkoutId})` : ''}`,
    entries: entries(
      { ledger: l.marketplace, amountPaise: order.amountPaise },
      { ledger: l.marketplaceSales, amountPaise: -order.taxablePaise },
      ...tax,
      ...levies.map((v) => ({ ledger: levyLedger(v.returnColumn), amountPaise: -v.amountPaise })),
    ),
  };
}

const TENDER_LEDGER: Record<string, LedgerKey> = {
  cash: 'cash',
  upi: 'upi',
  card: 'card',
  credit: 'counterCredit',
};

/** The tenders' amounts by ledger, in the order first used. */
function byLedger(tenders: readonly { method: string; amountPaise: bigint }[], l: Ledgers) {
  const totals = new Map<string, bigint>();
  for (const t of tenders) {
    const ledger = l[TENDER_LEDGER[t.method] ?? 'cash'];
    totals.set(ledger, (totals.get(ledger) ?? 0n) + t.amountPaise);
  }
  return [...totals.entries()];
}

/** A counter bill: paid by its tenders; null when they do not add up to its total (warned). */
export function counterBillVoucher(bill: TallyBill, l: Ledgers): Voucher | null {
  const paid = byLedger(bill.tenders, l);
  if (sum(paid.map(([, a]) => a)) !== bill.totalPaise) return null;
  return {
    type: 'Sales',
    remoteId: bill.id,
    number: bill.number,
    date: bill.billedAt,
    party: paid[0]?.[0] ?? l.cash,
    narration: `Counter bill ${bill.number}`,
    entries: entries(
      ...paid.map(([ledger, amountPaise]) => ({ ledger, amountPaise })),
      { ledger: l.counterSales, amountPaise: -bill.taxablePaise },
      { ledger: l.outputCgst, amountPaise: -bill.cgstPaise },
      { ledger: l.outputSgst, amountPaise: -bill.sgstPaise },
    ),
  };
}

/** A counter credit note: the sale and its tax undone, paid back by the refund's method. */
export function creditNoteVoucher(note: TallyCreditNote, l: Ledgers): Voucher {
  const refund = l[TENDER_LEDGER[note.refundMethod] ?? 'cash'];
  return {
    type: 'Credit Note',
    remoteId: note.id,
    number: note.number,
    date: note.createdAt,
    party: refund,
    narration: `Return against counter bill ${note.billNumber}`,
    entries: entries(
      { ledger: l.counterSales, amountPaise: note.taxablePaise },
      { ledger: l.outputCgst, amountPaise: note.cgstPaise },
      { ledger: l.outputSgst, amountPaise: note.sgstPaise },
      { ledger: refund, amountPaise: -note.totalPaise },
    ),
  };
}

/**
 * A release's own id (§6.1 `REMOTEID`): its hold, and a part release's number on it (money-edges.md
 * M1), so a hold's part releases and the release of its rest are each a voucher of their own.
 */
export const releaseKey = (release: { holdId: string; part: number | null }): string =>
  release.part === null ? release.holdId : `${release.holdId}:part-${release.part}`;

/** A release's deductions: commission, its GST, TDS and TCS against the marketplace (§6.1). */
export function deductionsVoucher(
  release: TallyStatement['releases'][number],
  l: Ledgers,
): Voucher | null {
  const debits = entries(
    { ledger: l.commission, amountPaise: release.commissionPaise },
    { ledger: l.inputGstFees, amountPaise: release.commissionGstPaise },
    { ledger: l.tdsReceivable, amountPaise: release.tdsPaise },
    { ledger: l.tcsReceivable, amountPaise: release.tcsPaise },
  );
  const total = sum(debits.map((e) => e.amountPaise));
  if (total === 0n) return null;
  return {
    type: 'Journal',
    remoteId: releaseKey(release),
    number: release.purposeRef,
    date: release.releasedAt,
    party: l.marketplace,
    narration: `Marketplace deductions on ${release.purpose} ${release.purposeRef}`,
    entries: [...debits, { ledger: l.marketplace, amountPaise: -total }],
  };
}

/** A settled payout: money into the bank from the marketplace. */
export function payoutVoucher(
  payout: TallyStatement['payouts'][number],
  l: Ledgers,
): Voucher | null {
  if (payout.status !== 'settled' || !payout.settledAt || payout.amountPaise <= 0n) return null;
  return {
    type: 'Receipt',
    remoteId: payout.id,
    number: payout.id,
    date: payout.settledAt,
    party: l.marketplace,
    narration: `Marketplace payout ${payout.id}`,
    entries: [
      { ledger: l.bank, amountPaise: payout.amountPaise },
      { ledger: l.marketplace, amountPaise: -payout.amountPaise },
    ],
  };
}

export const EXPORT_PARTS = ['sales', 'counter', 'deductions', 'payouts'] as const;
export type ExportPart = (typeof EXPORT_PARTS)[number];

export interface ExportDocuments {
  invoices: readonly TallyOrder[];
  bills: readonly TallyBill[];
  creditNotes: readonly TallyCreditNote[];
  statement: TallyStatement | null;
  /** The period, for the statement's releases and payouts: [from, to). */
  from: Date;
  to: Date;
}

/** Every voucher of the period in date order, the counts, and what was left out and why. */
export function vouchersOf(docs: ExportDocuments, l: Ledgers) {
  const warnings: string[] = [];
  const within = (at: Date | null) => at !== null && at >= docs.from && at < docs.to;
  const sales = docs.invoices.map((o) => salesVoucher(o, l));
  const counter = docs.bills.flatMap((b) => {
    const v = counterBillVoucher(b, l);
    if (!v) warnings.push(`Counter bill ${b.number} was left out: its payments do not add up.`);
    return v ? [v] : [];
  });
  const creditNotes = docs.creditNotes.map((n) => creditNoteVoucher(n, l));
  const deductions = (docs.statement?.releases ?? [])
    .filter((r) => within(r.releasedAt))
    .flatMap((r) => {
      const v = deductionsVoucher(r, l);
      return v ? [v] : [];
    });
  const payouts = (docs.statement?.payouts ?? [])
    .filter((p) => within(p.settledAt))
    .flatMap((p) => {
      const v = payoutVoucher(p, l);
      return v ? [v] : [];
    });
  const all = [...sales, ...counter, ...creditNotes, ...deductions, ...payouts].sort(
    (a, b) => a.date.getTime() - b.date.getTime() || a.remoteId.localeCompare(b.remoteId),
  );
  const unbalanced = all.filter((v) => !balances(v));
  if (unbalanced.length > 0) {
    throw new Error(`vouchers do not balance: ${unbalanced.map((v) => v.remoteId).join(', ')}`);
  }
  return {
    vouchers: all,
    counts: {
      sales: sales.length,
      counter: counter.length,
      creditNotes: creditNotes.length,
      deductions: deductions.length,
      payouts: payouts.length,
    },
    warnings,
  };
}
