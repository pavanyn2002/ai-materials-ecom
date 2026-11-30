// The settings Seller Hub states (docs/design/configuration.md §4, §10 S3): read from
// `GET /v1/settings/public` and revalidated every 60 seconds, so a change in the Settings console
// reaches sellers without a release. When core-api cannot answer in time, or answers a value that
// is not one, the registry's shipped default stands in (C6). Pure but for the read: unit-tested.
import { readEdition, type EditionView } from '@platform/kernel';
import { z } from 'zod';

/** §4: the apps revalidate every 60 seconds. */
const TTL_SECONDS = 60;
/** A page waits this long for the values before the defaults stand in. */
const TIMEOUT_MS = 1_500;

export interface HubSettings {
  /** `commerce.orders.accept_within_hours`: a paid order is accepted within this (M4). */
  acceptHours: number;
  /** `commerce.release.after_delivery_days`: an order is paid out this long after delivery. */
  releaseDays: number;
  /** `commerce.samples.max_price_paise`: the most a sample may cost before GST (samples.md Q4). */
  sampleMaxPaise: number;
  /** `network.kyc.turnaround_working_days`: an application is decided within this. */
  kycWorkingDays: number;
  /** `catalogue.proposals.max_photos`: the most photos a proposal takes; may be none. */
  proposalPhotos: number;
}

/** The registry's shipped defaults (core-api's `settings.ts` files), used only as a fallback. */
export const HUB_SETTING_DEFAULTS: HubSettings = {
  acceptHours: 24,
  releaseDays: 7,
  sampleMaxPaise: 500_000,
  kycWorkingDays: 2,
  proposalPhotos: 8,
};

const KEYS: Record<keyof HubSettings, string> = {
  acceptHours: 'commerce.orders.accept_within_hours',
  releaseDays: 'commerce.release.after_delivery_days',
  sampleMaxPaise: 'commerce.samples.max_price_paise',
  kycWorkingDays: 'network.kyc.turnaround_working_days',
  proposalPhotos: 'catalogue.proposals.max_photos',
};

const Positive = z.number().int().positive();
/** A count that may be none. */
const Count = z.number().int().nonnegative();
const Answer = z.object({ values: z.record(z.string(), z.unknown()) });

type Fetch = (input: string, init: RequestInit & { next?: unknown }) => Promise<Response>;

const SectionLabel = z.string().trim().min(1).max(40);

/**
 * `tax.tds.ecommerce.section_label` in force (TC-02: the Income-tax Act 2025's s.393 from 1 April
 * 2026), how a seller's payout names its TDS; null when core-api cannot answer or answers no label,
 * so the line says plain "TDS deducted" rather than a section kept here.
 */
export async function tdsSectionFrom(
  coreApiUrl: string,
  fetchImpl: Fetch = fetch,
): Promise<string | null> {
  try {
    const res = await fetchImpl(new URL('/v1/settings/public', coreApiUrl).toString(), {
      next: { revalidate: TTL_SECONDS },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const parsed = res.ok ? Answer.safeParse(await res.json()) : null;
    const label = SectionLabel.safeParse(
      parsed?.success ? parsed.data.values['tax.tds.ecommerce.section_label'] : undefined,
    );
    return label.success ? label.data : null;
  } catch {
    return null;
  }
}

/**
 * The edition (editions.md §4.4, FE-03) from the public settings' `platform`: Seller Hub runs only
 * where Materials does, and its project orders only in Combined. Unreadable: Combined.
 */
export const editionFromSettings = (
  coreApiUrl: string,
  fetchImpl: Fetch = fetch,
): Promise<EditionView> => readEdition(coreApiUrl, fetchImpl, TTL_SECONDS);

/** Each value in force, or its shipped default when it is missing, odd or unreadable. */
export async function hubSettingsFrom(
  coreApiUrl: string,
  fetchImpl: Fetch = fetch,
): Promise<HubSettings> {
  let values: Record<string, unknown> = {};
  try {
    const res = await fetchImpl(new URL('/v1/settings/public', coreApiUrl).toString(), {
      next: { revalidate: TTL_SECONDS },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const parsed = res.ok ? Answer.safeParse(await res.json()) : null;
    if (parsed?.success) values = parsed.data.values;
  } catch {
    // Unreachable or too slow: the defaults.
  }
  return Object.fromEntries(
    (Object.keys(KEYS) as (keyof HubSettings)[]).map((name) => {
      const value = (name === 'proposalPhotos' ? Count : Positive).safeParse(values[KEYS[name]]);
      return [name, value.success ? value.data : HUB_SETTING_DEFAULTS[name]];
    }),
  ) as unknown as HubSettings;
}
