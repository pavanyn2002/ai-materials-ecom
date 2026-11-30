// The cities the site starts from (docs/design/configuration.md §10 S4, R2-75), once per request:
// read with the other public settings in `public-settings.ts` (one answer, one reading), the
// shipped ones when core-api cannot answer.
import { cache } from 'react';
import { env } from './config';
import { fetchRegistry } from './city-registry';
import { siteCitiesOf, type SiteCities } from './public-settings';

export type { SiteCities };

/** The cities in force, read once per request. */
export const siteCities = cache((): Promise<SiteCities> => siteCitiesOf(env().CORE_API_URL));

/** The city registry (cities.md §4.4), read once per request; null when core-api cannot answer. */
export const registryCities = cache(() => fetchRegistry(env().CORE_API_URL));
