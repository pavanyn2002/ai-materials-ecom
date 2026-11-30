// Release breakdowns (payments-ledger.md §5 F2/F3). Pricing decides every rate; the ledger only
// checks the arithmetic and the rules that do not depend on rates, then builds the postings.
import { AppError, formatInr, Money } from '@platform/kernel';
import {
  checkCodesOnce,
  checkLevyAmount,
  levyAmountJson,
  levyAmountOf,
  levyRole,
  levyTotal,
  type LevyAmount,
  type LevyAmountJson,
} from '../invoices/levies';
import type { EntryLine } from '../ledger/journal';
import type { SettingValue } from '../settings';
import {
  checkLabourLevies,
  labourLevyFromWire,
  labourLevyLines,
  labourLevyToWire,
  vendorBorneOf,
  type LabourLevy,
  type LabourLevyDefinition,
  type LabourLevyScope,
} from './labour-levies';
import {
  checkWithholdings,
  ECOM_TDS,
  newHeadLines,
  withholdingFromWire,
  withholdingToWire,
  type HeadDefinition,
  type Withholding,
} from './withholding';

export type GstClassification = 'registered' | 'unregistered';
export type PayeeKind = 'vendor' | 'seller';
export type TdsExemptReason = 'below_5_lakh_individual';

export interface Breakdown {
  payeeRef: string;
  payeeKind: PayeeKind;
  gstClassification: GstClassification;
  /** Registered: the vendor's gross including their GST (G). Unregistered: the service value (Sv). */
  supplyPaise: bigint;
  /** The supply's taxable value, excluding GST: the GSTR-8 base (invoices-and-tax.md §2). */
  supplyTaxablePaise: bigint;
  /** GST {Brand} owes as deemed supplier under s.9(5); unregistered vendors only (G95). */
  gst95Paise: bigint;
  platformFeePaise: bigint;
  platformFeeGstPaise: bigint;
  commissionPaise: bigint;
  commissionGstPaise: bigint;
  tdsPaise: bigint;
  tdsExemptReason?: TdsExemptReason | undefined;
  tcsCgstPaise: bigint;
  tcsSgstPaise: bigint;
  tcsIgstPaise: bigint;
  /** Place of supply (two-digit GST state codes) and the service's SAC, for invoices. */
  customerStateCode?: string | undefined;
  payeeStateCode?: string | undefined;
  serviceSacCode?: string | undefined;
  /** A registered supplier's GSTIN and legal name: its own tax invoice is issued (Q3). */
  supplierGstin?: string | undefined;
  supplierName?: string | undefined;
  /** Its registered business address, printed on its invoice (Rule 46). */
  supplierAddress?: string | undefined;
  /**
   * An unregistered vendor's legal name: {Brand}'s s.9(5) invoice names who provided the service
   * (consumer-protection-2026.md CP4). Absent, the invoice names no provider, as before TC-01;
   * the wire and its hash are as before.
   */
  serviceProviderName?: string | undefined;
  /**
   * What the platform's fee is for when it is not the platform fee: a marketplace order's
   * freight (marketplace-orders.md Q6), invoiced under this SAC with this description.
   */
  platformFeeSacCode?: string | undefined;
  platformFeeDescription?: string | undefined;
  /**
   * The register rows core-api priced it with (configuration.md C3): kept with the release as its
   * record, never part of the arithmetic Payments checks.
   */
  settingRefs?: SettingValue[] | undefined;
  /**
   * Each withholding head's amount (adaptability.md §4.3), beside the old fields, which equal
   * today's two heads. Absent on a breakdown sent before heads: today's two are its old fields.
   */
  withholdings?: Withholding[] | undefined;
  /**
   * The supply's levies besides GST (adaptability.md §4.2, R3-16), by code. A registered
   * supplier's are in `supplyPaise` (its own, paid to it, printed on its invoice); an unregistered
   * supplier's are {Brand}'s under s.9(5), on top of the supply as `gst95Paise` is, and post to
   * `levy_payable`. Absent without one: the wire, its hash and every posting are as before.
   */
  levies?: LevyAmount[] | undefined;
  /**
   * TC-07: the labour levies on the release, each with who bears it (adaptability.md §4.3.1).
   * Absent while every levy is off: the wire, its hash and every posting are as before.
   */
  labourLevies?: LabourLevy[] | undefined;
  /** TC-07: the release's service and payee as core-api priced the levies; only while one is on. */
  labourLevyScope?: LabourLevyScope | undefined;
}

