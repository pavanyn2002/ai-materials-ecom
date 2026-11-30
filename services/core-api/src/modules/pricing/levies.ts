// Levies besides GST (docs/design/adaptability.md §4.2, D-ADAPT-4; R3-15): a tax component on a
// supply beyond its price, such as a cess. Which levies exist, on what, under which label, ledger
// key and return column is data (`tax.levies.list`, levy-settings.ts); how one is computed is one of
// four kinds in code, here. GST itself is always in the list and is still computed by
// `priceGoodsLine` and `priceServiceQuote` from `tax_rates`; this file computes the others, each
// from its rate for the line's HSN or SAC (`tax_levy_rates`), half-up to the paisa per line (I1).
// Pure.
import { AppError } from '@platform/kernel';

/** GST: reserved, always in the list, computed by the GST engine and split CGST/SGST or IGST. */
export const GST_LEVY = 'GST';

/** The ways a levy is computed (§4.2). A new kind is a release, with its tests (§4.6). */
export const LEVY_COMPUTATIONS = [
  /** Basis points of the base. */
  'ad_valorem',
  /** Paise per unit of a UQC. */
  'specific',
  /** Both, added. */
  'ad_valorem_plus_specific',
  /** Whichever is higher. */
  'ad_valorem_or_specific_higher',
] as const;
export type LevyComputation = (typeof LEVY_COMPUTATIONS)[number];

/** Which supplies a levy falls on. */
export const LEVY_APPLIES_TO = ['goods', 'services', 'both'] as const;
export type LevyAppliesTo = (typeof LEVY_APPLIES_TO)[number];
export type Supply = 'goods' | 'services';

export const LEVY_PATTERNS = {
  code: '^[A-Z][A-Z0-9_]{1,39}$',
  /** The taxable value, or the taxable value plus another levy's amount (a levy on a levy). */
  base: '^taxable_value(_plus:[A-Z][A-Z0-9_]{1,39})?$',
  /**
   * The ledger key it is booked under. Payments posts a levy {Brand} owes to one account,
   * `levy_payable`, keyed by the levy's code (chart v6, R3-16); a supplier's levy is its own.
   */
  ledgerKey: '^[a-z][a-z0-9_]{1,59}$',
  /** Where GSTR-1, GSTR-8 inputs and the Tally export report it (R3-16). */
  returnColumn: '^[a-z][a-z0-9_]{1,39}$',
  /** A GST unit quantity code, e.g. KGS, NOS, BOX. */
  uqc: '^[A-Z]{3}$',
} as const;

/** Rates above 100% existed for cess (tobacco), so a levy's rate runs to 10,000%. */
export const MAX_LEVY_RATE_BPS = 1_000_000;
/** The most levies one list holds. */
export const MAX_LEVIES = 20;
/** A specific part's ceiling, paise per unit (₹1,000,000,000), as `tax_levy_rates`' CHECK. */
export const MAX_LEVY_SPECIFIC_PAISE = 100_000_000_000n;

/** One levy as `tax.levies.list` lists it. */
export type LevyDefinition = {
  code: string;
  name: string;
  /** How invoices and documents print it. */
  invoiceLabel: string;
  computation: LevyComputation;
  base: string;
  appliesTo: LevyAppliesTo;
  ledgerKey: string;
  returnColumn: string;
  /**
   * The highest rate, in basis points, a levy rate for an HSN or SAC may give it (LEVY-1): as GST's
   * rates are held to `tax.gst.allowed_rates_bps`, one person's rate is held to what two people
   * listed. Absent: no rate with a percentage is taken until the list sets it (fail closed).
   */
  maxRateBps?: number | undefined;
  /** The same for a specific part: the highest paise per unit; absent, none is taken. */
  maxSpecificPaise?: number | undefined;
};

/**
 * The shipped list: GST alone, so every price is what it was before levies were data (C10). A
 * cess or a state levy is added by Finance as a dated, cited, two-person row, or by a rule pack,
 * once the CA confirms it (R3-15's owner input; R3-19 carries compensation cess as history).
 */
