// The city registry as the site reads it (docs/design/cities.md §4.4): core-api's `GET /v1/cities`,
// revalidated every 60 seconds as its Cache-Control says. The registry decides which cities the
// site serves and generates a page for each; a CMS city page of the same slug only adds its intro
// and localities. When core-api cannot answer in time, the CMS's cities stand in (null here).
import { CITY_STATUSES, stateName, type CityStatus } from '@platform/contracts/cities';
import { z } from 'zod';
import { translator, type Locale } from '../i18n/catalogue';
import { libCityRegistry } from '../i18n/messages/lib-city-registry';
import type { Fetch } from './fetch';
import type { City } from './types';

const REGISTRY_TTL_SECONDS = 60;
const REGISTRY_TIMEOUT_MS = 1_500;

const RegistryCity = z.object({
  slug: z.string(),
  name: z.string(),
  stateCode: z.string(),
  status: z.enum(CITY_STATUSES),
  pincodePrefixes: z.array(z.string()),
});
export type RegistryCity = z.infer<typeof RegistryCity>;

/** The registry's cities, by name; null when core-api cannot answer (the CMS stands in). */
export async function fetchRegistry(
  coreApiUrl: string,
  fetchImpl: Fetch = fetch,
): Promise<RegistryCity[] | null> {
  try {
    const res = await fetchImpl(new URL('/v1/cities', coreApiUrl).toString(), {
      next: { revalidate: REGISTRY_TTL_SECONDS },
      signal: AbortSignal.timeout(REGISTRY_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const parsed = z.object({ cities: z.array(RegistryCity) }).safeParse(await res.json());
    return parsed.success ? parsed.data.cities : null;
  } catch {
    return null;
  }
}

/** The cities that take work (C4), by name, for the estimator, the buy box and quick jobs. */
export const liveNames = (cities: readonly RegistryCity[]): string[] =>
  cities
    .filter((c) => c.status === 'live')
    .map((c) => c.name)
    .sort((a, b) => a.localeCompare(b));

/** The chooser's two lists: where the platform works now (paused too, said so) and soon. */
export function chooserGroups(cities: readonly RegistryCity[]) {
  const byName = (a: RegistryCity, b: RegistryCity) => a.name.localeCompare(b.name);
  return {
    working: cities.filter((c) => c.status !== 'planned').sort(byName),
    soon: cities.filter((c) => c.status === 'planned').sort(byName),
  };
}

/** What a city page says it is (cities.md C4). */
export const statusEyebrow = (status: CityStatus, locale: Locale): string =>
  translator(locale, libCityRegistry)(status);

/**
 * The page's city: the registry's facts over the CMS page of the same slug, whose id (for its
 * localities), intro and SEO fields it keeps. A city only the registry knows gets id -1: no CMS
 * locality belongs to it.
 */
export function cityPageOf(registry: RegistryCity, doc: City | null): City {
  const now = new Date(0).toISOString();
  return {
    ...(doc ?? { id: -1, createdAt: now, updatedAt: now }),
    slug: registry.slug,
    name: registry.name,
    state: stateName(registry.stateCode),
    served: registry.status === 'live',
    status: registry.status,
  };
}

/** The cities the sitemap lists: every registry city not planned, then CMS-only cities. */
export function sitemapCities(
  registry: readonly RegistryCity[] | null,
  docs: readonly City[],
): City[] {
  if (!registry) return [...docs];
  const known = new Set(registry.map((c) => c.slug));
  return [
    ...registry
      .filter((c) => c.status !== 'planned')
      .map((c) => cityPageOf(c, docs.find((d) => d.slug === c.slug) ?? null)),
    ...docs.filter((d) => !known.has(d.slug)),
  ];
}
