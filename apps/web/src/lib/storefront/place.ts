// Where the visitor wants things delivered (docs/design/storefront.md §2, §9 Q9) and the promise
// for it (logistics.md §4): a city and PIN code kept in one first-party cookie, and Logistics'
// indicative date and freight for the buy box's offer, confirmed at checkout (SF1).
import { findCity } from '@platform/contracts/cities';
import { z } from 'zod';
import { translator, type Locale } from '../../i18n/catalogue';
import { libShopPlace } from '../../i18n/messages/lib-shop-place';
import { calendarDay, rupees } from '../account/format';
import type { Fetch } from '../fetch';

/** Where the visitor buys: their city, and their PIN code once given (storefront.md §9 Q9). */
export interface Place {
  city: string;
  pincode: string | null;
}

export const PLACE_COOKIE = 'web_place';
export const PLACE_DAYS = 30;
/** An Indian PIN code: six digits, not starting with 0. */
export const PINCODE = /^[1-9]\d{5}$/;

/** The cookie's value: `<city>|<pincode>` (the PIN code may be empty). */
export const encodePlace = (place: Place) => `${place.city}|${place.pincode ?? ''}`;

/**
 * The visitor's place from the cookie, if it names a served city; else the default city with no
 * PIN code. A tampered value reads as nothing.
 */
export function decodePlace(
  value: string | undefined,
  cities: readonly string[],
  fallback: string,
): Place {
  const [city = '', pincode = ''] = (value ?? '').split('|');
  return {
    city: findCity(cities, city) ?? fallback,
    pincode: PINCODE.test(pincode) ? pincode : null,
  };
}

/** The place a form asks for, or null with what was wrong. */
export function placeFrom(
  form: { city?: unknown; pincode?: unknown },
  cities: readonly string[],
): { ok: true; place: Place } | { ok: false; error: 'place_city' | 'place_pincode' } {
  const city = findCity(cities, String(form.city ?? ''));
  const pincode = String(form.pincode ?? '').replace(/\s+/g, '');
  if (city === undefined) return { ok: false, error: 'place_city' };
  if (pincode !== '' && !PINCODE.test(pincode)) return { ok: false, error: 'place_pincode' };
  return { ok: true, place: { city, pincode: pincode || null } };
}

const Quote = z.object({
  deliveryPincode: z.string(),
  serviceable: z.boolean(),
  freightTotalPaise: z.string(),
  consignments: z.array(
    z.object({
      sellerOrgId: z.string(),
      serviceable: z.boolean(),
      pickupDate: z.string().nullable(),
      promisedDate: z.string().nullable(),
      transitDays: z.number().nullable(),
      freightTotalPaise: z.string().nullable(),
    }),
  ),
});
export type Quote = z.infer<typeof Quote>;

export type QuoteAnswer = { ok: true; quote: Quote } | { ok: false; code: string };

/** Logistics' promise for one offer's goods to a PIN code (never cached); refusals as codes. */
export async function deliveryQuote(
  coreApiUrl: string,
  input: { pincode: string; sellerOrgId: string; variantId: string; quantity: number },
  fetchImpl: Fetch = fetch,
  forwardedFor?: string,
): Promise<QuoteAnswer> {
  try {
    const res = await fetchImpl(new URL('/v1/logistics/quote', coreApiUrl).toString(), {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'content-type': 'application/json',
        ...(forwardedFor ? { 'x-forwarded-for': forwardedFor } : {}),
      },
      body: JSON.stringify({
        deliveryPincode: input.pincode,
        items: [
          { sellerOrgId: input.sellerOrgId, variantId: input.variantId, quantity: input.quantity },
        ],
      }),
    });
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const code = z.object({ error: z.object({ code: z.string() }) }).safeParse(body);
      return { ok: false, code: code.success ? code.data.error.code : 'LOGISTICS_UNAVAILABLE' };
    }
    const parsed = Quote.safeParse(body);
    return parsed.success
      ? { ok: true, quote: parsed.data }
      : { ok: false, code: 'LOGISTICS_UNAVAILABLE' };
  } catch {
    return { ok: false, code: 'LOGISTICS_UNAVAILABLE' };
  }
}

export type DeliveryPromise =
  | { kind: 'promise'; date: string; freightPaise: bigint }
  | { kind: 'not_serviceable' }
  | { kind: 'at_checkout' };

/** What the page says about delivery for the quote (§7): a date, "not here", or "at checkout". */
export function promiseOf(answer: QuoteAnswer, sellerOrgId: string): DeliveryPromise {
  if (!answer.ok) {
    return answer.code === 'NOT_SERVICEABLE'
      ? { kind: 'not_serviceable' }
      : { kind: 'at_checkout' };
  }
  const consignment = answer.quote.consignments.find((c) => c.sellerOrgId === sellerOrgId);
  if (!consignment || !consignment.serviceable) return { kind: 'not_serviceable' };
  if (!consignment.promisedDate || consignment.freightTotalPaise === null) {
    return { kind: 'at_checkout' };
  }
  return {
    kind: 'promise',
    date: consignment.promisedDate,
    freightPaise: BigInt(consignment.freightTotalPaise),
  };
}

/** The promise in words for the buy box. */
export function promiseText(promise: DeliveryPromise, pincode: string, locale: Locale): string {
  const t = translator(locale, libShopPlace);
  switch (promise.kind) {
    case 'promise': {
      const date = calendarDay(promise.date);
      return promise.freightPaise === 0n
        ? t('promiseFree', { pincode, date })
        : t('promisePaid', { pincode, date, amount: rupees(promise.freightPaise) });
    }
    case 'not_serviceable':
      return t('notServiceable', { pincode });
    default:
      return t('atCheckout', { pincode });
  }
}
