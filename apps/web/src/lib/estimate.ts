// Estimators (public-site.md §3, W2; packages.md §4): a package's price for a quantity in a city,
// always Catalogue's own preview, never worked out here. The total comes first in words; the lines
// and GST are there on demand.
import { findCity } from '@platform/contracts/cities';
import { z } from 'zod';
import { hasKey, translator, type Locale } from '../i18n/catalogue';
import { libEstimate } from '../i18n/messages/lib-estimate';
import { libEstimateErrors } from '../i18n/messages/lib-estimate-errors';
import { rupees } from './account/format';
import { isCountUnit, quantityLabel, unitLabel } from './catalogue';
import { LAUNCH_CITY } from './site';

/** Package lists change when Ops publish; five minutes old is fine for a price list. */
export const PACKAGES_TTL_SECONDS = 300;

type Fetch = (input: string, init?: RequestInit & { next?: unknown }) => Promise<Response>;

const Offer = z.object({
  slug: z.string(),
  serviceCode: z.string(),
  name: z.string(),
  summary: z.string(),
  tier: z.string().nullable(),
  kind: z.enum(['measured', 'fixed']),
  unit: z.string(),
  minQuantity: z.string(),
  maxQuantity: z.string(),
  jobMinutes: z.number().int().nullable(),
  perUnitPaise: z.string(),
  fromTotalPaise: z.string(),
});
export type Offer = z.infer<typeof Offer>;

const Preview = z.object({
  packageName: z.string(),
  city: z.string(),
  quantity: z.string(),
  unit: z.string(),
  lines: z.array(
    z.object({
      name: z.string().nullable(),
      unit: z.string().nullable(),
      quantity: z.string(),
      ratePaise: z.string(),
      amountPaise: z.string(),
    }),
  ),
  sacRateBps: z.number(),
  totals: z.object({ taxablePaise: z.string(), gstPaise: z.string(), totalPaise: z.string() }),
});
export type Preview = z.infer<typeof Preview>;

/** Packages offered in the city (K3), optionally for one service or quick jobs only. */
export async function offeredPackages(
  coreApiUrl: string,
  city: string,
  filter: { service?: string; quickJobs?: boolean } = {},
  fetchImpl: Fetch = fetch,
): Promise<Offer[] | null> {
  const url = new URL('/v1/packages', coreApiUrl);
  url.searchParams.set('city', city);
  if (filter.service) url.searchParams.set('service', filter.service);
  if (filter.quickJobs) url.searchParams.set('quickJobs', 'true');
  try {
    const res = await fetchImpl(url.toString(), {
      next: { tags: ['catalogue:packages'], revalidate: PACKAGES_TTL_SECONDS },
    });
    if (!res.ok) return null;
    const parsed = z.object({ packages: z.array(Offer) }).safeParse(await res.json());
    return parsed.success ? parsed.data.packages : null;
  } catch {
    // The page still renders; the estimator says prices are unavailable (§7).
    return null;
  }
}

export type PreviewResult = { ok: true; preview: Preview } | { ok: false; error: string };

/**
 * Catalogue's price for this quantity, or the code of why there is none. `forwardedFor` is the
 * visitor's address, so the public rate limit counts the visitor (R1-52).
 */
export async function pricePreview(
  coreApiUrl: string,
  slug: string,
  city: string,
  quantity: string,
  fetchImpl: Fetch = fetch,
  forwardedFor?: string,
): Promise<PreviewResult> {
  const url = new URL(`/v1/packages/${encodeURIComponent(slug)}/price`, coreApiUrl);
  url.searchParams.set('city', city);
  url.searchParams.set('quantity', quantity);
  try {
    const res = await fetchImpl(url.toString(), {
      cache: 'no-store',
      ...(forwardedFor ? { headers: { 'x-forwarded-for': forwardedFor } } : {}),
    });
    const body = (await res.json().catch(() => ({}))) as {
      price?: unknown;
      error?: { code?: string };
    };
    if (!res.ok) return { ok: false, error: body.error?.code ?? 'UNAVAILABLE' };
    const parsed = Preview.safeParse(body.price);
    return parsed.success
      ? { ok: true, preview: parsed.data }
      : { ok: false, error: 'UNAVAILABLE' };
  } catch {
    return { ok: false, error: 'UNAVAILABLE' };
  }
}

