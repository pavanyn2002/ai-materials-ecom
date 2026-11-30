// Shared carts (docs/design/shared-carts.md): a contractor or designer shares their cart as a link
// `/c/{token}`; whoever opens it sees the lines priced now at their own place (H2) and takes them
// into their own cart to pay themselves (H3, D12); the sharer sees when each link was opened,
// taken and bought (H4). Pure, so the page's words, sums and links are unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { hasKey, translator, type Locale } from '../../i18n/catalogue';
import { libShopShareErrors } from '../../i18n/messages/lib-shop-share-errors';
import { libShopShareListNotices } from '../../i18n/messages/lib-shop-share-list-notices';
import { libShopSharedCarts } from '../../i18n/messages/lib-shop-shared-carts';
import { libShopTakeNotices } from '../../i18n/messages/lib-shop-take-notices';
import { day, moment, type Tone } from '../account/format';
import { quantityText } from '../account/materials';
import { deliveredText, deliveryDaysText, offerView, unitPriceText, VARIANT_ID } from './buy-box';
import { productPath } from './paths';
import { SLUG } from './values';

export type Ok<
  P extends keyof CoreApiPaths,
  M extends 'get' | 'post',
> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

/** The token goes in the body, never a URL core-api logs. */
export type SharedCartView = Ok<'/v1/shared-carts/open', 'post'>;
export type SharedLine = SharedCartView['lines'][number];
export type CartShare = Ok<'/v1/cart/shares', 'get'>['shares'][number];

/** H1: 32 random bytes, base64url. */
export const SHARE_TOKEN = /^[A-Za-z0-9_-]{43}$/;
export const SHARE_ID = /^shc_[0-9A-HJKMNP-TV-Z]{26}$/;
/** As core-api takes it: the sharer's words to the recipient. */
export const MAX_SHARE_NOTE = 300;
/** The most skipped products the cart names after a take (the rest are counted in its notice). */
const MAX_SKIPPED_SHOWN = 20;

/** The shared page's path for a token. */
export const sharedCartPath = (token: string) => `/c/${token}`;

/** The note from the share form: trimmed, empty as none; one over 300 characters is refused. */
export function shareNote(value: unknown): { ok: true; note: string | null } | { ok: false } {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length > MAX_SHARE_NOTE) return { ok: false };
  return { ok: true, note: text === '' ? null : text };
}

/** What the share control says (W5: codes, never text from the request). */
export const shareErrorText = (code: string, locale: Locale) =>
  translator(locale, libShopShareErrors)(hasKey(libShopShareErrors, code) ? code : 'failed', {
    max: MAX_SHARE_NOTE,
  });

/** The share control's state: nothing yet, the link made (shown this once), or why not. */
export type ShareState =
  | { status: 'idle' }
  | { status: 'shared'; link: string; expiresAt: string }
  | { status: 'error'; message: string };

export type LineStatus = 'buyable' | 'not_here' | 'gone';

export interface SharedLineView {
  variantId: string;
  /** The product's page at this variant and quantity; null when it is no longer on sale. */
  href: string | null;
  slug: string | null;
  title: string;
  /** "12 boxes" with the offer's unit; the bare number without one. */
  quantity: string;
  status: LineStatus;
  /** Why it cannot be bought, in words; null for a line that can. */
  problem: string | null;
  /** "₹1,180 a box", with GST. */
  unitText: string | null;
  /** The line with GST at today's price. */
  totalPaise: bigint | null;
  /** "₹1,230 per box delivered to 560038", with a PIN code and a freight quote. */
  delivered: string | null;
  /** "Delivered in about 3 days". */
  delivery: string | null;
}

/** "560038, Bengaluru", or the city alone. */
export const placeText = (place: { city: string; pincode: string | null }) =>
  place.pincode ? `${place.pincode}, ${place.city}` : place.city;

/**
 * A line as the shared page shows it: priced by the buy box's winner here now (H2); a winner
 * without a GST rate cannot be sold online (SF1), so it reads as not sold here; a product with no
 * slug is no longer sold anywhere.
 */
export function sharedLineView(
  line: SharedLine,
  place: { city: string; pincode: string | null },
  locale: Locale,
): SharedLineView {
  const t = translator(locale, libShopSharedCarts);
  const slug = line.productSlug;
  const base = {
    variantId: line.variantId,
    slug,
    href: slug ? productPath(slug, { variant: line.variantId, quantity: line.quantity }) : null,
    title: line.title ?? t('goneTitle'),
  };
  const offer = line.offer;
  if (!slug) {
    return {
      ...base,
      quantity: String(line.quantity),
      status: 'gone',
      problem: t('noLongerSold'),
      unitText: null,
      totalPaise: null,
      delivered: null,
      delivery: null,
    };
  }
  const view = offer ? offerView(offer, []) : null;
  if (!offer || !view?.line) {
    return {
      ...base,
      quantity: offer ? quantityText(line.quantity, offer.unit, locale) : String(line.quantity),
      status: 'not_here',
      problem: t('notSoldHere', { place: placeText(place) }),
      unitText: null,
      totalPaise: null,
      delivered: null,
      delivery: null,
    };
  }
  return {
    ...base,
    quantity: quantityText(line.quantity, offer.unit, locale),
    status: 'buyable',
    problem: null,
    unitText: unitPriceText(view, locale),
    totalPaise: view.line.totalPaise,
    delivered: deliveredText(view, place.pincode, locale),
    delivery: deliveryDaysText(view.deliveryDays, locale),
  };
}

