// Tax and money as settings (docs/design/configuration.md §5, §10 S2): the statutory rates and
// thresholds Pricing's engines run on, read at the document's own instant (C3). Each key's default
// is the constant it replaced (C10); statutory keys never fall back to it silently (C6): the
// migration seeds an active row, cited, and a date no row covers is SETTING_MISSING.
import { AppError } from '@platform/kernel';
import {
  boolean,
  bps,
  defineGroup,
  defineSetting,
  hourOfDay,
  int,
  listOf,
  paise,
  text,
  type SettingsReader,
} from '../settings';
import type { TaxParams } from './compute';
import { einvoiceSettingGroups, einvoiceSettings } from './einvoice-settings';
import { ewayBillRequired } from './eway';
import { GST_STATES, gstStates } from './gst-states';
import { levySettingGroups, TAX_LEVIES } from './levy-settings';
import {
  DEFAULT_MARKET_RATE_SETTINGS,
  marketRateSettingsProblems,
  type MarketRateSettings,
} from './market-rate-rules';
import { EMI_TENURES, MAX_BENEFIT_BPS, MAX_EMI_TENURES, MIN_PAY_PAISE } from './promotion-rules';
import { cashReceiptSettings } from './cash-receipts';
import { labourLeviesAt, labourLevySettingGroups, labourLevySettings } from './labour-levies';
import { headCitationAt, withholdingHeadsAt, withholdingSettings } from './withholding';
import { legacyHeads } from './withholding-rules';

const statutory = {
  kind: 'statutory',
  timing: 'dated',
  approval: 'two',
  edit: 'config:tax:manage',
  scopes: ['default'],
} as const;
/** A rate in basis points, 0 to 100%, or to a lower ceiling no lawful rate approaches. */
const rate = (max = 10_000) => bps({ min: 0, max });
/** Up to ₹1,000 crore: well past any threshold, within JSON's safe integers. */
const amount = () => paise({ min: 0, max: 1_000_000_000_000 });

export const GST_ALLOWED_RATES = defineSetting({
  ...statutory,
  key: 'tax.gst.allowed_rates_bps',
  type: listOf(rate(), 20),
  unit: 'bps',
  default: [0, 500, 1200, 1800, 2800],
  public: false,
  group: 'Tax and invoices › GST',
  label: 'GST rates in force',
  help: 'The rates an HSN or SAC may be given from this date (e.g. 0.25%, 3%, 5%, 18%, 40%). A rate not listed here is refused when staff enter it.',
});

export const GST_ON_FEES = defineSetting({
  ...statutory,
  key: 'tax.gst.fees_rate_bps',
  type: rate(4_000),
  unit: 'bps',
  default: 1800,
  public: true,
  group: 'Tax and invoices › GST',
  label: "GST on the platform's fees",
  help: 'GST on commission and platform fees, under the fee SAC (invoice.fees.sac).',
});

/**
 * FG-05 (gst-documents.md §5): an inter-state invoice to an unregistered recipient above this goes
 * in GSTR-1's Table 5 (B2CL), at or below it in Table 7 (B2CS). Read by Payments' GSTR-1 input.
 */
export const GSTR1_B2CL_THRESHOLD = defineSetting({
  ...statutory,
  key: 'tax.gstr1.b2cl_threshold_paise',
  type: amount(),
  unit: 'paise',
  default: 10_000_000,
  public: false,
  group: 'Tax and invoices › GST',
  label: 'GSTR-1 B2C large invoice threshold',
  help: 'An inter-state invoice to an unregistered person above this is reported invoice by invoice (B2CL): ₹1,00,000 from 1 August 2024 (Rule 59 format, Notification 12/2024; ₹2,50,000 before). CA to confirm.',
});

export const TDS_RATE = defineSetting({
  ...statutory,
  key: 'tax.tds.ecommerce.rate_bps',
  tags: ['yearly'],
  type: rate(2_000),
  unit: 'bps',
  default: 10,
  public: true,
  group: 'Tax and invoices › TDS and TCS',
  label: 'TDS on e-commerce payouts',
  help: 'TDS on a payee with PAN: Income-tax Act 2025 s.393(1), Table Sl. 8(v) (the 1961 Act’s s.194-O), 0.1%. CA to confirm.',
});

