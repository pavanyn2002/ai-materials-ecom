// A dealer's upstream catalogue (docs/design/supply-chain.md S9): which of the customer's
// businesses can buy upstream, which one the page shows, and the words for its prices. Pure:
// unit-tested. core-api decides who is a dealer and prices every line again in the cart.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { translator, type Locale } from '../../i18n/catalogue';
import { libAccountSupply } from '../../i18n/messages/lib-account-supply';
import { rupees } from './format';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P]['get'] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type UpstreamBrand = Ok<'/v1/orgs/{orgId}/supply/catalogue'>['brands'][number];
export type UpstreamItem = UpstreamBrand['items'][number];

export const SUPPLY_PATH = '/account/supply';
const ORG_ID = /^org_[0-9A-HJKMNP-TV-Z]{26}$/;

interface OrgSummary {
  id: string;
  kind: string;
  displayName: string;
  role: string;
}

/** The businesses a brand may have authorised as a dealer: sellers and trade accounts. */
export const dealerOrgs = (organisations: readonly OrgSummary[]) =>
  organisations.filter((o) => o.kind === 'seller' || o.kind === 'trade_buyer');

/** The business asked for when it is one of theirs, else the session's, else the first. */
export function chosenOrg(
  organisations: readonly OrgSummary[],
  activeOrgId: string | null,
  wanted: string | null | undefined,
): OrgSummary | null {
  const mine = dealerOrgs(organisations);
  const asked = wanted && ORG_ID.test(wanted) ? mine.find((o) => o.id === wanted) : undefined;
  return asked ?? mine.find((o) => o.id === activeOrgId) ?? mine[0] ?? null;
}

/** "₹800 a box before GST, 20% off ₹1,000", or the list price when the tier prices none. */
export function dealerPriceText(
  item: Pick<UpstreamItem, 'pricePaise' | 'dealerPricePaise' | 'discountBps' | 'unit'>,
  locale: Locale,
): string {
  const t = translator(locale, libAccountSupply);
  const unit = item.unit.toLowerCase();
  if (item.discountBps === 0) return t('listPrice', { price: rupees(item.pricePaise), unit });
  const off = Number((item.discountBps / 100).toFixed(2));
  return t('dealerPrice', {
    price: rupees(item.dealerPricePaise),
    unit,
    off,
    list: rupees(item.pricePaise),
  });
}

/** A tier in words: "gold_plus" is "Gold plus tier"; none is the list price. */
export function tierText(tier: string | null, locale: Locale): string {
  const t = translator(locale, libAccountSupply);
  if (!tier) return t('noTier');
  const words = tier.replace(/_/g, ' ');
  return t('tier', { tier: `${words.charAt(0).toUpperCase()}${words.slice(1)}` });
}

/** What the order form sends to the cart, read and checked; null when tampered with. */
export function upstreamLineFrom(form: FormData): {
  orgId: string;
  variantId: string;
  offerId: string;
  quantity: number;
} | null {
  const orgId = String(form.get('orgId') ?? '');
  const variantId = String(form.get('variantId') ?? '');
  const offerId = String(form.get('offerId') ?? '');
  const quantity = Number(form.get('quantity'));
  if (
    !ORG_ID.test(orgId) ||
    !/^var_[0-9A-HJKMNP-TV-Z]{26}$/.test(variantId) ||
    !/^cpi_[0-9A-HJKMNP-TV-Z]{26}$/.test(offerId) ||
    !Number.isInteger(quantity) ||
    quantity < 1 ||
    quantity > 100_000
  ) {
    return null;
  }
  return { orgId, variantId, offerId, quantity };
}
