// The POS's reports as pure functions (docs/design/seller-pos.md §4.2, §4.3): the day-end
// summary of a shop's bills, returns and credit, and the month's GSTR-1 rows of counter sales
// (B2B, B2CS, credit notes, the HSN summary and the documents issued, with voided numbers).
import { billNumber, creditNoteNumber, istDay, type TenderMethod } from './rules';
import type { PosBill, PosBlock, PosReturn } from './schema';

const TENDERS: readonly TenderMethod[] = ['cash', 'upi', 'card', 'credit'];
type ByMethod = Record<TenderMethod, bigint>;
const zeroes = (): ByMethod => ({ cash: 0n, upi: 0n, card: 0n, credit: 0n });

/** The numbers below a block's highest synced one that have not come in (§4.2, `missing`). */
export function missingNumbers(
  block: Pick<PosBlock, 'firstNumber' | 'lastNumber' | 'voidedFrom'>,
  seqs: readonly number[],
  upTo: number = seqs.length ? Math.max(...seqs) : block.firstNumber - 1,
): number[] {
  const have = new Set(seqs);
  const missing: number[] = [];
  for (let n = block.firstNumber; n <= Math.min(upTo, block.lastNumber); n += 1) {
    if (!have.has(n)) missing.push(n);
  }
  return missing;
}

export interface DayEndInput {
  date: string;
  bills: readonly PosBill[];
  returns: readonly { ret: PosReturn; bill: PosBill }[];
  /** Bills whose credit was settled that day. */
  settled: readonly PosBill[];
  blocks: readonly { block: PosBlock; seqs: readonly number[] }[];
}

/** §4.2: a day at the counter. */
export function dayEnd(input: DayEndInput) {
  const sum = (key: 'taxablePaise' | 'cgstPaise' | 'sgstPaise' | 'totalPaise') =>
    input.bills.reduce((acc, b) => acc + b[key], 0n);
  const tenders = zeroes();
  for (const bill of input.bills) {
    for (const t of bill.tenders) tenders[t.method] += BigInt(t.amountPaise);
  }
  const refunds = zeroes();
  for (const { ret } of input.returns) refunds[ret.refundMethod] += ret.totalPaise;
  const settled = { cash: 0n, upi: 0n, card: 0n };
  for (const bill of input.settled) {
    if (bill.creditSettledMethod)
      settled[bill.creditSettledMethod] += bill.creditSettledPaise ?? 0n;
  }
  const items = new Map<
    string,
    { sku: string; description: string; unit: string; quantity: number; totalPaise: bigint }
  >();
  for (const bill of input.bills) {
    for (const l of bill.lines) {
      const key = `${l.sku}:${l.unit}`;
      const now = items.get(key) ?? {
        sku: l.sku,
        description: l.description,
        unit: l.unit,
        quantity: 0,
        totalPaise: 0n,
      };
      items.set(key, {
        ...now,
        quantity: now.quantity + l.quantity,
        totalPaise: now.totalPaise + BigInt(l.totalPaise),
      });
    }
  }
  const ordered = [...input.bills].sort((a, b) => a.number.localeCompare(b.number));
  return {
    date: input.date,
    bills: {
      count: input.bills.length,
      first: ordered[0]?.number ?? null,
      last: ordered.at(-1)?.number ?? null,
    },
    taxablePaise: sum('taxablePaise'),
    cgstPaise: sum('cgstPaise'),
    sgstPaise: sum('sgstPaise'),
    totalPaise: sum('totalPaise'),
    tenders: TENDERS.map((method) => ({ method, amountPaise: tenders[method] })),
    returns: {
      count: input.returns.length,
      totalPaise: input.returns.reduce((acc, r) => acc + r.ret.totalPaise, 0n),
      refunds: TENDERS.map((method) => ({ method, amountPaise: refunds[method] })),
    },
    creditGivenPaise: tenders.credit,
    creditSettled: (['cash', 'upi', 'card'] as const).map((method) => ({
      method,
      amountPaise: settled[method],
    })),
    /** Cash tenders, less cash refunds, plus credit the customers settled in cash. */
    cashInDrawerPaise: tenders.cash - refunds.cash + settled.cash,
    items: [...items.values()].sort(
      (a, b) => b.quantity - a.quantity || a.sku.localeCompare(b.sku),
    ),
    flagged: input.bills
      .filter((b) => b.flags.length > 0)
      .map((b) => ({ billId: b.id, number: b.number, flags: b.flags })),
    unsynced: input.blocks.flatMap(({ block, seqs }) => {
      const missing = missingNumbers(block, seqs);
      return missing.length
        ? [
            {
              deviceId: block.deviceId,
              numbers: missing.map((n) => billNumber(block.prefix, block.financialYear, n)),
            },
          ]
        : [];
    }),
  };
}

