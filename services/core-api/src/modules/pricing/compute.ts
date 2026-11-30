// Pricing formulas (docs/design/pricing.md §4): pure functions over paise and basis points. Same
// inputs, same output (I5); rounding is per line, half-up, to the paisa (I1).
import { AppError, Money } from '@platform/kernel';
import type { SettingRef } from '../settings';
import {
  priceLabourLevies,
  vendorBorne,
  type LabourLevy,
  type LabourLevyScope,
  type PricedLabourLevy,
} from './labour-levy-rules';
import { levyTotal, priceLevies, type LevyCharge, type LevyLine } from './levies';
import {
  ECOM_TDS,
  GST_TCS,
  legacyHeads,
  priceWithholdings,
  releaseClassOf,
  type PricedWithholding,
  type WithholdingHead,
} from './withholding-rules';

/** The formula version stored in every snapshot; bump it when a formula changes. */
export const PRICING_VERSION = 1;
/**
 * The statutory rates a fee and a release are priced with: settings read at the document's own
 * instant (configuration.md §5, C3), and the rows they came from, which the breakdown keeps.
 */
export interface TaxParams {
  /** GST on the platform's own fees (commission, platform fee). */
  feeGstBps: bigint;
  /** 194-O TDS with PAN, and without it (s.206AA). */
  tdsBps: bigint;
  tdsNoPanBps: bigint;
  /** s.52 GST TCS on net taxable value (CGST + SGST halves, or IGST). */
  tcsBps: bigint;
  /** The 194-O exemption ceiling for individuals and HUFs with PAN, per financial year. */
  tdsExemptionCeilingPaise: bigint;
  /**
   * The withholding heads in force (adaptability.md §4.3), in the register's order. Absent: today's
   * two from the rates above, as before heads.
   */
  heads?: readonly WithholdingHead[] | undefined;
  /**
   * The labour levies that are on (TC-07), in the register's order; absent while every levy is
   * off, so nothing about a release changes.
   */
  labourLevies?: readonly LabourLevy[] | undefined;
  refs: readonly SettingRef[];
}

export type GstClassification = 'registered' | 'unregistered';

/** `paise × bps / 10000`, half-up to the paisa. */
export const pct = (paise: bigint, bps: bigint): bigint =>
  Money.percentage(Money.ofPaise(paise), bps).amountPaise;

export interface GstSplit {
  cgstPaise: bigint;
  sgstPaise: bigint;
  igstPaise: bigint;
}

/** Intra-state GST is half CGST, half SGST (an odd paisa goes to CGST); inter-state is IGST. */
export function splitGst(gstPaise: bigint, interstate: boolean): GstSplit {
  if (interstate) return { cgstPaise: 0n, sgstPaise: 0n, igstPaise: gstPaise };
  const [cgst, sgst] = Money.allocate(Money.ofPaise(gstPaise), [1n, 1n]);
  return { cgstPaise: cgst?.amountPaise ?? 0n, sgstPaise: sgst?.amountPaise ?? 0n, igstPaise: 0n };
}

const bps = (name: string, value: bigint, max = 10_000n) => {
  if (value < 0n || value > max) {
    throw new AppError('PRICING_INPUT_INVALID', 422, `${name} must be 0 to ${max} basis points.`);
  }
  return value;
};

const nonNegative = (name: string, value: bigint) => {
  if (value < 0n) throw new AppError('PRICING_INPUT_INVALID', 422, `${name} must not be negative.`);
  return value;
};

export interface GoodsLineInput {
  /** Offer price per unit, excluding GST. */
  unitPaise: bigint;
  quantity: number;
  gstRateBps: bigint;
  /** Trade-tier discount (seller-funded, design §9 Q1). */
  tierDiscountBps?: bigint;
  /**
   * A seller-funded promotion's share of the line (seller-promotions.md S1): paise off its value
   * after the tier discount, before GST, so its taxable value falls by exactly this (s.15(3)(a)).
   */
  sellerDiscountPaise?: bigint;
  interstate: boolean;
  /**
   * The levies besides GST the line bears at its instant (adaptability.md §4.2; R3-15), as
   * Pricing resolved them for its HSN; none while GST is the only levy in force.
   */
  levies?: readonly LevyCharge[] | undefined;
  /** The UQC the quantity is in, for a levy charged per unit. */
  uqc?: string | undefined;
}

