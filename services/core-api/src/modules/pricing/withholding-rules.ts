// Withholding heads' computation (docs/design/adaptability.md §4.3, §4.6, D-ADAPT-4): a head's
// code, rates, citation and applicability are data on the register (`withholding.ts`); how it is
// computed is one of a fixed set of kinds here, proved by tests. A new kind is a release. Today's
// two heads, 194-O TDS and s.52 GST TCS, compute exactly as `releaseBreakdown` always did (C10).
// Pure.
import { AppError, Money } from '@platform/kernel';

export const ECOM_TDS = 'ECOM_TDS';
export const GST_TCS = 'GST_TCS';
/** Today's two heads: their rates and fields are the old keys and fields for one release. */
export const LEGACY_HEADS = [ECOM_TDS, GST_TCS] as const;
export const isLegacyHead = (code: string): boolean =>
  (LEGACY_HEADS as readonly string[]).includes(code);

export const COMPUTATIONS = ['rate_on_gross_with_pan', 'rate_on_net_taxable_gst_split'] as const;
export type Computation = (typeof COMPUTATIONS)[number];
export const EXEMPTIONS = ['none', 'fy_aggregate_individual_huf_with_pan'] as const;
export type Exemption = (typeof EXEMPTIONS)[number];
/** A registered seller's goods, a registered vendor's services, an unregistered payee's (s.9(5)). */
export const RELEASE_CLASSES = ['goods', 'services', 'nine_five'] as const;
export type ReleaseClass = (typeof RELEASE_CLASSES)[number];

/** A head as a release is priced with it, at the release's instant. */
export interface WithholdingHead {
  code: string;
  computation: Computation;
  exemption: Exemption;
  appliesTo: readonly ReleaseClass[];
  /** The rate: with PAN for `rate_on_gross_with_pan`. */
  rateBps: bigint;
  /** Without PAN (s.206AA); `rate_on_gross_with_pan` only. */
  noPanRateBps?: bigint | undefined;
  /** The exemption's financial-year ceiling; `fy_aggregate_individual_huf_with_pan` only. */
  exemptionCeilingPaise?: bigint | undefined;
}

/** One head's amount on a release, as Payments' breakdown carries it (`withholdings[]`). */
export interface PricedWithholding {
  head: string;
  basePaise: bigint;
  rateBps: bigint;
  amountPaise: bigint;
  cgstPaise?: bigint;
  sgstPaise?: bigint;
  igstPaise?: bigint;
  /** The head's exemption kind, when it withheld nothing for it. */
  exemptReason?: Exemption;
}

export interface WithholdingInput {
  /** The supply's taxable value: every head's base. */
  taxablePaise: bigint;
  /** What the payee supplied (incl. its GST when registered): the exemption's aggregate. */
  supplyPaise: bigint;
  interstate: boolean;
  releaseClass: ReleaseClass;
  payee: { hasPan: boolean; individualOrHuf: boolean; grossThisYearPaise: bigint };
}

export const releaseClassOf = (
  gstClassification: 'registered' | 'unregistered',
  payeeKind: 'vendor' | 'seller',
): ReleaseClass =>
  gstClassification === 'unregistered'
    ? 'nine_five'
    : payeeKind === 'seller'
      ? 'goods'
      : 'services';

const rate = (head: string, name: string, value: bigint | undefined): bigint => {
  if (value === undefined || value < 0n || value > 10_000n) {
    throw new AppError(
      'PRICING_INPUT_INVALID',
      422,
      `${head}'s ${name} must be 0 to 10000 basis points.`,
    );
  }
  return value;
};

const pct = (paise: bigint, bps: bigint): bigint =>
  Money.percentage(Money.ofPaise(paise), bps).amountPaise;

/** Intra-state halves (the odd paisa to CGST), or IGST across states: as `splitGst`. */
function split(paise: bigint, interstate: boolean) {
  if (interstate) return { cgstPaise: 0n, sgstPaise: 0n, igstPaise: paise };
  const [cgst, sgst] = Money.allocate(Money.ofPaise(paise), [1n, 1n]);
  return { cgstPaise: cgst?.amountPaise ?? 0n, sgstPaise: sgst?.amountPaise ?? 0n, igstPaise: 0n };
}

