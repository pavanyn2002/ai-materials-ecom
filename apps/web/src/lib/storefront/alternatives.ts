// In-stock alternatives (docs/design/alternatives.md §1, §3, Q2): when the product a visitor wants
// cannot be bought for their place and quantity, or arrives too late, Commerce names interchangeable
// products offered now. Read briefly cached, shown as cards with the price with GST per unit and the
// delivery promise, and in the cart each with a swap at the line's quantity (A4).
import { z } from 'zod';
import type { Locale } from '../../i18n/catalogue';
import {
  deliveredText,
  deliveryDaysText,
  Offer,
  offerView,
  unitPriceText,
  VARIANT_ID,
  type OfferView,
  type Place,
} from './buy-box';
import type { LineProblem } from './cart-view';
import type { Fetch, Image } from './catalogue';
import { productPath } from './paths';

/** Offers move with stock, so only briefly cached; Commerce reads at most 50 candidates each. */
export const ALTERNATIVES_TTL_SECONDS = 30;
/** Q2: a winner arriving later than this also shows alternatives on the product page. */
export const LATE_DAYS = 7;

const Alternative = z.object({
  variantId: z.string().regex(VARIANT_ID),
  productId: z.string(),
  slug: z.string(),
  title: z.string(),
  brand: z.string(),
  image: z
    .object({ url: z.string().nullable(), variants: z.record(z.string(), z.string()) })
    .nullable(),
  offer: Offer,
});
export type Alternative = z.infer<typeof Alternative>;

const Answer = z.object({ variantId: z.string(), alternatives: z.array(Alternative) });

/** The alternatives Commerce names for the variant at the place and quantity; none on failure. */
export async function alternativesFor(
  coreApiUrl: string,
  variantId: string,
  place: Place,
  quantity: number,
  fetchImpl: Fetch = fetch,
  forwardedFor?: string,
): Promise<Alternative[]> {
  if (!VARIANT_ID.test(variantId)) return [];
  const url = new URL(`/v1/commerce/variants/${variantId}/alternatives`, coreApiUrl);
  url.searchParams.set('city', place.city);
  if (place.pincode) url.searchParams.set('pincode', place.pincode);
  url.searchParams.set('quantity', String(quantity));
  try {
    const res = await fetchImpl(url.toString(), {
      next: { revalidate: ALTERNATIVES_TTL_SECONDS },
      ...(forwardedFor ? { headers: { 'x-forwarded-for': forwardedFor } } : {}),
    });
    if (!res.ok) return [];
    const parsed = Answer.safeParse(await res.json());
    return parsed.success ? parsed.data.alternatives : [];
  } catch {
    return [];
  }
}

/**
 * The product page asks for alternatives when the buy box answered but has no winner it can sell
 * online (none, or one without a GST rate), or the winner arrives in more than 7 days (Q2).
 */
export function wantsAlternatives(
  views: readonly Pick<OfferView, 'deliveryDays' | 'gstRateBps'>[] | null,
): boolean {
  if (views === null) return false;
  const winner = views[0];
  return !winner || winner.gstRateBps === null || winner.deliveryDays > LATE_DAYS;
}

/** The cart's problems that mean the line cannot be bought here now, so an alternative may. */
const UNAVAILABLE: ReadonlySet<LineProblem> = new Set<LineProblem>([
  'offer_withdrawn',
  'location_closed',
  'seller_ineligible',
  'variant_unavailable',
  'out_of_stock',
  'not_serviceable',
]);

export const lineUnavailable = (problems: readonly LineProblem[]) =>
  problems.some((p) => UNAVAILABLE.has(p));

/**
 * The cart's lines that offer swaps (A4): goods that cannot be bought now. A sample line never
 * does (samples.md): a swap changes a goods line, and a sample of the same variant is not one.
 */
export const swapLines = <L extends { sample?: boolean; problems: readonly LineProblem[] }>(
  lines: readonly L[],
): L[] => lines.filter((l) => !l.sample && lineUnavailable(l.problems));

/** A shown line's swaps, by its variant among goods lines; a sample line gets none. */
export const swapsOfLine = <T>(
  line: { variantId: string; sample?: boolean },
  swaps: ReadonlyMap<string, T>,
): T | undefined => (line.sample ? undefined : swaps.get(line.variantId));

export interface AlternativeCard {
  variantId: string;
  offerId: string;
  slug: string;
  /** Its product page at this variant and quantity. */
  href: string;
  title: string;
  brand: string;
  image: Image | null;
  /** "₹1,180 a box", with GST, as the buy box says it. */
  price: string;
  /** "₹1,230 per box delivered to 560038", with a PIN code and a freight quote. */
  delivered: string | null;
  /** "Delivered in about 3 days". */
  delivery: string;
}

/** Media's image as the shop's: its 320 and 1280 variants; null without any file. */
export function alternativeImage(alt: Pick<Alternative, 'variantId' | 'image'>): Image | null {
  const image = alt.image;
  const thumb = image?.variants['thumb'] ?? null;
  const medium = image?.variants['medium'] ?? null;
  const url = image?.url ?? medium ?? thumb;
  return url ? { id: alt.variantId, url, thumb, medium } : null;
}

/** The cards to show, in Commerce's order (soonest first); one without a price is left out (SF1). */
export function alternativeCards(
  alternatives: readonly Alternative[],
  quantity: number,
  pincode: string | null,
  locale: Locale,
): AlternativeCard[] {
  return alternatives.flatMap((alt) => {
    const view = offerView(alt.offer, []);
    const price = unitPriceText(view, locale);
    if (!price) return [];
    return [
      {
        variantId: alt.variantId,
        offerId: alt.offer.offerId,
        slug: alt.slug,
        href: productPath(alt.slug, { variant: alt.variantId, quantity }),
        title: alt.title,
        brand: alt.brand,
        image: alternativeImage(alt),
        price,
        delivered: deliveredText(view, pincode, locale),
        delivery: deliveryDaysText(view.deliveryDays, locale),
      },
    ];
  });
}