export const SHIPPED_LEVIES: readonly LevyDefinition[] = [
  {
    code: GST_LEVY,
    name: 'Goods and Services Tax',
    invoiceLabel: 'GST',
    computation: 'ad_valorem',
    base: 'taxable_value',
    appliesTo: 'both',
    ledgerKey: 'gst_output',
    returnColumn: 'gst',
  },
];

/** The levy another levy is computed on, or null for the taxable value alone. */
export const baseLevy = (base: string): string | null =>
  base.startsWith('taxable_value_plus:') ? base.slice('taxable_value_plus:'.length) : null;

/** Whether the computation needs a specific amount (paise per unit of a UQC). */
export const needsSpecific = (computation: LevyComputation): boolean =>
  computation !== 'ad_valorem';

/** Whether a levy falls on a supply of this kind. */
export const appliesToSupply = (levy: Pick<LevyDefinition, 'appliesTo'>, supply: Supply) =>
  levy.appliesTo === 'both' || levy.appliesTo === supply;

/**
 * Levies in an order where each comes after the levy its base names (GST first); throws on a
 * cycle, which `levyListProblems` refuses before a list is ever in force.
 */
export function inBaseOrder<T extends { code: string; base: string }>(levies: readonly T[]): T[] {
  const byCode = new Map(levies.map((l) => [l.code, l]));
  const done = new Set<string>();
  const visiting = new Set<string>();
  const ordered: T[] = [];
  const visit = (levy: T) => {
    if (done.has(levy.code)) return;
    if (visiting.has(levy.code)) throw new Error(`levy ${levy.code} is computed on itself`);
    visiting.add(levy.code);
    const on = baseLevy(levy.base);
    const dependency = on ? byCode.get(on) : undefined;
    if (dependency) visit(dependency);
    visiting.delete(levy.code);
    done.add(levy.code);
    ordered.push(levy);
  };
  for (const levy of levies) visit(levy);
  return ordered;
}

/**
 * Why a `tax.levies.list` value does not fit together (its records' shapes are the setting type's):
 * GST present once and as the GST engine computes it, each base naming another levy of the list,
 * and no levy computed, through others, on itself.
 */
export function levyListProblems(value: unknown): string[] {
  if (!Array.isArray(value)) return ['must be a list'];
  const levies = value as LevyDefinition[];
  const problems: string[] = [];
  const gst = levies.filter((l) => l.code === GST_LEVY);
  if (gst.length !== 1) problems.push('must list GST once');
  const g = gst[0];
  if (
    g &&
    (g.computation !== 'ad_valorem' || g.base !== 'taxable_value' || g.appliesTo !== 'both')
  ) {
    problems.push('GST is ad valorem on the taxable value, on goods and services');
  }
  const codes = new Set(levies.map((l) => l.code));
  for (const levy of levies) {
    const on = baseLevy(levy.base);
    if (on === levy.code) problems.push(`${levy.code} cannot be computed on itself`);
    else if (on && !codes.has(on)) problems.push(`${levy.code}'s base names ${on}, not listed`);
  }
  if (problems.length === 0) {
    try {
      inBaseOrder(levies);
    } catch {
      problems.push('a levy is computed, through others, on itself');
    }
  }
  return problems;
}

/**
 * Why a `tax.levies.list` value cannot be put in force: its own checks. Since R3-16 a levy
 * besides GST can be: every money path either charges it (carts, checkouts, project orders, their
 * invoices, credit notes, refunds and releases; the display prices) or refuses a sale it falls on
 * (`assertNoLevies`: POS bills, AMC plans, freight, the vendor toolkit; `assertLevyInvoiceable`:
 * service bookings and quotes, whose milestones and jobs do not carry levies yet).
 */
export const levyListValueProblems = (value: unknown): string[] => levyListProblems(value);

/**
 * A levy a line bears, resolved for its HSN or SAC at the document's instant: the levy's
 * computation and base from `tax.levies.list`, its rate from `tax_levy_rates`, and both rows'
 * identities, which the document keeps (A3, C3).
 */