export interface BreakdownContext {
  customerRef: string;
  /** What the hold can still release: its amount less refunds. */
  releasablePaise: bigint;
  /** The payee's sub-merchant classification (copied from Vendor Network, D13). */
  payeeClassification: GstClassification;
  /** The payee's gross so far this financial year, for the 194-O exemption check. */
  payeeGrossThisYearPaise: bigint;
  /** The GSTIN on the payee's sub-merchant record, when it has one. */
  payeeGstin?: string | null | undefined;
  /**
   * The 194-O exemption ceiling in force at the release (`tax.tds.ecommerce.exemption_ceiling_paise`),
   * read only when the breakdown claims the exemption.
   */
  tdsExemptionCeilingPaise?: bigint | undefined;
  /**
   * The register's definitions of the heads the breakdown names besides ECOM_TDS and GST_TCS,
   * read at the release (`releases.ts`); a head without one is held for Finance.
   */
  heads?: ReadonlyMap<string, HeadDefinition> | undefined;
  /** The hold's purpose: the kind of payout a labour levy may fall on (TC-07). */
  purpose?: string | undefined;
  /** The labour levies on at the release (`releases.ts`); none while every levy is off. */
  labourLevies?: readonly LabourLevyDefinition[] | undefined;
}

export interface CheckedBreakdown {
  lines: EntryLine[];
  vendorPayablePaise: bigint;
  tcsPaise: bigint;
  /** Every head's amount: the ones sent, or today's two from the old fields. */
  withholdings: Withholding[];
  /** TC-07: the labour levies posted; [] while every levy is off. */
  labourLevies: LabourLevy[];
}

const invalid = (line: string, message: string) =>
  new AppError('BREAKDOWN_INVALID_LINE', 422, message, { line });

const AMOUNT_FIELDS = [
  'supplyPaise',
  'supplyTaxablePaise',
  'gst95Paise',
  'platformFeePaise',
  'platformFeeGstPaise',
  'commissionPaise',
  'commissionGstPaise',
  'tdsPaise',
  'tcsCgstPaise',
  'tcsSgstPaise',
  'tcsIgstPaise',
] as const;

const IST_OFFSET_MS = 330 * 60_000;