export type DayEnd = ReturnType<typeof dayEnd>;

interface RateRow {
  rateBps: number;
  taxablePaise: bigint;
  cgstPaise: bigint;
  sgstPaise: bigint;
}

/** A document's taxable value and tax by rate. */
function byRate(
  lines: readonly { rateBps: number; taxable: bigint; cgst: bigint; sgst: bigint }[],
): RateRow[] {
  const rows = new Map<number, RateRow>();
  for (const l of lines) {
    const r = rows.get(l.rateBps) ?? {
      rateBps: l.rateBps,
      taxablePaise: 0n,
      cgstPaise: 0n,
      sgstPaise: 0n,
    };
    rows.set(l.rateBps, {
      rateBps: l.rateBps,
      taxablePaise: r.taxablePaise + l.taxable,
      cgstPaise: r.cgstPaise + l.cgst,
      sgstPaise: r.sgstPaise + l.sgst,
    });
  }
  return [...rows.values()].sort((a, b) => a.rateBps - b.rateBps);
}

const billLines = (bill: PosBill) =>
  bill.lines.map((l) => ({
    hsn: l.hsn,
    unit: l.unit,
    rateBps: l.gstRateBps,
    quantity: l.quantity,
    taxable: BigInt(l.taxablePaise),
    cgst: BigInt(l.cgstPaise),
    sgst: BigInt(l.sgstPaise),
  }));

/** A return's lines with the HSN, unit and rate of the bill lines they credit. */
const returnLines = (ret: PosReturn, bill: PosBill) =>
  ret.lines.map((l) => {
    const line = bill.lines.find((b) => b.lineNo === l.lineNo)!;
    return {
      hsn: line.hsn,
      unit: line.unit,
      rateBps: line.gstRateBps,
      quantity: l.quantity,
      taxable: BigInt(l.taxablePaise),
      cgst: BigInt(l.cgstPaise),
      sgst: BigInt(l.sgstPaise),
    };
  });

export interface GstInput {
  month: string;
  /** Bills billed in the month (IST). */
  bills: readonly PosBill[];
  /** Credit notes issued in the month, with their bills. */
  returns: readonly { ret: PosReturn; bill: PosBill }[];
  /** Blocks with a bill in the month or closed in it: the month's seqs, and all seqs in them. */
  blocks: readonly { block: PosBlock; monthSeqs: readonly number[]; allSeqs: readonly number[] }[];
}

/** §4.3: the month's GSTR-1 rows of counter sales; every counter sale is intra-state (P6). */
export function gstReport(input: GstInput) {
  const b2b = input.bills
    .filter((b) => b.customerGstin)
    .flatMap((b) =>
      byRate(billLines(b)).map((r) => ({
        gstin: b.customerGstin!,
        legalName: b.customerLegalName ?? '',
        number: b.number,
        date: istDay(b.billedAt),
        valuePaise: b.totalPaise,
        placeOfSupply: b.placeOfSupply,
        ...r,
      })),
    );
  const b2csLines = [
    ...input.bills
      .filter((b) => !b.customerGstin)
      .flatMap((b) => billLines(b).map((l) => ({ ...l, pos: b.placeOfSupply, sign: 1n }))),
    ...input.returns
      .filter(({ bill }) => !bill.customerGstin)
      .flatMap(({ ret, bill }) =>
        returnLines(ret, bill).map((l) => ({ ...l, pos: bill.placeOfSupply, sign: -1n })),
      ),
  ];
  const b2cs = new Map<string, RateRow & { placeOfSupply: string }>();
  for (const l of b2csLines) {
    const key = `${l.pos}:${l.rateBps}`;
    const r = b2cs.get(key) ?? {
      placeOfSupply: l.pos,
      rateBps: l.rateBps,
      taxablePaise: 0n,
      cgstPaise: 0n,
      sgstPaise: 0n,
    };
    b2cs.set(key, {
      ...r,
      taxablePaise: r.taxablePaise + l.sign * l.taxable,
      cgstPaise: r.cgstPaise + l.sign * l.cgst,
      sgstPaise: r.sgstPaise + l.sign * l.sgst,
    });
  }
  const creditNotes = input.returns
    .filter(({ bill }) => bill.customerGstin)
    .flatMap(({ ret, bill }) =>
      byRate(returnLines(ret, bill)).map((r) => ({
        gstin: bill.customerGstin!,
        legalName: bill.customerLegalName ?? '',
        number: ret.number,
        date: istDay(ret.createdAt),
        billNumber: bill.number,
        billDate: istDay(bill.billedAt),
        valuePaise: ret.totalPaise,
        placeOfSupply: bill.placeOfSupply,
        ...r,
      })),
    );
  const hsn = new Map<
    string,
    {
      hsn: string;
      unit: string;
      rateBps: number;
      quantity: number;
      taxablePaise: bigint;
      cgstPaise: bigint;
      sgstPaise: bigint;
    }
  >();
  const hsnLines = [
    ...input.bills.flatMap((b) => billLines(b).map((l) => ({ ...l, sign: 1 }))),
    ...input.returns.flatMap(({ ret, bill }) =>
      returnLines(ret, bill).map((l) => ({ ...l, sign: -1 })),
    ),
  ];
  for (const l of hsnLines) {
    const key = `${l.hsn}:${l.unit}:${l.rateBps}`;
    const r = hsn.get(key) ?? {
      hsn: l.hsn,
      unit: l.unit,
      rateBps: l.rateBps,
      quantity: 0,
      taxablePaise: 0n,
      cgstPaise: 0n,
      sgstPaise: 0n,
    };
    const s = BigInt(l.sign);
    hsn.set(key, {
      ...r,
      quantity: r.quantity + l.sign * l.quantity,
      taxablePaise: r.taxablePaise + s * l.taxable,
      cgstPaise: r.cgstPaise + s * l.cgst,
      sgstPaise: r.sgstPaise + s * l.sgst,
    });
  }
  const hsnRows = [...hsn.values()]
    .map((r) => ({ ...r, totalPaise: r.taxablePaise + r.cgstPaise + r.sgstPaise }))
    .sort((a, b) => a.hsn.localeCompare(b.hsn) || a.rateBps - b.rateBps);
  return {
    month: input.month,
    b2b,
    b2cs: [...b2cs.values()].sort(
      (a, b) => a.placeOfSupply.localeCompare(b.placeOfSupply) || a.rateBps - b.rateBps,
    ),
    creditNotes,
    hsn: hsnRows,
    documents: [...documentRows(input), ...creditNoteRows(input.returns.map((r) => r.ret))],
    taxablePaise: hsnRows.reduce((acc, r) => acc + r.taxablePaise, 0n),
    cgstPaise: hsnRows.reduce((acc, r) => acc + r.cgstPaise, 0n),
    sgstPaise: hsnRows.reduce((acc, r) => acc + r.sgstPaise, 0n),
  };
}