/** Why there is no price, in words (W5: codes in, fixed words out); unknown codes read UNAVAILABLE. */
export const estimateError = (code: string, locale: Locale) =>
  translator(locale, libEstimateErrors)(hasKey(libEstimateErrors, code) ? code : 'UNAVAILABLE');

/** "1,000" sq ft; quantities keep their decimals. */
const quantityWords = (quantity: string) => {
  const [whole = '0', fraction] = quantity.split('.');
  const grouped = new Intl.NumberFormat('en-IN').format(BigInt(whole));
  return fraction ? `${grouped}.${fraction}` : grouped;
};

/** How much of the unit: "100 sq ft", "1 piece", "3 pieces" (a count agrees with its number). */
export const amountOf = (quantity: string, unit: string, locale: Locale) =>
  isCountUnit(unit)
    ? quantityLabel(quantity, unit, locale)
    : `${quantityWords(quantity)} ${unitLabel(unit, locale)}`;

/**
 * The package's price as the list shows it: a fixed job's total with GST; measured work per unit,
 * which Catalogue gives before GST, so it says so.
 */
export function priceLabel(offer: Offer, locale: Locale): string {
  return offer.kind === 'fixed'
    ? rupees(offer.fromTotalPaise)
    : translator(locale, libEstimate)('perUnit', {
        price: rupees(offer.perUnitPaise),
        unit: unitLabel(offer.unit, locale),
      });
}

/** A job's length in words: "2 hours", "90 minutes". */
export function duration(minutes: number, locale: Locale): string {
  const t = translator(locale, libEstimate);
  if (minutes < 60 || minutes % 60 !== 0) {
    return minutes > 60
      ? t('hoursMinutes', { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
      : t('minutes', { minutes });
  }
  return t('hours', { hours: minutes / 60 });
}

export interface EstimateRequest {
  offer: Offer;
  quantity: string;
}

const QUANTITY = /^\d{1,6}(\.\d{1,2})?$/;

/**
 * The package and quantity a visitor asked about. A fixed package is always its one quantity; a
 * measured one takes the visitor's, or its smallest when none is given. Null when the package is
 * not one offered here.
 */
export function estimateRequest(
  offers: readonly Offer[],
  slug: string | undefined,
  quantity: string | undefined,
): EstimateRequest | null {
  const offer = offers.find((o) => o.slug === slug);
  if (!offer) return null;
  if (offer.kind === 'fixed') return { offer, quantity: offer.minQuantity };
  const given = quantity?.trim().replace(/,/g, '');
  return { offer, quantity: given && QUANTITY.test(given) ? given : offer.minQuantity };
}

/** The answer, total first: "₹1,06,200 for 100 sq ft of floor tiling in Bengaluru". */
export function estimateSentence(preview: Preview, offer: Offer, locale: Locale): string {
  const t = translator(locale, libEstimate);
  const what =
    offer.kind === 'fixed'
      ? preview.packageName
      : t('amountOfPackage', {
          amount: amountOf(preview.quantity, preview.unit, locale),
          name: preview.packageName.toLowerCase(),
        });
  return t('sentence', { total: rupees(preview.totals.totalPaise), what, city: preview.city });
}

/** The GST line in words: "₹16,200 GST at 18%". */
export const gstLine = (preview: Preview, locale: Locale) =>
  translator(locale, libEstimate)('gstLine', {
    gst: rupees(preview.totals.gstPaise),
    rate: preview.sacRateBps / 100,
  });

/** The offers grouped by service, in the order Catalogue lists them. */
export function byService(offers: readonly Offer[]): [string, Offer[]][] {
  const groups = new Map<string, Offer[]>();
  for (const offer of offers)
    groups.set(offer.serviceCode, [...(groups.get(offer.serviceCode) ?? []), offer]);
  return [...groups];
}

/** The city to price in: the one asked for if served, else the home city, else the first (Q2). */
export function estimateCity(
  asked: string | undefined,
  served: readonly string[],
  home: string = LAUNCH_CITY,
): string {
  return findCity(served, asked) ?? findCity(served, home) ?? served[0] ?? home;
}
