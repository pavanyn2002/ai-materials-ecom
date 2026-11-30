// Small rules the public pages share (public-site.md §4, §9 Q1, Q2): the launch city, the
// services a form offers, which page `/<city>/<slug>` is, and reading a page's query.
import { contentPath } from '@platform/contracts/content';

/**
 * Where {Brand} works first, as shipped; pages without a city of their own price and book in the
 * home city setting (Q2; R2-75: `siteCities().home`), this when core-api cannot answer.
 */
// i18n-ignore: city name (data)
export const LAUNCH_CITY = 'Bengaluru';

/**
 * The launch city, where a seller that can delivers samples the next working day, as shipped
 * (samples.md S4); `commerce.samples.next_day_cities` decides (R2-75), this when core-api cannot.
 */
// i18n-ignore: city name (data)
export const SAMPLE_NEXT_DAY_CITY = 'Bengaluru';

export type Search = Record<string, string | string[] | undefined>;

/** One value of a query parameter (the first, when it is repeated). */
export function param(search: Search, name: string): string | undefined {
  const value = search[name];
  return Array.isArray(value) ? value[0] : value;
}

/**
 * The city a lead form sends (§3: only when the page knows it): the one the visitor chose and the
 * page shows, never the launch-city fallback, so the CRM does not route a lead by a guess.
 */
export function leadCity(search: Search, shown: string): string | undefined {
  return param(search, 'city') === shown ? shown : undefined;
}

/** The services a form offers, from the published service pages: one per code, by name. */
export function serviceOptions(pages: readonly { serviceCode: string; title: string }[]) {
  const byCode = new Map<string, string>();
  for (const page of pages)
    if (!byCode.has(page.serviceCode)) byCode.set(page.serviceCode, page.title);
  return [...byCode]
    .map(([code, name]) => ({ code, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** A service set in a city: "Tiling in Bengaluru" lives at `/bengaluru/tiling`. */
export const cityServicePath = (citySlug: string, serviceSlug: string) =>
  `${contentPath.city(citySlug)}/${serviceSlug}`;

interface Owned {
  city: { id: number } | number;
}

export type PlaceChoice<L, S> =
  { kind: 'locality'; locality: L } | { kind: 'service'; page: S } | { kind: 'none' };

/**
 * Q1: `/<city>/<slug>` is the city's locality with that slug if there is one, else the service
 * page with that slug set in the city, else nothing. A locality of another city is not this one.
 */
export function choosePlace<L extends Owned, S>(
  cityId: number,
  locality: L | null,
  servicePage: S | null,
): PlaceChoice<L, S> {
  const owner = locality
    ? typeof locality.city === 'object'
      ? locality.city.id
      : locality.city
    : null;
  if (locality && owner === cityId) return { kind: 'locality', locality };
  if (servicePage) return { kind: 'service', page: servicePage };
  return { kind: 'none' };
}