export interface LevyCharge {
  code: string;
  computation: LevyComputation;
  base: string;
  /** 0 to 1,000,000 basis points. */
  rateBps: bigint;
  /** Paise per unit of `uqc`; null when the rate has no specific part. */
  specificPaise: bigint | null;
  uqc: string | null;
  /** The `tax_levy_rates` row (`tlr_…`). */
  rateId: string;
  /** The `tax.levies.list` row in force (`cfv_…`); null for the shipped default. */
  settingRowId: string | null;
  /** How invoices print it and where returns report it, as listed then (R3-16). */
  label?: string | undefined;
  returnColumn?: string | undefined;
}

/** A levy priced on one line. */
export interface LevyLine extends LevyCharge {
  basePaise: bigint;
  amountPaise: bigint;
}

/** What a line offers the levies: its values and, for goods, its quantity in its UQC. */
export interface LevyBase {
  taxablePaise: bigint;
  gstPaise: bigint;
  /** The quantity in thousandths of `uqc`; null for a service, which has no UQC. */
  quantityThousandths: bigint | null;
  uqc: string | null;
}

const BPS = 10_000n;
const THOUSANDTHS = 1_000n;
/** basis points × thousandths: every exact amount is a whole number over this. */
const DENOMINATOR = BPS * THOUSANDTHS;

const invalid = (message: string) => new AppError('PRICING_INPUT_INVALID', 422, message);

/**
 * One levy's amount, exact and rounded once, half-up to the paisa (I1): ad valorem is
 * `base × bps / 10,000`, specific is `paise × quantity`, and the two kinds that combine them add
 * or compare the exact values before rounding. Ad valorem alone equals `pct(base, bps)`.
 */
export function levyAmount(input: {
  computation: LevyComputation;
  basePaise: bigint;
  rateBps: bigint;
  specificPaise: bigint | null;
  quantityThousandths: bigint;
}): bigint {
  const { computation, basePaise, rateBps, quantityThousandths } = input;
  if (basePaise < 0n) throw invalid('A levy’s base must not be negative.');
  if (rateBps < 0n || rateBps > BigInt(MAX_LEVY_RATE_BPS)) {
    throw invalid(`A levy’s rate must be 0 to ${MAX_LEVY_RATE_BPS} basis points.`);
  }
  if (quantityThousandths < 0n) throw invalid('A quantity must not be negative.');
  const specific = input.specificPaise ?? 0n;
  if (specific < 0n) throw invalid('A levy’s specific amount must not be negative.');
  const adValorem = basePaise * rateBps * THOUSANDTHS;
  const perUnit = specific * quantityThousandths * BPS;
  const exact =
    computation === 'ad_valorem'
      ? adValorem
      : computation === 'specific'
        ? perUnit
        : computation === 'ad_valorem_plus_specific'
          ? adValorem + perUnit
          : adValorem > perUnit
            ? adValorem
            : perUnit;
  return (exact + DENOMINATOR / 2n) / DENOMINATOR;
}

/**
 * A line's levies besides GST (§4.2): each in base order, on the taxable value or on it plus the
 * amount of the levy its base names (GST's from the line; a levy not charged on this line adds
 * nothing). A computation with a specific part needs the line's quantity in the rate's UQC.
 */
export function priceLevies(line: LevyBase, charges: readonly LevyCharge[]): LevyLine[] {
  const amounts = new Map<string, bigint>([[GST_LEVY, line.gstPaise]]);
  const priced: LevyLine[] = [];
  for (const charge of inBaseOrder(charges)) {
    if (charge.code === GST_LEVY) throw invalid('GST is priced by the GST engine, not as a levy.');
    if (amounts.has(charge.code)) throw invalid(`${charge.code} is charged twice on one line.`);
    let quantity = 0n;
    if (needsSpecific(charge.computation)) {
      if (
        line.quantityThousandths === null ||
        charge.specificPaise === null ||
        charge.uqc === null ||
        charge.uqc !== line.uqc
      ) {
        throw new AppError(
          'LEVY_UNIT_MISMATCH',
          422,
          `${charge.code} is charged per ${charge.uqc ?? 'unit'}; this line is not sold in it.`,
        );
      }
      quantity = line.quantityThousandths;
    }
    const on = baseLevy(charge.base);
    const basePaise = line.taxablePaise + (on ? (amounts.get(on) ?? 0n) : 0n);
    const amountPaise = levyAmount({
      computation: charge.computation,
      basePaise,
      rateBps: charge.rateBps,
      specificPaise: charge.specificPaise,
      quantityThousandths: quantity,
    });
    amounts.set(charge.code, amountPaise);
    priced.push({ ...charge, basePaise, amountPaise });
  }
  return priced;
}