export interface PricedLine extends GstSplit {
  grossPaise: bigint;
  discountPaise: bigint;
  taxablePaise: bigint;
  gstPaise: bigint;
  totalPaise: bigint;
  /** The line's levies besides GST and their sum, only when one applies; in `totalPaise`. */
  levies?: LevyLine[];
  levyPaise?: bigint;
}

/** The levies' part of a priced line or quote: present only when a levy applies (C10). */
const leviedPart = (levies: readonly LevyLine[]) =>
  levies.length > 0 ? { levies: [...levies], levyPaise: levyTotal(levies) } : {};

/**
 * One goods line: unit × qty, less the tier discount and any seller-funded discount, plus GST
 * split by place of supply. `discountPaise` is both discounts together.
 */
export function priceGoodsLine(input: GoodsLineInput): PricedLine {
  if (!Number.isSafeInteger(input.quantity) || input.quantity < 1) {
    throw new AppError('PRICING_INPUT_INVALID', 422, 'Quantity must be a whole number from 1.');
  }
  const gross = nonNegative('unitPaise', input.unitPaise) * BigInt(input.quantity);
  const tier = pct(gross, bps('tierDiscountBps', input.tierDiscountBps ?? 0n));
  const seller = nonNegative('sellerDiscountPaise', input.sellerDiscountPaise ?? 0n);
  if (seller > gross - tier) {
    throw new AppError('PRICING_INPUT_INVALID', 422, 'A discount cannot pass the line’s value.');
  }
  const discount = tier + seller;
  const taxable = gross - discount;
  const gst = pct(taxable, bps('gstRateBps', input.gstRateBps));
  // §4.2: each levy on this line, half-up per line, after GST (a levy may be on it).
  const levies = input.levies?.length
    ? priceLevies(
        {
          taxablePaise: taxable,
          gstPaise: gst,
          quantityThousandths: BigInt(input.quantity) * 1000n,
          uqc: input.uqc ?? null,
        },
        input.levies,
      )
    : [];
  return {
    grossPaise: gross,
    discountPaise: discount,
    taxablePaise: taxable,
    gstPaise: gst,
    ...splitGst(gst, input.interstate),
    totalPaise: taxable + gst + levyTotal(levies),
    ...leviedPart(levies),
  };
}

export type Totals = Omit<PricedLine, 'levies'>;

type MoneyField = Exclude<keyof Totals, 'levyPaise'>;

/** Totals are the sum of the lines, so lines always add up to totals (I2). */
export function sumLines(lines: readonly PricedLine[]): Totals {
  const sum = (field: MoneyField) => lines.reduce((acc, line) => acc + line[field], 0n);
  const levied = lines.some((line) => line.levyPaise !== undefined);
  return {
    grossPaise: sum('grossPaise'),
    discountPaise: sum('discountPaise'),
    taxablePaise: sum('taxablePaise'),
    gstPaise: sum('gstPaise'),
    cgstPaise: sum('cgstPaise'),
    sgstPaise: sum('sgstPaise'),
    igstPaise: sum('igstPaise'),
    totalPaise: sum('totalPaise'),
    ...(levied ? { levyPaise: lines.reduce((acc, line) => acc + (line.levyPaise ?? 0n), 0n) } : {}),
  };
}

export interface ServiceQuoteInput {
  /** Each line already priced by the vendor: quantity × rate, excluding GST. */
  lineAmountsPaise: readonly bigint[];
  gstClassification: GstClassification;
  /** GST rate for the service's SAC code; the 9(5) rate for unregistered vendors. */
  sacRateBps: bigint;
  interstate: boolean;
  /** The levies besides GST on the service's SAC at the quote's instant (R3-15); none as shipped. */
  levies?: readonly LevyCharge[] | undefined;
}

