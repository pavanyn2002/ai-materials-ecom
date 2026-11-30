// Vendor & Seller Network rules (docs/design/network.md §1, §6): the pure checks behind I2–I4,
// run before any write and tested without a database. Trade buyers (trade-accounts.md) apply here
// too, without trades, service areas, background checks or a payout account.
import { gstStateList, type GstStateList } from '@platform/contracts/gst-states';
import type { TradeBook } from './vendor-trades';

export const BUSINESS_TYPES = [
  'individual',
  'proprietorship',
  'partnership',
  'private_limited',
  'public_limited',
  'llp',
  'trust',
  'society',
] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];
export type PartyKind = 'vendor' | 'seller' | 'trade_buyer';
/** What a trade buyer's business does (trade-accounts.md §2). */
export const PROFESSIONS = ['interior_designer', 'architect', 'contractor', 'other'] as const;
export type Profession = (typeof PROFESSIONS)[number];
export type GstClassification = 'registered' | 'unregistered';

/**
 * The 14 trades R1 shipped with, their names and whether each is house-keeping (CGST s.9(5), compliance §5.3).
 * Trades are data now (`network_trades`, D38); this list is what migration 0067 seeded, kept for
 * tests and fixtures.
 */
export const R1_TRADES = {
  plumbing: { name: 'Plumbing', houseKeeping: true },
  electrical: { name: 'Electrical', houseKeeping: true },
  carpentry: { name: 'Carpentry', houseKeeping: true },
  painting: { name: 'Painting', houseKeeping: true },
  tiling: { name: 'Tiling', houseKeeping: true },
  false_ceiling: { name: 'False ceiling', houseKeeping: true },
  waterproofing: { name: 'Waterproofing', houseKeeping: true },
  fitting: { name: 'Fitting and fixing', houseKeeping: true },
  appliance_repair: { name: 'Appliance repair', houseKeeping: true },
  cleaning: { name: 'Cleaning', houseKeeping: true },
  civil: { name: 'Civil work', houseKeeping: false },
  interiors: { name: 'Interiors', houseKeeping: false },
  fabrication: { name: 'Fabrication', houseKeeping: false },
  pest_control: { name: 'Pest control', houseKeeping: false },
} as const;

export const PAN_PATTERN = /^[A-Z]{5}\d{4}[A-Z]$/;
export const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const PINCODE_PATTERN = /^[1-9]\d{5}$/;
/** A customer-care phone as people write it: digits, spaces and hyphens, an optional `+` (CP1). */
export const CARE_PHONE_PATTERN = /^\+?[0-9 -]{8,20}$/;
export const CARE_EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const MAX_CARE_EMAIL = 200;
/** A Udyam (MSME) registration number, `UDYAM-KA-01-0012345` (consumer-protection-2026.md CP3). */
export const UDYAM_PATTERN = /^UDYAM-[A-Z]{2}-[0-9]{2}-[0-9]{7}$/;
export const MAX_CONCURRENT_JOBS = 100;

/** The PAN's fourth letter names the holder type; it must fit the business type (I4). */
const PAN_HOLDER: Partial<Record<BusinessType, string>> = {
  individual: 'P',
  proprietorship: 'P',
  partnership: 'F',
  llp: 'F',
  private_limited: 'C',
  public_limited: 'C',
  trust: 'T',
};

const IST_OFFSET_MS = 330 * 60_000;

