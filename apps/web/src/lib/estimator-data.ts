// Server-side glue for the estimator (public-site.md §3): the served cities from the CMS, the
// city's packages and, when asked, Catalogue's preview. The rules live in estimate.ts.
import 'server-only';
import type { EstimatorProps } from '../components/estimator';
import { env } from './config';
import { cms } from './content';
import { estimateCity, estimateRequest, offeredPackages, pricePreview } from './estimate';
import { forwardedFor } from './forwarded';
import { registryCities, siteCities } from './cities';
import { liveNames } from './city-registry';
import { param, type Search } from './site';
import type { City } from './types';

/**
 * Served cities by name (cities.md §4.4): the registry's live cities; when core-api cannot answer
 * or none is live, the CMS's served cities; else the home city.
 */
export async function servedCities(): Promise<string[]> {
  const registry = await registryCities();
  const live = registry ? liveNames(registry) : [];
  if (live.length > 0) return live;
  const [cities, { home }] = await Promise.all([
    cms()
      .all<City>('cities')
      .catch(() => []),
    siteCities(),
  ]);
  const served = cities.filter((c) => c.served).map((c) => c.name);
  return served.length > 0 ? served.sort() : [home];
}

export async function loadEstimator(options: {
  path: string;
  search: Search;
  /** The page's own city (a city page); else the visitor chooses among the served ones. */
  city?: string;
  service?: string;
  serviceNames: ReadonlyMap<string, string>;
}): Promise<EstimatorProps> {
  const cities = options.city ? [options.city] : await servedCities();
  const city =
    options.city ?? estimateCity(param(options.search, 'city'), cities, (await siteCities()).home);
  const offers = await offeredPackages(env().CORE_API_URL, city, { service: options.service });
  const request = estimateRequest(
    offers ?? [],
    param(options.search, 'package'),
    param(options.search, 'quantity'),
  );
  const result = request
    ? await pricePreview(
        env().CORE_API_URL,
        request.offer.slug,
        city,
        request.quantity,
        fetch,
        await forwardedFor(),
      )
    : null;
  return {
    path: options.path,
    city,
    cities,
    offers,
    request,
    result,
    serviceNames: options.serviceNames,
  };
}
