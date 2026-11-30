// Trade accounts in the customer area (docs/design/trade-accounts.md §4): a business's application
// read from the form into Network's body, where it stands in words, and whom the cart is bought
// for. Network checks PAN and GSTIN at the source and Ops decide; this only shapes and explains.
// Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { translator, type Locale } from '../../i18n/catalogue';
import { libAccountTrade } from '../../i18n/messages/lib-account-trade';

type NetworkPaths = CoreApiPaths['/v1/orgs/{orgId}/network'];
export type TradeApplicationBody =
  NetworkPaths['put']['requestBody']['content']['application/json'];
export type NetworkView = NetworkPaths['get']['responses'][200]['content']['application/json'];
export type TradeParty = NetworkView['party'];
type CartBuyerView =
  CoreApiPaths['/v1/cart/buyer']['get']['responses'][200]['content']['application/json'];
export type TradeBuyerOption = CartBuyerView['options'][number];

const t = (locale: Locale) => translator(locale, libAccountTrade);

/** What the business does (trade-accounts.md §2), in the form's order. */
export const PROFESSION_CODES = [
  'interior_designer',
  'architect',
  'contractor',
  'other',
] as const satisfies readonly NonNullable<TradeApplicationBody['profession']>[];

/** The business types a design or building firm is; the PAN must match it. */
export const TRADE_BUSINESS_TYPE_CODES = [
  'proprietorship',
  'partnership',
  'llp',
  'private_limited',
  'public_limited',
] as const satisfies readonly TradeApplicationBody['businessType'][];

/** What the business does, in the words the form shows. */
export const professions = (locale: Locale): Record<(typeof PROFESSION_CODES)[number], string> => {
  const say = t(locale);
  return {
    interior_designer: say('profession.interior_designer'),
    architect: say('profession.architect'),
    contractor: say('profession.contractor'),
    other: say('profession.other'),
  };
};

/** The business types, in the words the form shows. */
export const tradeBusinessTypes = (
  locale: Locale,
): Record<(typeof TRADE_BUSINESS_TYPE_CODES)[number], string> => {
  const say = t(locale);
  return {
    proprietorship: say('type.proprietorship'),
    partnership: say('type.partnership'),
    llp: say('type.llp'),
    private_limited: say('type.private_limited'),
    public_limited: say('type.public_limited'),
  };
};

const PAN = /^[A-Z]{5}\d{4}[A-Z]$/;
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PINCODE = /^[1-9]\d{5}$/;
const STATE = /^[A-Z]{2}$/;

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const has = <K extends string>(codes: readonly K[], key: string): key is K =>
  (codes as readonly string[]).includes(key);

/**
 * The application as Network takes it, or the code of the first thing to fix. A GST-registered
 * business gives its GSTIN and the registration's address; an unregistered one neither (T5).
 */
export function tradeApplication(
  form: FormData,
): { ok: true; body: TradeApplicationBody } | { ok: false; error: string } {
  const legalName = text(form, 'legalName');
  const businessType = text(form, 'businessType');
  const profession = text(form, 'profession');
  const pan = text(form, 'pan').toUpperCase();
  const registered = text(form, 'gstRegistered') === 'yes';
  const gstin = text(form, 'gstin').toUpperCase();
  if (legalName.length < 2 || legalName.length > 200) return { ok: false, error: 'trade_name' };
  if (!has(TRADE_BUSINESS_TYPE_CODES, businessType)) return { ok: false, error: 'trade_type' };
  if (!has(PROFESSION_CODES, profession)) return { ok: false, error: 'trade_profession' };
  if (!PAN.test(pan)) return { ok: false, error: 'trade_pan' };
  const base = {
    legalName,
    businessType,
    pan,
    profession,
    // A trade buyer buys: it supplies nothing and offers no trades or areas (network.md I3).
    suppliesMaterials: false,
    trades: [],
    servicePincodes: [],
  } satisfies Partial<TradeApplicationBody>;
  if (!registered) {
    return { ok: true, body: { ...base, gstClassification: 'unregistered' } };
  }
  if (!GSTIN.test(gstin)) return { ok: false, error: 'trade_gstin' };
  const address = {
    line1: text(form, 'addressLine1'),
    line2: text(form, 'addressLine2') || null,
    city: text(form, 'addressCity'),
    state: text(form, 'addressState').toUpperCase(),
    pincode: text(form, 'addressPincode'),
  };
  if (
    address.line1.length < 3 ||
    address.city.length < 2 ||
    !STATE.test(address.state) ||
    !PINCODE.test(address.pincode)
  ) {
    return { ok: false, error: 'trade_address' };
  }
  return {
    ok: true,
    body: { ...base, gstClassification: 'registered', gstin, registeredAddress: address },
  };
}