export type GstRows = ReturnType<typeof gstReport>;

export interface DocumentRow {
  kind: 'bill' | 'credit_note';
  from: string;
  to: string;
  total: number;
  /** Voided numbers: reported as cancelled (P2). */
  cancelled: number;
  /** Numbers in the range not synced yet: the accountant asks the shop about them. */
  missing: number;
}

/**
 * Table 13 for bills: per block, the span of numbers used in the month (with those inside it
 * not synced), and the voided tail of a block closed in the month.
 */
function documentRows(input: GstInput): DocumentRow[] {
  const rows: DocumentRow[] = [];
  const number = (block: PosBlock, n: number) => billNumber(block.prefix, block.financialYear, n);
  for (const { block, monthSeqs, allSeqs } of input.blocks) {
    if (monthSeqs.length > 0) {
      const from = Math.min(...monthSeqs);
      const to = Math.max(...monthSeqs);
      const inSpan = allSeqs.filter((s) => s >= from && s <= to).length;
      rows.push({
        kind: 'bill',
        from: number(block, from),
        to: number(block, to),
        total: to - from + 1,
        cancelled: 0,
        missing: to - from + 1 - inSpan,
      });
    }
    const closedThisMonth = block.closedAt && istDay(block.closedAt).startsWith(input.month);
    if (closedThisMonth && block.voidedFrom !== null) {
      const total = block.lastNumber - block.voidedFrom + 1;
      rows.push({
        kind: 'bill',
        from: number(block, block.voidedFrom),
        to: number(block, block.lastNumber),
        total,
        cancelled: total,
        missing: 0,
      });
    }
  }
  return rows.sort((a, b) => a.from.localeCompare(b.from));
}

/** Table 13 for credit notes: one span per series, numbered on the server with no gap. */
function creditNoteRows(returns: readonly PosReturn[]): DocumentRow[] {
  const series = new Map<string, PosReturn[]>();
  for (const r of returns) {
    const key = `${r.prefix}:${r.financialYear}`;
    series.set(key, [...(series.get(key) ?? []), r]);
  }
  return [...series.values()].map((list) => {
    const seqs = list.map((r) => r.seq);
    const from = Math.min(...seqs);
    const to = Math.max(...seqs);
    const { prefix, financialYear } = list[0]!;
    return {
      kind: 'credit_note' as const,
      from: creditNoteNumber(prefix, financialYear, from),
      to: creditNoteNumber(prefix, financialYear, to),
      total: to - from + 1,
      cancelled: 0,
      missing: to - from + 1 - new Set(seqs).size,
    };
  });
}