export const TDS_NO_PAN_RATE = defineSetting({
  ...statutory,
  key: 'tax.tds.ecommerce.no_pan_rate_bps',
  tags: ['yearly'],
  type: rate(2_000),
  unit: 'bps',
  default: 500,
  public: true,
  group: 'Tax and invoices › TDS and TCS',
  label: 'TDS without PAN',
  help: 'TDS on a payee without PAN: Income-tax Act 2025 s.397(2) (the 1961 Act’s s.206AA), 5%. CA to confirm.',
});

export const TDS_EXEMPTION_CEILING = defineSetting({
  ...statutory,
  key: 'tax.tds.ecommerce.exemption_ceiling_paise',
  tags: ['yearly'],
  type: amount(),
  unit: 'paise',
  default: 50_000_000,
  public: true,
  group: 'Tax and invoices › TDS and TCS',
  label: 'TDS exemption ceiling',
  help: "An individual or HUF with PAN has no TDS while its year's gross stays within this: ₹5 lakh (Income-tax Act 2025 s.393(1), Table Sl. 8(v); the 1961 Act's s.194-O(4)). CA to confirm.",
});

export const TDS_SECTION_LABEL = defineSetting({
  ...statutory,
  key: 'tax.tds.ecommerce.section_label',
  tags: ['yearly'],
  type: text(40),
  unit: 'text',
  default: 's.393(1) Table Sl. 8(v) (ex 194-O)',
  public: true,
  group: 'Tax and invoices › TDS and TCS',
  label: 'TDS section shown',
  help: 'How statements and reports name the e-commerce TDS section: s.393(1) Table Sl. 8(v) under the Income-tax Act 2025 (the 1961 Act’s 194-O, which a later dated row can name again); the code works on the key. CA to confirm.',
});

/**
 * TC-02: the forms the e-commerce TDS is filed and certified in, as statements, reports and pages
 * name them: the quarterly statement and the payee's certificate (Form 140 and Form 131 under the
 * Income-tax Act 2025; Form 26Q and Form 16A under the 1961 Act, which a dated row can name again).
 * Printed only; reports group the head under `tax.withholding.return_form`.
 */
export const TDS_RETURN_FORM_LABEL = defineSetting({
  ...statutory,
  key: 'tax.tds.ecommerce.return_form_label',
  type: text(40),
  unit: 'text',
  default: 'Form 140',
  public: true,
  group: 'Tax and invoices › TDS and TCS',
  label: 'TDS return shown',
  help: 'How reports and pages name the quarterly TDS statement the e-commerce TDS is filed in: Form 140 under the Income-tax Act 2025 (the 1961 Act’s Form 26Q). CA to confirm.',
});

export const TDS_CERTIFICATE_FORM_LABEL = defineSetting({
  ...statutory,
  key: 'tax.tds.ecommerce.certificate_form_label',
  type: text(40),
  unit: 'text',
  default: 'Form 131',
  public: true,
  group: 'Tax and invoices › TDS and TCS',
  label: 'TDS certificate shown',
  help: 'How statements and pages name the payee’s quarterly TDS certificate: Form 131 under the Income-tax Act 2025 (the 1961 Act’s Form 16A). CA to confirm.',
});

export const TCS_RATE = defineSetting({
  ...statutory,
  key: 'tax.gst_tcs.rate_bps',
  tags: ['yearly'],
  type: rate(500),
  unit: 'bps',
  default: 50,
  public: true,
  group: 'Tax and invoices › TDS and TCS',
  label: 'GST TCS',
  help: 'GST collected at source on registered suppliers’ net taxable value (CGST s.52), split CGST/SGST or IGST.',
});

export const EWAY_THRESHOLD = defineSetting({
  ...statutory,
  key: 'tax.eway.threshold_paise',
  type: amount(),
  unit: 'paise',
  default: 5_000_000,
  scopes: ['default', 'state'],
  public: true,
  group: 'Tax and invoices › E-way bills',
  label: 'E-way bill above',
  help: 'A consignment worth more than this (taxable value plus GST) travels with an e-way bill (CGST Rule 138). A state may set its own for goods moving within it (scope state:<two-digit GST state code>).',
});

export const FREIGHT_SAC = defineSetting({
  ...statutory,
  key: 'invoice.freight.sac',
  type: text(8, '^[0-9]{4,8}$'),
  unit: 'text',
  default: '996812',
  public: false,
  group: 'Tax and invoices › SAC codes',
  label: 'SAC on freight',
  help: "Freight is the platform's courier service to the customer, taxed at this SAC's GST rate and invoiced under it.",
});