export type TradeTone = 'todo' | 'waiting' | 'done' | 'blocked';

/** Where the business's trade account stands, in words, and what the customer does next. */
export function tradeStanding(
  party: Pick<TradeParty, 'status' | 'tradeTier' | 'statusNote'>,
  locale: Locale,
): {
  tone: TradeTone;
  title: string;
  detail: string;
} {
  const say = t(locale);
  switch (party.status) {
    case 'draft':
      return {
        tone: 'todo',
        title: say('draftTitle'),
        detail: party.statusNote
          ? say('draftReturned', { note: party.statusNote })
          : say('draftSaved'),
      };
    case 'in_review':
      return { tone: 'waiting', title: say('reviewTitle'), detail: say('reviewDetail') };
    case 'verified':
      return {
        tone: 'done',
        title: party.tradeTier
          ? say('verifiedTier', { tier: tierName(party.tradeTier) })
          : say('verified'),
        detail: party.tradeTier ? say('verifiedTierDetail') : say('verifiedDetail'),
      };
    case 'rejected':
      return {
        tone: 'blocked',
        title: say('rejectedTitle'),
        detail: party.statusNote ?? say('rejectedDetail'),
      };
    case 'suspended':
      return {
        tone: 'blocked',
        title: say('suspendedTitle'),
        detail:
          party.statusNote !== null && party.statusNote !== undefined
            ? say('suspendedNote', { note: party.statusNote })
            : say('suspendedDetail'),
      };
  }
}

/** "gold" → "Gold"; tiers are Pricing's names (lowercase with underscores). */
export const tierName = (tier: string) =>
  tier.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** Why the business chosen in the cart no longer prices it (trade-accounts.md §7). */
export type BuyerNotice = 'not_a_member' | 'not_verified';

/** A buyer notice in words. */
export const buyerNoticeText = (notice: BuyerNotice, locale: Locale) =>
  t(locale)(`notice.${notice}`);

/** "Nagu Design Studio · GSTIN 29AAFCN1234D1Z5 · Gold tier". */
export function buyerLabel(
  b: Pick<TradeBuyerOption, 'legalName' | 'gstin' | 'tier'>,
  locale: Locale,
): string {
  const say = t(locale);
  return [
    b.legalName,
    b.gstin ? say('buyerGstin', { gstin: b.gstin }) : say('buyerNotGst'),
    b.tier ? say('buyerTier', { tier: tierName(b.tier) }) : say('buyerListPrices'),
  ].join(' · ');
}

/** "Trade price, 15% off" for a line's tier discount, or null at list. */
export const discountText = (bps: number, locale: Locale) =>
  bps > 0
    ? t(locale)('discount', {
        percent: (bps / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 }),
      })
    : null;

/** What the tier took off the cart before GST, or null when nothing (T4). */
export function tradeSaving(lines: readonly { discountPaise: string | null }[]): bigint | null {
  const saved = lines.reduce((acc, l) => acc + BigInt(l.discountPaise ?? '0'), 0n);
  return saved > 0n ? saved : null;
}