export interface PricedServiceQuote extends GstSplit {
  /** Taxable value (registered) or service value (unregistered). */
  taxablePaise: bigint;
  /** The vendor's GST (registered) or {Brand}'s deemed-supplier GST under s.9(5) (unregistered). */
  gstPaise: bigint;
  /** Who owes the GST on the service: the vendor, or {Brand} under s.9(5). */
  gstPayer: 'vendor' | 'platform_9_5';
  totalPaise: bigint;
  /** Its levies besides GST and their sum, only when one applies; in `totalPaise`. */
  levies?: LevyLine[];
  levyPaise?: bigint;
}

/** A service quote's customer total (D13): the GST is the vendor's, or {Brand}'s under 9(5). */
export function priceServiceQuote(input: ServiceQuoteInput): PricedServiceQuote {
  const taxable = input.lineAmountsPaise.reduce(
    (acc, amount) => acc + nonNegative('line amount', amount),
    0n,
  );
  const gst = pct(taxable, bps('sacRateBps', input.sacRateBps));
  // §4.2: a service is one supply under its SAC, with no UQC: its levies are on its value.
  const levies = input.levies?.length
    ? priceLevies(
        { taxablePaise: taxable, gstPaise: gst, quantityThousandths: null, uqc: null },
        input.levies,
      )
    : [];
  return {
    taxablePaise: taxable,
    gstPaise: gst,
    ...splitGst(gst, input.interstate),
    gstPayer: input.gstClassification === 'registered' ? 'vendor' : 'platform_9_5',
    totalPaise: taxable + gst + levyTotal(levies),
    ...leviedPart(levies),
  };
}

export type FeeRule = { rateBps: bigint } | { amountPaise: bigint };

export interface Fee {
  feePaise: bigint;
  feeGstPaise: bigint;
}

/** A customer-facing platform fee (fixed, or a share of the taxable value) plus GST on fees. */
export function platformFee(
  rule: FeeRule | undefined,
  taxablePaise: bigint,
  feeGstBps: bigint,
): Fee {
  if (!rule) return { feePaise: 0n, feeGstPaise: 0n };
  const fee =
    'rateBps' in rule
      ? pct(taxablePaise, bps('fee rateBps', rule.rateBps))
      : nonNegative('fee amountPaise', rule.amountPaise);
  return { feePaise: fee, feeGstPaise: pct(fee, bps('feeGstBps', feeGstBps)) };
}

/**
 * A supply's levy besides GST on a release (adaptability.md §4.2, R3-16), by code, with how its
 * invoice prints it and where returns report it.
 */
export interface ReleaseLevy {
  code: string;
  label: string;
  returnColumn: string;
  amountPaise: bigint;
}

export interface ReleaseInput {
  payeeRef: string;
  payeeKind: 'vendor' | 'seller';
  gstClassification: GstClassification;
  /** The released supply's taxable value (registered) or service value (unregistered). */
  taxablePaise: bigint;
  /** The vendor's GST on it (registered) or the s.9(5) GST (unregistered). */
  supplyGstPaise: bigint;
  /**
   * The supply's levies besides GST (R3-16): a registered supplier's own, in its supply; a s.9(5)
   * supply's {Brand}'s, released beside its GST. Absent: none, as before.
   */
  supplyLevies?: readonly ReleaseLevy[] | undefined;
  commissionBps: bigint;
  /**
   * Instead of one rate: the commission already summed per line at each line's rate (a materials
   * order spans categories, materials-orders.md Q9). Never more than the taxable value.
   */
  commissionPaise?: bigint;
  fee?: Fee;
  interstate: boolean;
  /** The statutory rates at the release's instant. */
  tax: TaxParams;
  /**
   * What the release is, for the labour levies (TC-07): the payout's kind, its service, its place
   * of supply and whether the payee is an individual. Read only while a levy is on; a release
   * priced without it carries none (Payments then refuses it while a levy could fall on it).
   */
  levyScope?: Omit<LabourLevyScope, 'payeeIndividual'> | undefined;
  payee: {
    hasPan: boolean;
    /** Individuals and HUFs with PAN are exempt from 194-O up to the ceiling in a year. */
    individualOrHuf: boolean;
    /** The payee's gross through {Brand} this financial year, as Payments counts it. */
    grossThisYearPaise: bigint;
  };
}