export const FREIGHT_MARGIN = defineSetting({
  key: 'fees.freight.margin_bps',
  type: rate(),
  unit: 'bps',
  default: 0,
  kind: 'commercial',
  timing: 'dated',
  approval: 'two',
  edit: 'pricing:manage',
  scopes: ['default'],
  public: false,
  group: 'Fees › Freight',
  label: 'Margin on freight',
  help: "The platform's margin on the carrier's rate; 0 is freight at cost.",
});

// Market-rate guidance's privacy floor and refresh (market-rates.md K2–K4, §3), folded in from
// `pricing_market_rate_settings` (S3). The bounds keep the floor: never fewer than 3 vendors or 10
// contracts, never one vendor above half. One person, as the page always was; checked together.
const marketRate = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'pricing:manage',
  scopes: ['default'],
  public: false,
  group: 'Pricing › Market rates',
} as const;

export const MARKET_MIN_CONTRACTS = defineSetting({
  ...marketRate,
  key: 'pricing.market_rates.min_contracts',
  type: int({ min: 10, max: 1000 }),
  unit: 'count',
  default: DEFAULT_MARKET_RATE_SETTINGS.minContracts,
  label: 'Contracts a band needs',
  help: 'A band is shown only from this many signed contracts; at least 10.',
});

export const MARKET_MIN_VENDORS = defineSetting({
  ...marketRate,
  key: 'pricing.market_rates.min_vendors',
  type: int({ min: 3, max: 100 }),
  unit: 'count',
  default: DEFAULT_MARKET_RATE_SETTINGS.minVendors,
  label: 'Vendors a band needs',
  help: 'A band is shown only from this many vendors; at least 3, and no more than its contracts.',
});

export const MARKET_MAX_VENDOR_SHARE = defineSetting({
  ...marketRate,
  key: 'pricing.market_rates.max_vendor_share_bps',
  type: bps({ min: 1000, max: 5000 }),
  unit: 'bps',
  default: DEFAULT_MARKET_RATE_SETTINGS.maxVendorShareBps,
  label: 'One vendor’s share of a band, at most',
  help: 'The most of a band’s contracts one vendor may have signed; at most half.',
});

export const MARKET_LOOKBACK_DAYS = defineSetting({
  ...marketRate,
  key: 'pricing.market_rates.lookback_days',
  type: int({ min: 30, max: 1825 }),
  unit: 'days',
  default: DEFAULT_MARKET_RATE_SETTINGS.lookbackDays,
  label: 'Contracts counted from',
  help: 'Days back a signed contract still counts.',
});

export const MARKET_REFRESH_HOUR = defineSetting({
  ...marketRate,
  key: 'pricing.market_rates.refresh_hour_ist',
  type: hourOfDay(),
  unit: 'hourOfDay',
  default: 2,
  label: 'Nightly refresh from',
  help: 'The hour (IST) from which the nightly refresh runs, once a day.',
});

// The fair-price band in quotes (fair-price-band.md §7, TP-02): customers see the market band
// beside each quoted line. Deployment-wide (D7: a check a vendor could hide is no check); off by
// default in a company deployment (D6), where the company is the vendor.
export const FAIR_PRICE_BAND_ENABLED = defineSetting({
  ...marketRate,
  key: 'pricing.fair_price_band.enabled',
  type: boolean(),
  unit: 'flag',
  default: true,
  modeDefaults: { company: false },
  label: 'Market band shown to customers in quotes',
  help: 'On: a customer comparing quotes sees the typical range for each line beside its rate, with how it is worked out. Off: only vendors see it, in the quote builder.',
});

export const FAIR_PRICE_BAND_MIN_CONTRACTS = defineSetting({
  ...marketRate,
  key: 'pricing.fair_price_band.min_contracts',
  type: int({ min: 10, max: 1000 }),
  unit: 'count',
  default: 20,
  label: 'Contracts a band needs before customers see it',
  // Owner to confirm the default.
  help: 'A band reaches customers only from this many signed contracts; the market-rate floor still applies under it.',
});

