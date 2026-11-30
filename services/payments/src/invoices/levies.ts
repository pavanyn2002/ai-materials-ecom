// Levies besides GST on invoices and releases (docs/design/adaptability.md §4.2; R3-16): a cess
// or another levy core-api's Pricing charged on a supply, carried on the document with the code,
// label and return column it had then. Pricing decides the rates; the ledger checks the
// arithmetic of each line's levy at its stated rate and base (as it does GST's), never the rate.
// A document without one carries none: its columns stay `[]` and 0, and nothing it hashes,
// prints or reports changes (C10).
import { AppError } from '@platform/kernel';

/** GST is not a levy line: it is CGST/SGST or IGST on the document itself. */
export const GST_LEVY = 'GST';
export const LEVY_CODE = /^[A-Z][A-Z0-9_]{1,39}$/;
export const RETURN_COLUMN = /^[a-z][a-z0-9_]{1,39}$/;
/** The ledger role a levy {Brand} owes posts under, on `levy_payable` (chart v6). */
export const levyRole = (code: string) => `levy:${code}`;

/** How core-api computed a levy (its `pricing/levies.ts`); a new kind is a release of both. */
export const LEVY_COMPUTATIONS = [
  'ad_valorem',
  'specific',
  'ad_valorem_plus_specific',
  'ad_valorem_or_specific_higher',
] as const;
export type LevyComputation = (typeof LEVY_COMPUTATIONS)[number];

/** Rates above 100% existed for cess, so a levy's rate runs to 10,000%, as core-api's. */
export const MAX_LEVY_RATE_BPS = 1_000_000;

/** A levy's amount on a document or a release: by code, with its label and return column. */
export interface LevyAmount {
  code: string;
  /** How the invoice prints it (`tax.levies.list`'s `invoiceLabel` then). */
  label: string;
  /** Where GSTR-1, GSTR-8 inputs and the Tally export report it. */
  returnColumn: string;
  amountPaise: bigint;
}

/** A levy on a goods line, with how it was computed, so its arithmetic is checked. */
export interface LineLevy extends LevyAmount {
  computation: LevyComputation;
  rateBps: number;
  /** Paise per unit of `uqc`; null when the rate has no specific part. */
  specificPaise: bigint | null;
  uqc: string | null;
  /** What it was computed on; null on a credit note's line (its share of the line's levy). */
  basePaise: bigint | null;
}

/** As the documents keep them (jsonb): paise as strings. */
export interface LevyAmountJson {
  code: string;
  label: string;
  returnColumn: string;
  amountPaise: string;
}
export interface LineLevyJson extends LevyAmountJson {
  computation: LevyComputation;
  rateBps: number;
  specificPaise: string | null;
  uqc: string | null;
  basePaise: string | null;
}

export const levyTotal = (levies: readonly { amountPaise: bigint }[] | undefined): bigint =>
  (levies ?? []).reduce((sum, l) => sum + l.amountPaise, 0n);

export const levyAmountJson = (l: LevyAmount): LevyAmountJson => ({
  code: l.code,
  label: l.label,
  returnColumn: l.returnColumn,
  amountPaise: l.amountPaise.toString(),
});

export const lineLevyJson = (l: LineLevy): LineLevyJson => ({
  ...levyAmountJson(l),
  computation: l.computation,
  rateBps: l.rateBps,
  specificPaise: l.specificPaise === null ? null : l.specificPaise.toString(),
  uqc: l.uqc,
  basePaise: l.basePaise === null ? null : l.basePaise.toString(),
});

/** A stored or sent levy, read back; unreadable data is not a levy (fail closed). */
export function levyAmountOf(json: Partial<LevyAmountJson>): LevyAmount {
  if (!json.code || json.amountPaise === undefined) {
    throw new AppError('LEVY_INVALID', 422, 'A levy has a code and an amount.');
  }
  return {
    code: json.code,
    label: json.label ?? json.code,
    returnColumn: json.returnColumn ?? json.code.toLowerCase(),
    amountPaise: BigInt(json.amountPaise),
  };
}

export function lineLevyOf(json: LineLevyJson): LineLevy {
  return {
    ...levyAmountOf(json),
    computation: json.computation,
    rateBps: json.rateBps,
    specificPaise: json.specificPaise === null ? null : BigInt(json.specificPaise),
    uqc: json.uqc,
    basePaise: json.basePaise === null ? null : BigInt(json.basePaise),
  };
}

/**
 * The levies by code, in the order each code first appears: an invoice's own `levies` are its
 * lines' summed, a statement's its releases'. Label and column are the first seen for the code.
 */
export function byCode(levies: readonly LevyAmount[]): LevyAmount[] {
  const out = new Map<string, LevyAmount>();
  for (const l of levies) {
    const seen = out.get(l.code);
    out.set(l.code, seen ? { ...seen, amountPaise: seen.amountPaise + l.amountPaise } : { ...l });
  }
  return [...out.values()];
}

/** The levies by return column (GSTR-1, GSTR-8 inputs, Tally): column → amount. */
export function byColumn(levies: readonly LevyAmount[]): Map<string, bigint> {
  const out = new Map<string, bigint>();
  for (const l of levies) out.set(l.returnColumn, (out.get(l.returnColumn) ?? 0n) + l.amountPaise);
  return out;
}