/** Exactly the fields Payments' release endpoint takes (payments-ledger.md §5). */
export interface ReleaseBreakdown {
  payeeRef: string;
  payeeKind: 'vendor' | 'seller';
  gstClassification: GstClassification;
  supplyPaise: bigint;
  /** The supply excluding GST: the GSTR-8 base Payments reports on. */
  supplyTaxablePaise: bigint;
  gst95Paise: bigint;
  platformFeePaise: bigint;
  platformFeeGstPaise: bigint;
  commissionPaise: bigint;
  commissionGstPaise: bigint;
  tdsPaise: bigint;
  tdsExemptReason?: 'below_5_lakh_individual';
  tcsCgstPaise: bigint;
  tcsSgstPaise: bigint;
  tcsIgstPaise: bigint;
  /** The settings rows the rates came from (configuration.md C3). */
  settingRefs?: readonly SettingRef[];
  /**
   * Each withholding head's amount (adaptability.md §4.3), beside the old fields, which are its
   * ECOM_TDS and GST_TCS for one release.
   */
  withholdings?: readonly PricedWithholding[];
  /** The supply's levies besides GST (R3-16); only when it bears one. */
  levies?: readonly ReleaseLevy[];
  /**
   * TC-07: the labour levies on the release, each with who bears it; only when one falls on it.
   * A vendor-borne one comes off the payee's net; a platform-borne one is the platform's expense.
   */
  labourLevies?: readonly PricedLabourLevy[];
  /**
   * TC-07: what Payments checks the labour levies against (the hold gives the payout's kind, the
   * place of supply is `customerStateCode`); only while a levy is on and the release has a scope.
   */
  labourLevyScope?: { serviceCode: string; payeeIndividual: boolean };
}

export interface PricedRelease {
  breakdown: ReleaseBreakdown;
  /** What the hold must release: supply + 9(5) GST and levies + platform fee and its GST. */
  releasablePaise: bigint;
  /** What the payee receives after TDS, TCS, a vendor-borne labour levy and the commission invoice. */
  payeeNetPaise: bigint;
}

/**
 * A release breakdown for Payments (design §4). The exemption test uses `supplyPaise`, as
 * Payments' `checkTds` does: stricter than the legal base, never under-deducting (design §9 Q2).
 */