/** The privacy floor in force on the register. */
export const marketRateSettingsIn = (settings: SettingsReader): MarketRateSettings => ({
  minContracts: settings.at(MARKET_MIN_CONTRACTS),
  minVendors: settings.at(MARKET_MIN_VENDORS),
  maxVendorShareBps: settings.at(MARKET_MAX_VENDOR_SHARE),
  lookbackDays: settings.at(MARKET_LOOKBACK_DAYS),
});

/** K2: a band never needs more vendors than contracts. */
export const pricingSettingGroups = [
  defineGroup({
    keys: [MARKET_MIN_CONTRACTS, MARKET_MIN_VENDORS],
    check: (values) =>
      marketRateSettingsProblems({
        ...DEFAULT_MARKET_RATE_SETTINGS,
        minContracts: values[MARKET_MIN_CONTRACTS.key] as number,
        minVendors: values[MARKET_MIN_VENDORS.key] as number,
      }),
  }),
  // adaptability.md §4.2 (R3-15): GST listed once, bases among the levies, no cycle.
  ...levySettingGroups,
  // §4.4 (R3-18): the platform's address has its PIN code while e-invoicing applies.
  ...einvoiceSettingGroups,
  // TC-07: a labour levy is on only with a rate, a payout kind, and a bearer that is built.
  ...labourLevySettingGroups,
];

/**
 * S3 (R2-74): promotions' limits (promotions.md P6). The least an order still pays is dated, read
 * at the cart's pricing time; the deepest percentage is checked when Ops save a promotion, under
 * the route's and the database's 90%, which stay the hard bound.
 */
export const PROMOTION_MIN_PAY = defineSetting({
  key: 'pricing.promotions.min_pay_paise',
  // Never below ₹1: what a payment of a seller order needs (P6).
  type: paise({ min: Number(MIN_PAY_PAISE), max: 1_000_000 }),
  unit: 'paise',
  default: Number(MIN_PAY_PAISE),
  kind: 'commercial',
  timing: 'dated',
  approval: 'two',
  edit: 'pricing:manage',
  scopes: ['default'],
  public: false,
  group: 'Pricing › Promotions',
  label: 'Each seller order still pays',
  help: 'The least a customer pays for each seller order however its promotions add up.',
});

export const PROMOTION_MAX_BENEFIT = defineSetting({
  key: 'pricing.promotions.max_benefit_bps',
  type: bps({ min: 1, max: MAX_BENEFIT_BPS }),
  unit: 'bps',
  default: MAX_BENEFIT_BPS,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'pricing:manage',
  scopes: ['default'],
  public: false,
  group: 'Pricing › Promotions',
  label: 'Deepest percentage off',
  help: 'The highest percentage a promotion may give, checked when it is saved; at most 90%.',
});

export const PROMOTION_MAX_EMI_TENURES = defineSetting({
  key: 'pricing.promotions.max_emi_tenures',
  // At most the plan lengths there are (a larger value would do nothing); the lengths themselves
  // stay code, and the database's bound (EMI_TENURES_CEILING) is headroom above them.
  type: int({ min: 1, max: EMI_TENURES.length }),
  unit: 'count',
  default: MAX_EMI_TENURES,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'pricing:manage',
  scopes: ['default'],
  public: false,
  group: 'Pricing › Promotions',
  label: 'Plan lengths per no-cost EMI',
  help: `The most EMI plan lengths one no-cost EMI promotion covers, checked when it is saved; at most ${EMI_TENURES.length}, the plan lengths there are.`,
});

