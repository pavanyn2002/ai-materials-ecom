// Samples on the storefront (docs/design/samples.md §4, D22): a seller's sample of the variant on
// the product page, the sample box in the cart (at most `commerce.samples.max_per_order` an order,
// five as shipped, refused past that here as well as by core-api), sample lines on the order (never
// returnable), and each sample's fee, refunded to the payment's source once the customer orders
// that product within 90 days (D12: never a balance).
import { hasCity } from '@platform/contracts/cities';
import { z } from 'zod';
import { hasKey, translator, type Locale } from '../../i18n/catalogue';
import { libShopSampleNotices } from '../../i18n/messages/lib-shop-sample-notices';
import { libShopSamples } from '../../i18n/messages/lib-shop-samples';
import { rupees } from '../account/format';
import { PUBLIC_SETTING_DEFAULTS } from '../public-settings';
import { SAMPLE_NEXT_DAY_CITY } from '../site';
import { VARIANT_ID, type Place } from './buy-box';
import type { Fetch } from './catalogue';

/** D22's shipped cap, only while core-api's answer is missing; the setting decides (R2-72). */
const DEFAULT_MAX = PUBLIC_SETTING_DEFAULTS.samplesPerOrder;
export { SAMPLE_NEXT_DAY_CITY };
const SAMPLES_TTL_SECONDS = 60;

const Sample = z.object({
  offerId: z.string(),
  sellerOrgId: z.string(),
  sellerName: z.string(),
  /** Per sample, excluding GST. */
  pricePaise: z.string(),
  gstRateBps: z.number().int().nullable(),
  /** Per sample with GST, as checkout prices it; null without a GST rate. */
  priceWithGstPaise: z.string().regex(/^\d+$/).nullable(),
  nextDay: z.boolean(),
});
export type Sample = z.infer<typeof Sample>;

const Answer = z.object({
  variantId: z.string(),
  maxPerOrder: z.number().int(),
  samples: z.array(Sample),
});

/** The samples sellers offer of a variant for the visitor's city, cheapest first; none on failure. */
export async function samplesFor(
  coreApiUrl: string,
  variantId: string,
  place: Pick<Place, 'city'>,
  fetchImpl: Fetch = fetch,
  forwardedFor?: string,
): Promise<{ max: number; samples: Sample[] }> {
  const none = { max: DEFAULT_MAX, samples: [] };
  if (!VARIANT_ID.test(variantId)) return none;
  const url = new URL(`/v1/commerce/variants/${variantId}/samples`, coreApiUrl);
  url.searchParams.set('city', place.city);
  try {
    const res = await fetchImpl(url.toString(), {
      next: { revalidate: SAMPLES_TTL_SECONDS },
      ...(forwardedFor ? { headers: { 'x-forwarded-for': forwardedFor } } : {}),
    });
    if (!res.ok) return none;
    const parsed = Answer.safeParse(await res.json());
    return parsed.success ? { max: parsed.data.maxPerOrder, samples: parsed.data.samples } : none;
  } catch {
    return none;
  }
}

/** One sample's price with GST as Commerce answers it, or null when it cannot be priced online. */
export const samplePricePaise = (sample: Pick<Sample, 'priceWithGstPaise'>): bigint | null =>
  sample.priceWithGstPaise === null ? null : BigInt(sample.priceWithGstPaise);

/**
 * "Delivered free, the next working day" in a next-day city (R2-75: the setting) where the seller
 * can (S3, S4).
 */
export function sampleDeliveryText(
  sample: Pick<Sample, 'nextDay'>,
  city: string,
  locale: Locale,
  nextDayCities: readonly string[] = [SAMPLE_NEXT_DAY_CITY],
): string {
  return translator(
    locale,
    libShopSamples,
  )(sample.nextDay && hasCity(nextDayCities, city) ? 'nextDay' : 'withOrder');
}

/** The sample box as the cart and the product page show it. */
export interface SampleBox {
  count: number;
  max: number;
  full: boolean;
  text: string;
}

export function sampleBox(count: number, locale: Locale, max = DEFAULT_MAX): SampleBox {
  const t = translator(locale, libShopSamples);
  return {
    count,
    max,
    full: count >= max,
    text: count >= max ? t('boxFull', { max }) : t('boxCount', { count, max }),
  };
}

/** The client's half of the cap (S2): one more fits, or this variant is in the box already. */
export const canAddSample = (box: Pick<SampleBox, 'count' | 'max'>, alreadyInBox: boolean) =>
  alreadyInBox || box.count < box.max;

/**
 * The words for what a sample form comes back with (`?sample=` on the product page, `?cart=` on
 * the cart), or null for a code we did not write; `max` is the box's cap in force.
 */
export function sampleNotice(
  code: string | undefined,
  locale: Locale,
  max = DEFAULT_MAX,
): string | null {
  return hasKey(libShopSampleNotices, code)
    ? translator(locale, libShopSampleNotices)(code, { max })
    : null;
}

/** A sample line's fee as the order page tells it (samples.md S5–S9). */
export interface SampleRefundFacts {
  status:
    'waiting' | 'due' | 'requested' | 'refunded' | 'expired' | 'not_qualifying' | 'not_refundable';
  amountPaise: string;
  /** What comes back once due: the fee, or less under the product order's cap (S7, S8). */
  refundPaise?: string | null;
  closedReason?: 'over_cap' | 'seller_member' | 'nothing_left' | null;
  windowEndsAt: string;
  expectedBy: string | null;
  refundedAt: string | null;
}

/**
 * Whether the cap took part of the fee (S8): then the fee reads "₹236 of the ₹354 sample fee"
 * rather than "₹354 sample fee", and a note says why.
 */
const isCapped = (refund: SampleRefundFacts): boolean =>
  Boolean(refund.refundPaise) && BigInt(refund.refundPaise!) < BigInt(refund.amountPaise);

export function sampleRefundText(
  refund: SampleRefundFacts,
  day: (at: string) => string,
  locale: Locale,
): string {
  const t = translator(locale, libShopSamples);
  const fee = rupees(refund.amountPaise);
  const capped = isCapped(refund);
  const amount = {
    capped: capped ? 'yes' : 'no',
    fee,
    refund: capped ? rupees(refund.refundPaise!) : '',
  };
  const withNote = (text: string) => (capped ? `${text} ${t('cappedNote')}` : text);
  switch (refund.status) {
    case 'waiting':
      return t('waiting', { date: day(refund.windowEndsAt), fee });
    case 'due':
      // Not asked of Payments yet: it may still find nothing left to refund (S7).
      return withNote(t('due', amount));
    case 'requested':
      return withNote(
        refund.expectedBy
          ? t('requestedBy', { ...amount, date: day(refund.expectedBy) })
          : t('requested', amount),
      );
    case 'refunded':
      return withNote(
        refund.refundedAt
          ? t('refundedOn', { ...amount, date: day(refund.refundedAt) })
          : t('refunded', amount),
      );
    case 'expired':
      return t('expired');
    case 'not_qualifying':
      return refund.closedReason === 'seller_member'
        ? t('sellerMember', { fee })
        : t('notQualifying', { fee });
    case 'not_refundable':
      return t('notRefundable');
  }
}