export interface SharedSummary {
  /** The goods with GST of what can be bought here now. */
  totalPaise: bigint;
  buyable: number;
  unavailable: number;
}

/** What can be bought here now and its total; the rest is counted. */
export function sharedCartSummary(
  lines: readonly Pick<SharedLineView, 'status' | 'totalPaise'>[],
): SharedSummary {
  let totalPaise = 0n;
  let buyable = 0;
  for (const line of lines) {
    if (line.status !== 'buyable' || line.totalPaise === null) continue;
    totalPaise += line.totalPaise;
    buyable += 1;
  }
  return { totalPaise, buyable, unavailable: lines.length - buyable };
}

/** "3 things", "1 thing". */
export const thingsText = (n: number, locale: Locale) =>
  translator(locale, libShopSharedCarts)('things', { n });

/** What the shared page says after a take that did not go through (W5). */
export const takeNotice = (code: string | undefined, locale: Locale) =>
  hasKey(libShopTakeNotices, code) ? translator(locale, libShopTakeNotices)(code) : null;

/**
 * The shared page's lines as the take form carries them (`variantId slug`), so the cart can name
 * what was skipped by its catalogue title; anything malformed is dropped.
 */
export const lineField = (line: Pick<SharedLineView, 'variantId' | 'slug'>) =>
  `${line.variantId} ${line.slug ?? ''}`.trim();

export function lineSlugs(values: readonly unknown[]): Map<string, string> {
  const slugs = new Map<string, string>();
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const [variantId = '', slug = ''] = value.split(' ');
    if (VARIANT_ID.test(variantId) && SLUG.test(slug) && slug.length <= 120) {
      slugs.set(variantId, slug);
    }
  }
  return slugs;
}

/** Where a take goes: the cart, naming the products skipped there (by slug) when any were. */
export function takenCartPath(
  skipped: readonly { variantId: string }[],
  slugs: ReadonlyMap<string, string>,
): string {
  if (skipped.length === 0) return '/cart?cart=shared_taken';
  const named = [
    ...new Set(skipped.flatMap((s) => (slugs.has(s.variantId) ? [slugs.get(s.variantId)!] : []))),
  ].slice(0, MAX_SKIPPED_SHOWN);
  const query = new URLSearchParams({ cart: 'shared_taken_some' });
  if (named.length > 0) query.set('skipped', named.join(','));
  return `/cart?${query.toString()}`;
}

/** The skipped products' slugs from the cart's URL: well-formed, once each, at most 20. */
export function skippedSlugs(value: string | undefined): string[] {
  if (!value) return [];
  return [
    ...new Set(value.split(',').filter((slug) => SLUG.test(slug) && slug.length <= 120)),
  ].slice(0, MAX_SKIPPED_SHOWN);
}

/** What the sharer's list says after an action (W5). */
export const shareListNotice = (code: string | undefined, locale: Locale) =>
  hasKey(libShopShareListNotices, code) ? translator(locale, libShopShareListNotices)(code) : null;

export interface ShareRow {
  id: string;
  status: { label: string; tone: Tone };
  note: string | null;
  things: string;
  created: string;
  /** "Works until 2 Nov 2026", "Expired on …", "Revoked on …". */
  expiry: string;
  opened: string;
  taken: string;
  bought: string;
  canRevoke: boolean;
}

/** One of the sharer's links as their list shows it (H4: opened and bought, never who). */
export function shareRow(share: CartShare, now: Date, locale: Locale): ShareRow {
  const t = translator(locale, libShopSharedCarts);
  const revoked = share.revokedAt !== null;
  const expired = !revoked && new Date(share.expiresAt).getTime() <= now.getTime();
  const status: ShareRow['status'] = share.boughtAt
    ? { label: t('bought'), tone: 'done' }
    : revoked
      ? { label: t('revoked'), tone: 'neutral' }
      : expired
        ? { label: t('expired'), tone: 'neutral' }
        : { label: t('working'), tone: 'safe' };
  const opened =
    share.openedCount === 0 || !share.firstOpenedAt || !share.lastOpenedAt
      ? t('notOpened')
      : share.openedCount === 1
        ? t('openedOnce', { at: moment(share.firstOpenedAt) })
        : t('openedMany', {
            n: share.openedCount,
            first: moment(share.firstOpenedAt),
            last: moment(share.lastOpenedAt),
          });
  return {
    id: share.id,
    status,
    note: share.note,
    things: thingsText(share.lines.length, locale),
    created: t('sharedAt', { at: moment(share.createdAt) }),
    expiry: revoked
      ? t('revokedAt', { at: moment(share.revokedAt!) })
      : expired
        ? t('expiredOn', { date: day(share.expiresAt) })
        : t('worksUntil', { date: day(share.expiresAt) }),
    opened,
    taken: share.takenCount === 0 ? t('notTaken') : t('taken', { n: share.takenCount }),
    bought: share.boughtAt ? t('boughtOn', { date: day(share.boughtAt) }) : t('notBought'),
    canRevoke: !revoked && !expired,
  };
}