/** The exemption kind's test: an individual or HUF with PAN within the ceiling this year. */
function exempt(head: WithholdingHead, input: WithholdingInput): boolean {
  if (head.exemption === 'none') return false;
  const ceiling = head.exemptionCeilingPaise;
  if (ceiling === undefined) {
    throw new AppError('SETTING_MISSING', 422, `${head.code} has no exemption ceiling then.`, {
      key: 'tax.withholding.exemption_ceiling_paise',
    });
  }
  // As Payments checks it: the supply, stricter than the legal base, never under-deducting.
  return (
    input.payee.individualOrHuf &&
    input.payee.hasPan &&
    input.payee.grossThisYearPaise + input.supplyPaise <= ceiling
  );
}

/** One head on a release, by its computation kind; null where it does not apply. */
export function priceWithholding(
  head: WithholdingHead,
  input: WithholdingInput,
): PricedWithholding | null {
  if (!head.appliesTo.includes(input.releaseClass)) return null;
  const base = input.taxablePaise;
  const isExempt = exempt(head, input);
  if (head.computation === 'rate_on_gross_with_pan') {
    const applied = input.payee.hasPan
      ? rate(head.code, 'rate', head.rateBps)
      : rate(head.code, 'rate without PAN', head.noPanRateBps);
    // Never zero when due: a deduction rounded to nothing is rounded up to one paisa (194-O). A
    // head at a rate of 0 is not due and withholds nothing; 194-O keeps its one paisa (C10).
    const due = pct(base, applied);
    const owed = applied > 0n || head.code === ECOM_TDS;
    return {
      head: head.code,
      basePaise: base,
      rateBps: applied,
      amountPaise: isExempt || !owed ? 0n : due > 0n ? due : 1n,
      ...(isExempt ? { exemptReason: head.exemption } : {}),
    };
  }
  const applied = rate(head.code, 'rate', head.rateBps);
  const halves = split(isExempt ? 0n : pct(base, applied), input.interstate);
  return {
    head: head.code,
    basePaise: base,
    rateBps: applied,
    amountPaise: halves.cgstPaise + halves.sgstPaise + halves.igstPaise,
    ...halves,
    ...(isExempt ? { exemptReason: head.exemption } : {}),
  };
}

/** Every head in force on a release, in the register's order. */
export const priceWithholdings = (
  heads: readonly WithholdingHead[],
  input: WithholdingInput,
): PricedWithholding[] =>
  heads.flatMap((head) => {
    const priced = priceWithholding(head, input);
    return priced ? [priced] : [];
  });

/**
 * Today's two heads from the old rates (C10): ECOM_TDS (194-O, every release, the individual's
 * ceiling) and GST_TCS (s.52, registered payees, halves by place of supply).
 */
export function legacyHeads(rates: {
  tdsBps: bigint;
  tdsNoPanBps: bigint;
  tcsBps: bigint;
  tdsExemptionCeilingPaise: bigint;
}): WithholdingHead[] {
  return [
    {
      code: ECOM_TDS,
      computation: 'rate_on_gross_with_pan',
      exemption: 'fy_aggregate_individual_huf_with_pan',
      appliesTo: ['goods', 'services', 'nine_five'],
      rateBps: rates.tdsBps,
      noPanRateBps: rates.tdsNoPanBps,
      exemptionCeilingPaise: rates.tdsExemptionCeilingPaise,
    },
    {
      code: GST_TCS,
      computation: 'rate_on_net_taxable_gst_split',
      exemption: 'none',
      appliesTo: ['goods', 'services'],
      rateBps: rates.tcsBps,
    },
  ];
}

/** A head's amount as Payments takes it: paise as strings, in a fixed field order. */
export function withholdingWire(w: PricedWithholding) {
  return {
    head: w.head,
    basePaise: String(w.basePaise),
    rateBps: String(w.rateBps),
    amountPaise: String(w.amountPaise),
    ...(w.cgstPaise !== undefined ? { cgstPaise: String(w.cgstPaise) } : {}),
    ...(w.sgstPaise !== undefined ? { sgstPaise: String(w.sgstPaise) } : {}),
    ...(w.igstPaise !== undefined ? { igstPaise: String(w.igstPaise) } : {}),
    ...(w.exemptReason ? { exemptReason: w.exemptReason } : {}),
  };
}