/** The Indian financial year (April to March, IST) containing `at`, as `2026-27`. */
export function financialYear(at: Date): string {
  const ist = new Date(at.getTime() + IST_OFFSET_MS);
  const start = ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/**
 * The principal place of business on the GST registration, printed on the supplier's invoices
 * (Rule 46; materials-orders.md C8). `state` is the two-letter code addresses use.
 */
export interface RegisteredAddress {
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  pincode: string;
}

/** The longest address an invoice prints (Payments' limit for a supplier or a buyer). */
export const MAX_INVOICE_ADDRESS = 400;

/** One line for an invoice: `14 Old Madras Road, Indiranagar, Bengaluru, KA 560016`. */
export const formatAddress = (a: RegisteredAddress): string =>
  [a.line1, a.line2, a.city, `${a.state.toUpperCase()} ${a.pincode}`].filter(Boolean).join(', ');

/**
 * The address a customer sees for a party (consumer-protection-2026.md CP2): a registered party's
 * in full; an unregistered vendor's in full, or only its city, state and PIN code when
 * `network.disclosure.unregistered_address` is `locality` (a home address is personal data).
 */
export function shownAddress(
  party: { gstClassification: GstClassification; registeredAddress: RegisteredAddress | null },
  unregistered: 'full' | 'locality',
): string | null {
  const a = party.registeredAddress;
  if (!a) return null;
  if (party.gstClassification === 'registered' || unregistered === 'full') return formatAddress(a);
  return `${a.city}, ${a.state.toUpperCase()} ${a.pincode}`;
}

export interface Application {
  kind: PartyKind;
  legalName: string;
  businessType: BusinessType;
  pan: string;
  gstClassification: GstClassification;
  gstin: string | null;
  /** Unregistered only: the financial year of the below-threshold self-declaration. */
  turnoverDeclaredFy: string | null;
  /** Vendors: whether their quotes may include materials. */
  suppliesMaterials: boolean;
  trades: readonly string[];
  servicePincodes: readonly string[];
  maxConcurrentJobs: number | null;
  /**
   * The business's address: the GST registration's for a registered party, the address it works
   * from for an unregistered one (consumer-protection-2026.md CP2). Required to submit a
   * registered party (C8); editable at any time.
   */
  registeredAddress: RegisteredAddress | null;
  /** The party's own customer care (CP1); editable at any time. */
  carePhone: string | null;
  careEmail: string | null;
  /** Its Udyam registration number (CP3); editable at any time. */
  udyamNumber: string | null;
  /** Trade buyers only. */
  profession: Profession | null;
}

/** What the party discloses to customers (CP1, CP3): each null or in its format. */
function disclosureProblems(a: Application): Problem[] {
  return [
    ...(a.carePhone !== null && !CARE_PHONE_PATTERN.test(a.carePhone)
      ? [{ field: 'carePhone', message: 'Enter a valid customer-care phone number.' }]
      : []),
    ...(a.careEmail !== null &&
    (a.careEmail.length > MAX_CARE_EMAIL || !CARE_EMAIL_PATTERN.test(a.careEmail))
      ? [{ field: 'careEmail', message: 'Enter a valid customer-care email.' }]
      : []),
    ...(a.udyamNumber !== null && !UDYAM_PATTERN.test(a.udyamNumber)
      ? [{ field: 'udyamNumber', message: 'Enter a Udyam number as UDYAM-XX-00-0000000.' }]
      : []),
  ];
}

/**
 * What submitting needs for the customer to know the party (CP1, CP2) while
 * `network.disclosure.require_care_contact` is on: its own care phone or email, and an
 * unregistered vendor's address. Trade buyers sell nothing, so they are not asked.
 */
export function disclosureMissing(
  party: Pick<
    Application,
    'kind' | 'gstClassification' | 'carePhone' | 'careEmail' | 'registeredAddress'
  >,
  requireCareContact: boolean,
): string[] {
  if (!requireCareContact || party.kind === 'trade_buyer') return [];
  const unregistered = party.gstClassification === 'unregistered';
  return [
    ...(party.carePhone === null && party.careEmail === null ? ['careContact'] : []),
    ...(unregistered && party.registeredAddress === null ? ['registeredAddress'] : []),
  ];
}

export interface Problem {
  field: string;
  message: string;
}

/**
 * Everything wrong with an application that needs no provider (I3, I4); empty when valid. `trades`
 * are the trades it may name: the active ones, and archived ones the party already has (S1).
 */
export function applicationProblems(
  a: Application,
  trades: TradeBook,
  /** `network.vendors.max_trades` and `…max_service_pincodes` (S3). */
  limits: { maxTrades: number; maxPincodes: number } = {
    maxTrades: TRADES_BOUND,
    maxPincodes: PINCODES_BOUND,
  },
  /** `tax.gst.states` in force (adaptability.md §4.1); the shipped list when not given. */
  states: GstStateList = gstStateList(),
): Problem[] {
  const problems: Problem[] = [];
  const add = (field: string, message: string) => problems.push({ field, message });

  if (!PAN_PATTERN.test(a.pan)) add('pan', 'Enter a valid PAN.');
  const holder = PAN_HOLDER[a.businessType];
  if (holder && a.pan[3] !== holder) add('pan', `This PAN does not belong to a ${a.businessType}.`);

  if (a.gstClassification === 'registered') {
    if (!a.gstin || !GSTIN_PATTERN.test(a.gstin)) add('gstin', 'Enter a valid GSTIN.');
    else if (a.gstin.slice(2, 12) !== a.pan) add('gstin', 'The GSTIN must be issued on this PAN.');
  } else if (a.kind === 'trade_buyer') {
    // T5: an unregistered business buys at its tier, invoiced without a GSTIN.
    if (a.gstin) add('gstin', 'An unregistered business has no GSTIN.');
  } else {
    if (a.kind === 'seller') add('gstClassification', 'Sellers of goods must be GST-registered.');
    if (a.gstin) add('gstin', 'Unregistered vendors have no GSTIN.');
    if (a.suppliesMaterials) add('suppliesMaterials', 'Unregistered vendors do labour only.');
    if (!a.turnoverDeclaredFy) add('turnoverDeclaration', 'Declare turnover below the threshold.');
    const notHouseKeeping = a.trades.filter((t) => trades.get(t)?.houseKeeping === false);
    if (notHouseKeeping.length > 0) {
      add('trades', `Unregistered vendors cannot take: ${notHouseKeeping.join(', ')}.`);
    }
  }

  const address = a.registeredAddress;
  if (address) {
    if (!PINCODE_PATTERN.test(address.pincode))
      add('registeredAddress', 'Pincodes have six digits.');
    const state = states.gstCode(address.state);
    if (!state) add('registeredAddress', 'Choose the state of the registered address.');
    else if (a.gstin && GSTIN_PATTERN.test(a.gstin) && state !== a.gstin.slice(0, 2)) {
      add('registeredAddress', 'The registered address is in the GSTIN’s state.');
    }
    // Invoices print it on one line, which Payments takes up to 400 characters (C8, T3).
    if (formatAddress(address).length > MAX_INVOICE_ADDRESS) {
      add('registeredAddress', `Shorten the address to ${MAX_INVOICE_ADDRESS} characters in all.`);
    }
  }

  if (a.kind === 'vendor') {
    if (a.trades.length === 0) add('trades', 'Choose at least one trade.');
    if (a.trades.length > limits.maxTrades) {
      add('trades', `Choose at most ${limits.maxTrades} trades.`);
    }
    const unknown = a.trades.filter((t) => !trades.has(t));
    if (unknown.length > 0) add('trades', `Unknown trades: ${unknown.join(', ')}.`);
    if (a.servicePincodes.length === 0) add('servicePincodes', 'Choose where you work.');
    if (a.servicePincodes.length > limits.maxPincodes) {
      add('servicePincodes', `Choose at most ${limits.maxPincodes} PIN codes.`);
    }
    if (a.servicePincodes.some((p) => !PINCODE_PATTERN.test(p))) {
      add('servicePincodes', 'Pincodes have six digits.');
    }
    const jobs = a.maxConcurrentJobs;
    if (jobs === null || !Number.isInteger(jobs) || jobs < 1 || jobs > MAX_CONCURRENT_JOBS) {
      add('maxConcurrentJobs', `Capacity is 1 to ${MAX_CONCURRENT_JOBS} jobs at a time.`);
    }
  } else if (a.trades.length > 0 || a.servicePincodes.length > 0 || a.maxConcurrentJobs !== null) {
    add('trades', 'Only vendors offer trades and service areas.');
  }
  if (a.kind === 'trade_buyer') {
    if (!a.profession || !PROFESSIONS.includes(a.profession)) {
      add('profession', 'Say what your business does.');
    }
    if (a.suppliesMaterials)
      add('suppliesMaterials', 'Trade buyers buy materials; sellers sell them.');
  } else if (a.profession) {
    add('profession', 'Only trade buyers give a profession.');
  }
  return [...problems, ...disclosureProblems(a)];
}

/**
 * Fields that change only in `draft` (I5): a verified party changes them through review. The
 * address, the care contact and the Udyam number are not among them (C8;
 * consumer-protection-2026.md CP1, CP3): a party keeps them current at any time.
 */
export const BUSINESS_FIELDS = [
  'kind',
  'legalName',
  'businessType',
  'pan',
  'gstClassification',
  'gstin',
  'suppliesMaterials',
] as const satisfies readonly (keyof Application)[];

/**
 * The business details Payments onboards the payout account with (payouts.ts); a change makes the
 * account `outdated` until it is onboarded again (SVC-17).
 */
export const PAYOUT_FIELDS = [
  'legalName',
  'businessType',
  'pan',
  'gstClassification',
  'gstin',
] as const satisfies readonly (keyof Application)[];

export interface CheckState {
  status: 'requested' | 'pending' | 'clear' | 'adverse' | 'failed' | 'withdrawn';
  reviewOutcome: 'cleared' | 'upheld' | null;
  completedAt: Date | null;
  validUntil: Date | null;
}

export type IneligibleReason =
  | 'not_verified'
  | 'background_check_missing'
  | 'background_check_adverse'
  | 'background_check_expired'
  | 'turnover_declaration_due'
  | 'payout_not_active'
  | 'payout_outdated';

/**
 * Why a vendor's background checks do not clear it now. The newest completed check decides: an
 * adverse re-check blocks even while an older clear one is still in date. `checks` is newest first.
 */
export function backgroundReasons(checks: readonly CheckState[], now: Date): IneligibleReason[] {
  const latest = checks.find((c) => c.status === 'clear' || c.status === 'adverse');
  if (!latest) return ['background_check_missing'];
  if (latest.status === 'adverse' && latest.reviewOutcome !== 'cleared') {
    return ['background_check_adverse'];
  }
  if (!latest.validUntil || latest.validUntil <= now) return ['background_check_expired'];
  return [];
}

interface PartyState {
  kind: PartyKind;
  status: string;
  gstClassification: GstClassification;
  turnoverDeclaredFy: string | null;
  payoutStatus: string;
}

/**
 * What blocks verifying the party (approve, reinstate): its checks, its declaration, and a payout
 * account onboarded with business details that have since changed.
 */
export function verificationReasons(
  party: Omit<PartyState, 'status'>,
  checks: readonly CheckState[],
  now: Date,
): IneligibleReason[] {
  const reasons: IneligibleReason[] = party.kind === 'vendor' ? backgroundReasons(checks, now) : [];
  const declarationDue =
    party.kind === 'vendor' &&
    party.gstClassification === 'unregistered' &&
    party.turnoverDeclaredFy !== financialYear(now);
  return [
    ...reasons,
    ...(declarationDue ? (['turnover_declaration_due'] as const) : []),
    ...(party.payoutStatus === 'outdated' ? (['payout_outdated'] as const) : []),
  ];
}

/**
 * I2: every reason the party may not get work now; empty means eligible. The payout account
 * opens only after verification, so its absence is a reason here but not in `verificationReasons`
 * (an outdated one is reported there already).
 */
export function ineligibleReasons(
  party: PartyState,
  checks: readonly CheckState[],
  now: Date,
): IneligibleReason[] {
  // A trade buyer is paid nothing, so it needs no payout account (trade-accounts.md §1).
  const payoutPending =
    party.kind !== 'trade_buyer' &&
    party.payoutStatus !== 'activated' &&
    party.payoutStatus !== 'outdated';
  return [
    ...(party.status === 'verified' ? [] : (['not_verified'] as const)),
    ...verificationReasons(party, checks, now),
    ...(payoutPending ? (['payout_not_active'] as const) : []),
  ];
}

/** The routes' bounds on a vendor's trades and PIN codes: the settings move below them, never past. */
export const TRADES_BOUND = 30;
export const PINCODES_BOUND = 300;

/** Why Ops warned a vendor or seller (ops-operations.md §2). */
export const WARNING_REASONS = ['quality', 'conduct', 'delay', 'documents', 'other'] as const;
export type WarningReason = (typeof WARNING_REASONS)[number];
