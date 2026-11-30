// The brand an app shows (docs/design/configuration.md §6, R2-75): `GET /v1/settings/public` from a
// server component, revalidated every 60 seconds as core-api's Cache-Control says, laid over the
// shipped brand. When core-api cannot answer in time, or answers something unusable, the shipped
// brand stands in, so no page breaks or waits on it.
import { brandWith } from './settings';
import type { BrandConfig } from './schema';

/** §4: the apps revalidate every 60 seconds. */
export const BRAND_TTL_SECONDS = 60;

/** The part of `fetch` this needs; Next's `next.revalidate` rides along. */
export type BrandFetch = (
  url: string,
  init: { next: { revalidate: number }; signal?: unknown },
) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

const valuesOf = (body: unknown): Record<string, unknown> => {
  const values = (body as { values?: unknown } | null)?.values;
  return values && typeof values === 'object' && !Array.isArray(values)
    ? (values as Record<string, unknown>)
    : {};
};

/**
 * The public settings' values, or none when core-api cannot answer in time (callers then use their
 * shipped values). `signal` bounds the wait (an `AbortSignal.timeout`).
 */
export async function fetchPublicValues(
  coreApiUrl: string | undefined,
  fetchImpl: BrandFetch,
  signal?: unknown,
): Promise<Record<string, unknown>> {
  if (!coreApiUrl) return {};
  try {
    const res = await fetchImpl(`${coreApiUrl.replace(/\/+$/, '')}/v1/settings/public`, {
      next: { revalidate: BRAND_TTL_SECONDS },
      ...(signal ? { signal } : {}),
    });
    return res.ok ? valuesOf(await res.json()) : {};
  } catch {
    // Unreachable, too slow or not JSON.
    return {};
  }
}

/** The brand in force: the shipped `base` with each public brand value that fits its field. */
export async function fetchBrand(
  base: BrandConfig,
  coreApiUrl: string | undefined,
  fetchImpl: BrandFetch,
  signal?: unknown,
): Promise<BrandConfig> {
  const values = await fetchPublicValues(coreApiUrl, fetchImpl, signal);
  return Object.keys(values).length === 0 ? base : brandWith(base, values);
}

/** Whether two brands have the same site colours (an app then needs no runtime theme). */
export const sameColours = (a: BrandConfig, b: BrandConfig): boolean =>
  a.theme.paper === b.theme.paper &&
  a.theme.surface === b.theme.surface &&
  (Object.keys(a.theme.colors) as (keyof BrandConfig['theme']['colors'])[]).every(
    (name) => a.theme.colors[name] === b.theme.colors[name],
  );