/** Amounts by return column as a list, in column order, leaving out the zero ones. */
export const columnList = (
  byCol: ReadonlyMap<string, bigint>,
): { returnColumn: string; amountPaise: bigint }[] =>
  [...byCol]
    .filter(([, amountPaise]) => amountPaise !== 0n)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([returnColumn, amountPaise]) => ({ returnColumn, amountPaise }));

const BPS = 10_000n;
const THOUSANDTHS = 1_000n;
const DENOMINATOR = BPS * THOUSANDTHS;

const needsSpecific = (computation: LevyComputation) => computation !== 'ad_valorem';

/**
 * A levy's amount as core-api's `levyAmount` computes it: the exact value over 10⁷ (bps ×
 * thousandths of a unit), rounded half-up once to the paisa. Ad valorem alone is
 * `base × bps / 10,000`, half-up, as GST is.
 */
export function levyAmountAt(input: {
  computation: LevyComputation;
  basePaise: bigint;
  rateBps: bigint;
  specificPaise: bigint | null;
  quantityThousandths: bigint;
}): bigint {
  const adValorem = input.basePaise * input.rateBps * THOUSANDTHS;
  const perUnit = (input.specificPaise ?? 0n) * input.quantityThousandths * BPS;
  const exact =
    input.computation === 'ad_valorem'
      ? adValorem
      : input.computation === 'specific'
        ? perUnit
        : input.computation === 'ad_valorem_plus_specific'
          ? adValorem + perUnit
          : adValorem > perUnit
            ? adValorem
            : perUnit;
  return (exact + DENOMINATOR / 2n) / DENOMINATOR;
}

const invalid = (field: string, message: string) =>
  new AppError('INVOICE_INVALID', 422, message, { field });

/** A levy's own shape: its code (never GST), label, column and amount. */
export function checkLevyAmount(l: LevyAmount, at: string): void {
  if (!LEVY_CODE.test(l.code) || l.code === GST_LEVY) {
    throw invalid(at, `${l.code} is not a levy code (GST is CGST/SGST or IGST).`);
  }
  if (!RETURN_COLUMN.test(l.returnColumn)) {
    throw invalid(at, `${l.returnColumn} is not a return column.`);
  }
  if (l.label.trim().length === 0 || l.label.length > 40) {
    throw invalid(at, 'A levy’s label is 1 to 40 characters.');
  }
  if (l.amountPaise < 0n) throw invalid(at, 'A levy’s amount is not negative.');
}

/** Each code once. */
export function checkCodesOnce(levies: readonly { code: string }[], at: string): void {
  const codes = levies.map((l) => l.code);
  if (new Set(codes).size !== codes.length) throw invalid(at, 'Each levy is charged once.');
}

/**
 * A goods line's levies (§4.2): each its own, once, on the taxable value or on it plus the GST
 * or another levy of the line, and its amount that computation of its base, at its rate and, per
 * unit, of the line's quantity in the line's unit. The rate itself is Pricing's.
 */
export function checkLineLevies(
  line: { taxablePaise: bigint; gstPaise: bigint; quantityThousandths: bigint; unit: string },
  levies: readonly LineLevy[],
  at: string,
): void {
  checkCodesOnce(levies, at);
  const others = new Map(levies.map((l) => [l.code, l.amountPaise]));
  const bases = new Set<bigint>([
    line.taxablePaise,
    line.taxablePaise + line.gstPaise,
    ...[...others.values()].map((amount) => line.taxablePaise + amount),
  ]);
  for (const [i, l] of levies.entries()) {
    const where = `${at}.levies.${i}`;
    checkLevyAmount(l, where);
    if (!LEVY_COMPUTATIONS.includes(l.computation)) {
      throw invalid(where, `${l.computation} is not a levy computation.`);
    }
    if (!Number.isInteger(l.rateBps) || l.rateBps < 0 || l.rateBps > MAX_LEVY_RATE_BPS) {
      throw invalid(where, `A levy’s rate is 0 to ${MAX_LEVY_RATE_BPS} basis points.`);
    }
    if (l.basePaise === null || !bases.has(l.basePaise)) {
      throw invalid(where, 'A levy is on the taxable value, or on it plus GST or another levy.');
    }
    const perUnit = needsSpecific(l.computation);
    if (perUnit && (l.specificPaise === null || l.specificPaise < 0n || l.uqc !== line.unit)) {
      throw invalid(
        where,
        `${l.code} is charged per ${l.uqc ?? 'unit'}; the line is in ${line.unit}.`,
      );
    }
    const expected = levyAmountAt({
      computation: l.computation,
      basePaise: l.basePaise,
      rateBps: BigInt(l.rateBps),
      specificPaise: perUnit ? l.specificPaise : null,
      quantityThousandths: perUnit ? line.quantityThousandths : 0n,
    });
    if (l.amountPaise !== expected) {
      throw invalid(where, `${l.code} is its base at its rate, rounded half-up to the paisa.`);
    }
  }
}