export function releaseBreakdown(input: ReleaseInput): PricedRelease {
  const taxable = nonNegative('taxablePaise', input.taxablePaise);
  const supplyGst = nonNegative('supplyGstPaise', input.supplyGstPaise);
  if (taxable === 0n) {
    throw new AppError('PRICING_INPUT_INVALID', 422, 'A release pays the payee something.');
  }
  const registered = input.gstClassification === 'registered';
  if (!registered && supplyGst === 0n) {
    throw new AppError('PRICING_INPUT_INVALID', 422, 'Unregistered supplies carry s.9(5) GST.');
  }
  const levies = (input.supplyLevies ?? []).filter((l) => l.amountPaise !== 0n);
  const levied = levies.reduce((sum, l) => sum + nonNegative('levy', l.amountPaise), 0n);
  // §4.2 (R3-16): a registered supplier's levies are in its supply, as its GST is; a s.9(5)
  // supply's are {Brand}'s, released beside its GST. Withholdings stay on the taxable value.
  const supply = registered ? taxable + supplyGst + levied : taxable;
  const gst95 = registered ? 0n : supplyGst;
  const levy95 = registered ? 0n : levied;

  const { tax } = input;
  // Each head in force by its computation kind (adaptability.md §4.3); without heads, today's
  // two from the rates, as before. The old fields are ECOM_TDS and GST_TCS.
  const withholdings = priceWithholdings(tax.heads ?? legacyHeads(tax), {
    taxablePaise: taxable,
    supplyPaise: supply,
    interstate: input.interstate,
    releaseClass: releaseClassOf(input.gstClassification, input.payeeKind),
    payee: input.payee,
  });
  const tdsHead = withholdings.find((w) => w.head === ECOM_TDS);
  const tcsHead = withholdings.find((w) => w.head === GST_TCS);
  const exempt = tdsHead?.exemptReason !== undefined;
  const tds = tdsHead?.amountPaise ?? 0n;
  const tcs: GstSplit = {
    cgstPaise: tcsHead?.cgstPaise ?? 0n,
    sgstPaise: tcsHead?.sgstPaise ?? 0n,
    igstPaise: tcsHead?.igstPaise ?? 0n,
  };
  const withheld = withholdings.reduce((sum, w) => sum + w.amountPaise, 0n);
  // TC-07: each labour levy that is on and falls on this release; none on, none priced.
  const levyScope =
    tax.labourLevies?.length && input.levyScope
      ? { ...input.levyScope, payeeIndividual: input.payee.individualOrHuf }
      : undefined;
  const labourLevies = levyScope
    ? priceLabourLevies(tax.labourLevies ?? [], levyScope, {
        taxablePaise: taxable,
        supplyPaise: supply,
      })
    : [];
  const commission =
    input.commissionPaise === undefined
      ? pct(taxable, bps('commissionBps', input.commissionBps))
      : nonNegative('commissionPaise', input.commissionPaise);
  if (commission > taxable) {
    throw new AppError('PRICING_INPUT_INVALID', 422, 'Commission cannot exceed the supply.');
  }
  const commissionGst = pct(commission, bps('feeGstBps', tax.feeGstBps));
  const fee = input.fee ?? { feePaise: 0n, feeGstPaise: 0n };

  const payeeNet = supply - withheld - vendorBorne(labourLevies) - commission - commissionGst;
  if (payeeNet < 0n) {
    throw new AppError(
      'PRICING_DEDUCTIONS_EXCEED',
      422,
      'Deductions exceed what the payee is owed.',
    );
  }
  return {
    breakdown: {
      payeeRef: input.payeeRef,
      payeeKind: input.payeeKind,
      gstClassification: input.gstClassification,
      supplyPaise: supply,
      supplyTaxablePaise: taxable,
      gst95Paise: gst95,
      platformFeePaise: fee.feePaise,
      platformFeeGstPaise: fee.feeGstPaise,
      commissionPaise: commission,
      commissionGstPaise: commissionGst,
      tdsPaise: tds,
      ...(exempt ? { tdsExemptReason: 'below_5_lakh_individual' as const } : {}),
      tcsCgstPaise: tcs.cgstPaise,
      tcsSgstPaise: tcs.sgstPaise,
      tcsIgstPaise: tcs.igstPaise,
      settingRefs: tax.refs,
      withholdings,
      ...(levies.length ? { levies } : {}),
      ...(labourLevies.length ? { labourLevies } : {}),
      ...(levyScope
        ? {
            labourLevyScope: {
              serviceCode: levyScope.serviceCode,
              payeeIndividual: levyScope.payeeIndividual,
            },
          }
        : {}),
    },
    releasablePaise: supply + gst95 + levy95 + fee.feePaise + fee.feeGstPaise,
    payeeNetPaise: payeeNet,
  };
}

/** Bigints become paise strings, so snapshots and breakdowns are JSON (wire format). */
export function toWire<T>(value: T): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return value.map(toWire);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toWire(v)]));
  }
  return value;
}

/** A measured quantity: whole units and up to three decimals, as a string, never a float. */
export const QUANTITY = /^\d{1,7}(\.\d{1,3})?$/;

/**
 * `rate × quantity`, half-up to the paisa, in integers (the quantity in thousandths). Quote
 * templates and service packages price their lines with it.
 */
export function lineAmount(ratePaise: bigint, quantity: string): bigint {
  if (!QUANTITY.test(quantity)) throw new Error(`quantity ${quantity} is not a decimal`);
  const [whole = '0', fraction = ''] = quantity.split('.');
  const thousandths = BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'));
  return (nonNegative('rate', ratePaise) * thousandths + 500n) / 1000n;
}