/** The Indian financial year (1 April to 31 March, IST) a moment falls in, as `2026-27`. */
export function financialYearOf(at: Date): string {
  const ist = new Date(at.getTime() + IST_OFFSET_MS);
  const start = ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** 1 April 00:00 IST of the financial year a moment falls in. */
export function financialYearStart(at: Date): Date {
  const start = Number(financialYearOf(at).slice(0, 4));
  return new Date(Date.UTC(start, 3, 1) - IST_OFFSET_MS);
}

/** A breakdown as it travels and is stored: amounts are paise strings. */
export type BreakdownWire = Record<string, string>;

export function breakdownFromWire(wire: BreakdownWire): Breakdown {
  const paise = (field: string) => BigInt(wire[field] ?? '0');
  const supply = paise('supplyPaise');
  // Unregistered payees' supply has no GST in it: its taxable value is the supply itself.
  const taxable =
    wire.supplyTaxablePaise !== undefined
      ? paise('supplyTaxablePaise')
      : wire.gstClassification === 'unregistered'
        ? supply
        : 0n;
  return {
    payeeRef: wire.payeeRef ?? '',
    payeeKind: wire.payeeKind as PayeeKind,
    gstClassification: wire.gstClassification as GstClassification,
    supplyPaise: supply,
    supplyTaxablePaise: taxable,
    gst95Paise: paise('gst95Paise'),
    platformFeePaise: paise('platformFeePaise'),
    platformFeeGstPaise: paise('platformFeeGstPaise'),
    commissionPaise: paise('commissionPaise'),
    commissionGstPaise: paise('commissionGstPaise'),
    tdsPaise: paise('tdsPaise'),
    tdsExemptReason: wire.tdsExemptReason as TdsExemptReason | undefined,
    tcsCgstPaise: paise('tcsCgstPaise'),
    tcsSgstPaise: paise('tcsSgstPaise'),
    tcsIgstPaise: paise('tcsIgstPaise'),
    customerStateCode: wire.customerStateCode,
    payeeStateCode: wire.payeeStateCode,
    serviceSacCode: wire.serviceSacCode,
    supplierGstin: wire.supplierGstin,
    supplierName: wire.supplierName,
    supplierAddress: wire.supplierAddress,
    serviceProviderName: wire.serviceProviderName,
    platformFeeSacCode: wire.platformFeeSacCode,
    platformFeeDescription: wire.platformFeeDescription,
    settingRefs: wire.settingRefs ? (JSON.parse(wire.settingRefs) as SettingValue[]) : undefined,
    withholdings: wire.withholdings
      ? (JSON.parse(wire.withholdings) as Record<string, unknown>[]).map(withholdingFromWire)
      : undefined,
    levies: wire.levies
      ? (JSON.parse(wire.levies) as Partial<LevyAmountJson>[]).map(levyAmountOf)
      : undefined,
    labourLevies: wire.labourLevies
      ? (JSON.parse(wire.labourLevies) as Record<string, unknown>[]).map(labourLevyFromWire)
      : undefined,
    labourLevyScope: wire.labourLevyScope
      ? (JSON.parse(wire.labourLevyScope) as LabourLevyScope)
      : undefined,
  };
}

export function breakdownToWire(b: Breakdown): BreakdownWire {
  const wire: BreakdownWire = {
    payeeRef: b.payeeRef,
    payeeKind: b.payeeKind,
    gstClassification: b.gstClassification,
  };
  for (const field of AMOUNT_FIELDS) wire[field] = b[field].toString();
  if (b.tdsExemptReason) wire.tdsExemptReason = b.tdsExemptReason;
  for (const field of [
    'customerStateCode',
    'payeeStateCode',
    'serviceSacCode',
    'supplierGstin',
    'supplierName',
    'supplierAddress',
    'serviceProviderName',
    'platformFeeSacCode',
    'platformFeeDescription',
  ] as const) {
    const value = b[field];
    if (value) wire[field] = value;
  }
  if (b.settingRefs?.length) wire.settingRefs = JSON.stringify(b.settingRefs);
  // Only when sent: a breakdown from before heads keeps its wire, and so its hash, as it was.
  if (b.withholdings) wire.withholdings = JSON.stringify(b.withholdings.map(withholdingToWire));
  // R3-16: only with a levy, so a breakdown without one keeps its wire and its hash.
  if (b.levies?.length) wire.levies = JSON.stringify(b.levies.map(levyAmountJson));
  // TC-07: only while a levy is on, so a breakdown without one keeps its wire and its hash.
  if (b.labourLevies?.length) {
    wire.labourLevies = JSON.stringify(b.labourLevies.map(labourLevyToWire));
  }
  if (b.labourLevyScope) {
    wire.labourLevyScope = JSON.stringify({
      serviceCode: b.labourLevyScope.serviceCode,
      payeeIndividual: b.labourLevyScope.payeeIndividual,
    });
  }
  return wire;
}

/** What identifies a breakdown for replay: its lines, without the rows it was priced with. */
export const linesWire = (b: Breakdown): BreakdownWire =>
  breakdownToWire({ ...b, settingRefs: undefined });

function checkShape(b: Breakdown, ctx: BreakdownContext, tcs: bigint): void {
  for (const field of AMOUNT_FIELDS) {
    if (b[field] < 0n) throw invalid(field, `${field} must not be negative.`);
  }
  if (b.supplyPaise === 0n) throw invalid('supplyPaise', 'A release pays the vendor something.');
  if (b.gstClassification !== ctx.payeeClassification) {
    throw invalid(
      'gstClassification',
      `The payee is ${ctx.payeeClassification} for GST, not ${b.gstClassification}.`,
    );
  }
  if (b.supplyTaxablePaise === 0n) {
    throw new AppError(
      'TAXABLE_VALUE_MISSING',
      422,
      'Registered supplies need their taxable value (supplyTaxablePaise).',
    );
  }
  if (b.supplyTaxablePaise > b.supplyPaise) {
    throw invalid('supplyTaxablePaise', 'The taxable value cannot exceed the supply.');
  }
  if (b.gstClassification === 'unregistered' && b.supplyTaxablePaise !== b.supplyPaise) {
    throw invalid(
      'supplyTaxablePaise',
      'An unregistered supply has no GST: taxable equals supply.',
    );
  }
  if (b.gstClassification === 'registered' && b.gst95Paise !== 0n) {
    throw invalid('gst95Paise', 'Section 9(5) GST applies only to unregistered vendors.');
  }
  if (b.gstClassification === 'unregistered') {
    if (b.gst95Paise === 0n) throw invalid('gst95Paise', 'Unregistered vendors need s.9(5) GST.');
    if (tcs !== 0n) throw invalid('tcs', 'No GST TCS is collected for unregistered vendors.');
  }
  if ((b.platformFeeSacCode || b.platformFeeDescription) && b.platformFeePaise === 0n) {
    throw invalid('platformFeeSacCode', 'A fee’s SAC and description need a fee.');
  }
  checkLevies(b);
  checkSupplier(b, ctx);
}

/**
 * §4.2 (R3-16): each levy its own code once, with its label, column and amount; a registered
 * supply's levies are within it, beside its GST, never more than the supply less its taxable
 * value.
 */
function checkLevies(b: Breakdown): void {
  const levies = b.levies ?? [];
  if (levies.length === 0) return;
  try {
    checkCodesOnce(levies, 'levies');
    for (const [i, l] of levies.entries()) checkLevyAmount(l, `levies.${i}`);
  } catch (error) {
    if (error instanceof AppError) throw invalid('levies', error.message);
    throw error;
  }
  if (
    b.gstClassification === 'registered' &&
    levyTotal(levies) > b.supplyPaise - b.supplyTaxablePaise
  ) {
    throw invalid('levies', 'A supply’s levies are within it, beside its GST.');
  }
}

/** The levies {Brand} owes on this release: a s.9(5) supply's (§4.2); none on a registered one. */
export const platformLevies = (b: Breakdown): LevyAmount[] =>
  b.gstClassification === 'unregistered' ? (b.levies ?? []) : [];

/** Q3: a supplier invoice is issued only for the registered payee being paid, under its GSTIN. */
function checkSupplier(b: Breakdown, ctx: BreakdownContext): void {
  // CP4: only {Brand}'s s.9(5) invoice names the service's provider; a registered one is its own.
  if (b.serviceProviderName && b.gstClassification !== 'unregistered') {
    const message = 'Only an unregistered vendor’s service names its provider.';
    throw invalid('serviceProviderName', message);
  }
  if (!b.supplierGstin && !b.supplierName) {
    if (b.supplierAddress) throw invalid('supplierAddress', 'An address needs the supplier.');
    return;
  }
  if (b.gstClassification !== 'registered') {
    throw invalid('supplierGstin', 'Only a registered supplier issues its own tax invoice.');
  }
  if (!b.supplierGstin || !b.supplierName) {
    throw invalid('supplierGstin', 'A supplier invoice needs the GSTIN and the legal name.');
  }
  // Only the GSTIN Network gave the payee's account: never one Payments has not seen.
  if (ctx.payeeGstin !== b.supplierGstin) {
    throw invalid('supplierGstin', 'The GSTIN is not the payee’s.');
  }
}

function checkTds(b: Breakdown, ctx: BreakdownContext): void {
  if (!b.tdsExemptReason) {
    if (b.tdsPaise === 0n) throw invalid('tdsPaise', 'The e-commerce TDS is missing.');
    return;
  }
  if (b.tdsPaise !== 0n) throw invalid('tdsPaise', 'An exempt release deducts no TDS.');
  // Fail closed: an exemption is never accepted without the ceiling it is checked against.
  const ceiling = ctx.tdsExemptionCeilingPaise;
  if (ceiling === undefined) {
    throw new AppError('SETTINGS_UNAVAILABLE', 503, 'The TDS exemption ceiling is not known.');
  }
  if (ctx.payeeGrossThisYearPaise + b.supplyPaise > ceiling) {
    throw new AppError(
      'TDS_EXEMPTION_NOT_APPLICABLE',
      422,
      `The payee passes ${formatInr(Money.ofPaise(ceiling))} this financial year with this release; deduct TDS.`,
    );
  }
}

const credit = (account: string, paise: bigint, role: string, partyRef?: string): EntryLine => ({
  account,
  amount: Money.ofPaise(-paise),
  role,
  ...(partyRef ? { partyRef } : {}),
});

/** Validates a breakdown against the hold and builds F2 (registered) or F3 (unregistered). */
export function checkBreakdown(b: Breakdown, ctx: BreakdownContext): CheckedBreakdown {
  const tcs = b.tcsCgstPaise + b.tcsSgstPaise + b.tcsIgstPaise;
  checkShape(b, ctx, tcs);
  const withholdings = checkWithholdings(b, ctx);
  // 194-O as before, while ECOM_TDS is a head (always, for a breakdown sent before heads).
  if (withholdings.some((w) => w.head === ECOM_TDS)) checkTds(b, ctx);
  // Heads besides today's two, which the old fields do not carry.
  const otherLines = newHeadLines(withholdings, ctx.heads, b.payeeRef);
  const others = otherLines.reduce((sum, line) => sum - line.amount.amountPaise, 0n);
  // TC-07: each labour levy on that falls on the release; none while every levy is off.
  const labourLevies = checkLabourLevies(b, { purpose: ctx.purpose, on: ctx.labourLevies });
  const levyLines = labourLevyLines(labourLevies, b.payeeRef);

  // A s.9(5) supply's levies are {Brand}'s, released beside its GST (R3-16).
  const owed = platformLevies(b);
  const total =
    b.supplyPaise + b.gst95Paise + levyTotal(owed) + b.platformFeePaise + b.platformFeeGstPaise;
  if (total !== ctx.releasablePaise) {
    throw new AppError(
      'BREAKDOWN_SUM_MISMATCH',
      422,
      `The breakdown totals ${total} paise; the hold can release ${ctx.releasablePaise}.`,
    );
  }
  const vendorPayablePaise =
    b.supplyPaise -
    b.tdsPaise -
    tcs -
    others -
    vendorBorneOf(labourLevies) -
    b.commissionPaise -
    b.commissionGstPaise;
  if (vendorPayablePaise < 0n) {
    throw invalid('vendorPayable', 'Deductions exceed what the vendor is owed.');
  }

  const payee = b.payeeRef;
  const candidates: EntryLine[] = [
    {
      account: 'customer_holds',
      partyRef: ctx.customerRef,
      amount: Money.ofPaise(total),
      role: 'release',
    },
    credit('vendor_payable', vendorPayablePaise, 'vendor_net', payee),
    credit('tds_194o_payable', b.tdsPaise, 'tds_194o', payee),
    credit('gst_tcs_cgst_payable', b.tcsCgstPaise, 'tcs_cgst', payee),
    credit('gst_tcs_sgst_payable', b.tcsSgstPaise, 'tcs_sgst', payee),
    credit('gst_tcs_igst_payable', b.tcsIgstPaise, 'tcs_igst', payee),
    ...otherLines,
    // TC-07: owed to a welfare board, by the vendor or by the platform (chart v7).
    ...levyLines,
    credit('gst_output_9_5_payable', b.gst95Paise, 'gst_9_5'),
    // Each by its code (chart v6): its balance and its return are read by role.
    ...owed.map((l) => credit('levy_payable', l.amountPaise, levyRole(l.code))),
    credit('commission_revenue', b.commissionPaise, 'commission', payee),
    credit('gst_output_fees_payable', b.commissionGstPaise, 'commission_gst'),
    credit('platform_fee_revenue', b.platformFeePaise, 'platform_fee'),
    credit('gst_output_fees_payable', b.platformFeeGstPaise, 'platform_fee_gst'),
  ];
  return {
    lines: candidates.filter((line) => line.amount.amountPaise !== 0n),
    vendorPayablePaise,
    tcsPaise: tcs,
    withholdings,
    labourLevies,
  };
}
