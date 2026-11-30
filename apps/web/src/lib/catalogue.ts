// Catalogue facts a content page shows live (docs/design/content.md §1): a service's work items
// come from Catalogue, never from the CMS. Cached for an hour like content.
import { z } from 'zod';
import { hasKey, translator, type Locale } from '../i18n/catalogue';
import { libCatalogue } from '../i18n/messages/lib-catalogue';
import { CONTENT_TTL_SECONDS } from './cms';

const Services = z.object({
  services: z.array(
    z.object({
      code: z.string(),
      name: z.string(),
      workItems: z.array(z.object({ id: z.string(), name: z.string(), unit: z.string() })),
    }),
  ),
});
export type CatalogueService = z.infer<typeof Services>['services'][number];

type Fetch = (input: string, init: RequestInit & { next?: unknown }) => Promise<Response>;

/** The active service with this code, or null when Catalogue has none or cannot answer. */
export async function catalogueService(
  coreApiUrl: string,
  code: string,
  fetchImpl: Fetch = fetch,
): Promise<CatalogueService | null> {
  try {
    const res = await fetchImpl(new URL('/v1/catalogue/services', coreApiUrl).toString(), {
      next: { tags: ['catalogue:services'], revalidate: CONTENT_TTL_SECONDS },
    });
    if (!res.ok) return null;
    const parsed = Services.safeParse(await res.json());
    return parsed.success ? (parsed.data.services.find((s) => s.code === code) ?? null) : null;
  } catch {
    // The page still renders its editorial content without the live list.
    return null;
  }
}

const RUPEES = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

/** Rupees in Indian grouping: ₹1,05,600. */
export const rupees = (amount: number) => RUPEES.format(amount);

/** A unit a price is per, in words ("sq ft", "piece"), or Catalogue's code when we have none. */
export const unitLabel = (unit: string, locale: Locale) =>
  hasKey(libCatalogue, unit) ? translator(locale, libCatalogue)(unit) : unit;

/** Whether a unit is counted ("piece", "visit"), so its word agrees with the number. */
export const isCountUnit = (unit: string): boolean => hasKey(libCatalogue, `qty_${unit}`);

/** A quantity of a unit in words: "1 piece", "2 pieces", "150 sq ft"; an unknown unit as given. */
export function quantityLabel(quantity: string | number, unit: string, locale: Locale): string {
  const n = Number(quantity);
  const key = `qty_${unit}`;
  if (Number.isFinite(n) && hasKey(libCatalogue, key)) {
    return translator(locale, libCatalogue)(key, { n });
  }
  return `${quantity} ${unitLabel(unit, locale)}`;
}