/** The levies' sum on a line. */
export const levyTotal = (lines: readonly LevyLine[]): bigint =>
  lines.reduce((sum, l) => sum + l.amountPaise, 0n);

/** A levy line as documents keep it (JSON: paise as strings, the rate as a number). */
export interface LevyLineWire {
  code: string;
  computation: LevyComputation;
  rateBps: number;
  specificPaise: string | null;
  uqc: string | null;
  basePaise: string;
  amountPaise: string;
  rateId: string;
  settingRowId: string | null;
  /** Its invoice label and return column then (R3-16); absent on a charge built without them. */
  label?: string;
  returnColumn?: string;
}

export const levyLineWire = (l: LevyLine): LevyLineWire => ({
  code: l.code,
  computation: l.computation,
  rateBps: Number(l.rateBps),
  specificPaise: l.specificPaise === null ? null : String(l.specificPaise),
  uqc: l.uqc,
  basePaise: String(l.basePaise),
  amountPaise: String(l.amountPaise),
  rateId: l.rateId,
  settingRowId: l.settingRowId,
  ...(l.label ? { label: l.label } : {}),
  ...(l.returnColumn ? { returnColumn: l.returnColumn } : {}),
});

/** How a document's levy is labelled and reported when it kept neither: by its code. */
export const levyLabelOf = (l: Pick<LevyLineWire, 'code' | 'label'>): string => l.label ?? l.code;
export const levyColumnOf = (l: Pick<LevyLineWire, 'code' | 'returnColumn'>): string =>
  l.returnColumn ?? l.code.toLowerCase();

/**
 * A part's share of a line's levy (R3-16, C6): the line's amount in proportion to the quantity,
 * counted cumulatively and rounded half-up, so the parts refunded one after another add up to the
 * line's amount exactly and never pass it. `earlier` of `quantity` were refunded before this part.
 */
export function levyShare(
  amountPaise: bigint,
  quantity: number,
  earlier: number,
  part: number,
): bigint {
  if (quantity <= 0 || earlier < 0 || part < 0 || earlier + part > quantity) {
    throw invalid('A part of a line is within its quantity.');
  }
  const upTo = (q: number) =>
    (amountPaise * BigInt(q) * 2n + BigInt(quantity)) / (2n * BigInt(quantity));
  return upTo(earlier + part) - upTo(earlier);
}

/**
 * A sale that does not charge levies besides GST yet (POS bills, AMC plans, freight, the vendor
 * toolkit's own documents): refused when one falls on it, or cannot be priced for it, so nothing
 * is sold without a levy in force on it (fail closed, R3-16). None in force: never refuses.
 */
export function assertNoLevies(charges: readonly LevyCharge[] | undefined, what: string): void {
  if (charges !== undefined && charges.length === 0) return;
  const codes = charges?.map((c) => c.code).join(', ') ?? 'a levy';
  throw new AppError(
    'LEVY_NOT_SUPPORTED',
    422,
    `${what} does not charge levies besides GST yet, and ${codes} falls on it; sell it through the marketplace or ask Finance.`,
    { levies: charges?.map((c) => c.code) ?? [] },
  );
}

/**
 * Goods carry levies end to end since R3-16 (orders, invoices, credit notes, refunds, releases).
 * Services do not yet: a quick job's and a milestone's money and their release invoices take GST
 * alone, so a package booking or an installation whose price includes a levy is refused before
 * anything is written (the package and its price still show it; a quote with one is not sent).
 * With no levy on the service's SAC this never refuses.
 */
export function assertLevyInvoiceable(levyPaise: bigint, document: string): void {
  if (levyPaise > 0n) {
    throw new AppError(
      'LEVY_NOT_INVOICEABLE',
      409,
      `${document} with a levy besides GST cannot be invoiced yet: services do not carry levies; ask Finance.`,
      { levyPaise: String(levyPaise) },
    );
  }
}