export const pricingSettings = [
  GST_STATES,
  TAX_LEVIES,
  GST_ALLOWED_RATES,
  GST_ON_FEES,
  // FG-05: GSTR-1's B2CL threshold, read by Payments.
  GSTR1_B2CL_THRESHOLD,
  TDS_RATE,
  TDS_NO_PAN_RATE,
  TDS_EXEMPTION_CEILING,
  TDS_SECTION_LABEL,
  // TC-02: the TDS return and certificate as printed.
  TDS_RETURN_FORM_LABEL,
  TDS_CERTIFICATE_FORM_LABEL,
  TCS_RATE,
  EWAY_THRESHOLD,
  FREIGHT_SAC,
  FREIGHT_MARGIN,
  MARKET_MIN_CONTRACTS,
  MARKET_MIN_VENDORS,
  MARKET_MAX_VENDOR_SHARE,
  MARKET_LOOKBACK_DAYS,
  MARKET_REFRESH_HOUR,
  // TP-02 (fair-price-band.md §7): the band shown to customers in quotes.
  FAIR_PRICE_BAND_ENABLED,
  FAIR_PRICE_BAND_MIN_CONTRACTS,
  PROMOTION_MIN_PAY,
  PROMOTION_MAX_BENEFIT,
  PROMOTION_MAX_EMI_TENURES,
  // R3-17 (adaptability.md §4.3): the withholding heads.
  ...withholdingSettings,
  // R3-18 (adaptability.md §4.4): e-invoicing, read by Payments.
  ...einvoiceSettings,
  // TC-02: cash a business enters by hand (Income-tax Act 2025 s.186, ex s.269ST).
  ...cashReceiptSettings,
  // TC-07: labour levies on the withholding-head model, each off until a lawyer confirms it.
  ...labourLevySettings,
] as const;

/**
 * §5: the rates in force at `at`; SETTING_MISSING when a statutory key has no row then (C6). The
 * withholding heads in force (adaptability.md §4.3) come with them: today's two from the old keys,
 * any other from its own rows, and the refs of the list and of those rows.
 */
export function taxParamsAt(settings: SettingsReader, at: Date): TaxParams {
  const refs = [GST_ON_FEES, TDS_RATE, TDS_NO_PAN_RATE, TCS_RATE, TDS_EXEMPTION_CEILING].map((d) =>
    settings.ref(d, at),
  );
  const [fee, tds, noPan, tcs, ceiling] = refs.map((r) => BigInt(r.value as number));
  const rates = {
    tdsBps: tds!,
    tdsNoPanBps: noPan!,
    tcsBps: tcs!,
    tdsExemptionCeilingPaise: ceiling!,
  };
  const heads = withholdingHeadsAt(settings, at, legacyHeads(rates));
  // TC-07: only the labour levies that are on, and only their refs; none on, nothing added.
  const levies = labourLeviesAt(settings, at);
  return {
    feeGstBps: fee!,
    ...rates,
    heads: heads.heads,
    ...(levies.levies.length > 0 ? { labourLevies: levies.levies } : {}),
    refs: [...refs, ...heads.refs, ...levies.refs],
  };
}

/** What statements print for a head at `at`: its name, Act and section (ECOM_TDS's old label). */
export const headCitation = (settings: SettingsReader, code: string, at: Date) =>
  headCitationAt(settings, code, at, () => settings.at(TDS_SECTION_LABEL, at));

/** §5: an HSN's or SAC's GST rate must be one the register has in force from its own date. */
export function assertGstRateAllowed(settings: SettingsReader, rateBps: number, at: Date): void {
  const allowed = settings.at(GST_ALLOWED_RATES, at);
  if (!allowed.includes(rateBps)) {
    throw new AppError(
      'GST_RATE_NOT_ALLOWED',
      422,
      `${rateBps / 100}% is not a GST rate in force then; the rates are ${allowed.map((r) => `${r / 100}%`).join(', ')}.`,
      { allowedBps: allowed },
    );
  }
}

/** GST on the platform's fees at `at`. */
export const feeGstBpsAt = (settings: SettingsReader, at: Date): bigint =>
  BigInt(settings.at(GST_ON_FEES, at));

/**
 * The e-way bill threshold at `at` for a consignment from `origin` to `destination` (an address's
 * two letters or a GST code). A state's own row sets its limit for goods moving within it; goods
 * crossing a state border, or of an unknown state, take the default.
 */
export function ewayThresholdAt(
  settings: SettingsReader,
  at: Date,
  origin: string | null | undefined,
  destination: string | null | undefined,
): bigint {
  const states = gstStates(settings, at);
  const from = origin ? states.gstCode(origin) : undefined;
  const to = destination ? states.gstCode(destination) : undefined;
  return BigInt(settings.at(EWAY_THRESHOLD, at, from && from === to ? `state:${from}` : undefined));
}

/** Whether a consignment of this value from `origin` to `destination` needs an e-way bill. */
export const needsEwayBill = (
  settings: SettingsReader,
  valuePaise: bigint,
  at: Date,
  origin: string | null | undefined,
  destination: string | null | undefined,
): boolean => ewayBillRequired(valuePaise, ewayThresholdAt(settings, at, origin, destination));
