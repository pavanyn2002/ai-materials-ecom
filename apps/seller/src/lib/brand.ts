// The brand Seller Hub shows (docs/design/configuration.md §6, R2-75): the names, words, contacts, legal
// entity and colours a deployment set in the Settings console, read once per request from
// core-api's public settings (60-second revalidation; the shipped brand when core-api cannot answer
// in time). The reading and the theme live in @brand/config and @brand/tokens; this is the glue.
import { brand as shipped, fetchBrand, type BrandConfig } from '@brand/config';
import { themeCssFor } from '@brand/tokens';
import { cache } from 'react';

/** A page waits this long for the brand before the shipped one stands in. */
const BRAND_TIMEOUT_MS = 1_500;

/** The brand in force, read once per request. */
export const runtimeBrand = cache((): Promise<BrandConfig> =>
  fetchBrand(
    shipped,
    process.env.CORE_API_URL,
    (url, init) => fetch(url, init as RequestInit),
    AbortSignal.timeout(BRAND_TIMEOUT_MS),
  ),
);

/** The colours a deployment set, as CSS for the root layout; null while they are the shipped ones. */
export const themeCss = themeCssFor;
