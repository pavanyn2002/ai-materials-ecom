// Supply-chain roles in Seller Hub (docs/design/supply-chain.md): a brand's claim, restricted
// lines and authorisations of distributors and dealers per state; a distributor's B2B price lists
// per dealer tier. The forms' readers (states, percentages, product pages) and the words for
// statuses and roles. Pure: unit-tested; core-api checks everything again.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { gstStateList, PLACE_KINDS } from '@platform/contracts/gst-states';
import type { Tone } from './orders';

type Ok<
  P extends keyof CoreApiPaths,
  M extends 'get' | 'post' | 'put',
> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type BrandView = Ok<'/v1/orgs/{orgId}/brands', 'get'>['brands'][number];
export type AuthorisationView = Ok<
  '/v1/orgs/{orgId}/brands/{brandId}/authorisations',
  'get'
>['authorisations'][number];
export type HeldView = Ok<
  '/v1/orgs/{orgId}/supply/authorisations',
  'get'
>['authorisations'][number];
export type ServedDealerView = Ok<'/v1/orgs/{orgId}/supply/dealers', 'get'>['dealers'][number];
export type B2bListView = Ok<'/v1/orgs/{orgId}/b2b-price-lists', 'get'>['lists'][number];

const STATES = gstStateList();

/** A GST state code as people say it: "KA (29)". */
export const stateName = (code: string) => {
  const letters = STATES.find(code)?.addressCode;
  return letters ? `${letters} (${code})` : code;
};

export type StatesRead = { ok: true; codes: string[] } | { ok: false; error: 'states_invalid' };

/**
 * "KA, TN" or "29 33": the GST state codes, sorted, each once; refused when any is unknown or
 * retired in the GST state list (adaptability.md §4.1). A two-digit code the shipped list does not
 * know yet passes: core-api checks it against the list in force.
 */
export function statesFrom(text: unknown): StatesRead {
  const parts = String(text ?? '')
    .split(/[\s,;]+/)
    .map((p) => p.trim().toUpperCase())
    .filter(Boolean);
  if (parts.length === 0) return { ok: false, error: 'states_invalid' };
  const codes = new Set<string>();
  for (const part of parts) {
    const known = STATES.find(part);
    const fresh = !known && /^\d{2}$/.test(part);
    const code = fresh ? part : known && STATES.inUse(part, PLACE_KINDS) ? known.code : undefined;
    if (!code) return { ok: false, error: 'states_invalid' };
    codes.add(code);
  }
  return { ok: true, codes: [...codes].sort() };
}

/** "12.5" or "12.5%" as basis points (1250); null when blank; undefined when not 0 to 100. */
export function bpsFrom(text: unknown): number | null | undefined {
  const value = String(text ?? '')
    .trim()
    .replace(/%$/, '')
    .trim();
  if (value === '') return null;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(value)) return undefined;
  const bps = Math.round(Number(value) * 100);
  return bps <= 10_000 ? bps : undefined;
}

/** Basis points in words: 1250 is "12.5%". */
export const percent = (bps: number) => `${Number((bps / 100).toFixed(2))}%`;

/** A product's page address or its slug, as the slug. */
export function slugFrom(text: string): string | null {
  const value = text.trim();
  const path = /^https?:\/\//.test(value) ? safePath(value) : value;
  const slug = path?.replace(/^\/?products\//, '').replace(/[/?#].*$/, '');
  return slug && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ? slug : null;
}

const safePath = (url: string) => {
  try {
    return new URL(url).pathname;
  } catch {
    return null;
  }
};

export type ProductLinesRead =
  | { ok: true; lines: { slug: string; bps: number | null }[] }
  | { ok: false; error: 'products_invalid'; lines: number[] };

/**
 * The textarea's products, one per line: a page address or slug, and for a price list a
 * percentage after a comma ("grey-floor-tile, 20"). Blank lines are skipped; a product given twice
 * keeps its first line.
 */
export function productLinesFrom(text: unknown, withPercent: boolean): ProductLinesRead {
  const lines: { slug: string; bps: number | null }[] = [];
  const bad: number[] = [];
  const seen = new Set<string>();
  String(text ?? '')
    .split(/\r?\n/)
    .forEach((raw, i) => {
      const line = raw.trim();
      if (line === '') return;
      const [page = '', share = ''] = line.split(',');
      const slug = slugFrom(page);
      const bps = withPercent ? bpsFrom(share) : null;
      if (!slug || (withPercent && (bps === undefined || bps === null))) {
        bad.push(i + 1);
        return;
      }
      if (seen.has(slug)) return;
      seen.add(slug);
      lines.push({ slug, bps: bps ?? null });
    });
  if (bad.length > 0) return { ok: false, error: 'products_invalid', lines: bad };
  return { ok: true, lines };
}

/** A dealer tier as typed: "Gold" becomes "gold"; null when it is not a tier name. */
export function tierFrom(text: unknown): string | null {
  const tier = String(text ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');
  return /^[a-z][a-z0-9_]{1,31}$/.test(tier) ? tier : null;
}

/** A tier in words: "gold_plus" is "Gold plus". */
export const tierName = (tier: string) => {
  const words = tier.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export const BRAND_STATUS: Record<BrandView['status'], { label: string; tone: Tone }> = {
  pending: { label: 'Waiting for Ops to verify', tone: 'waiting' },
  verified: { label: 'Verified', tone: 'done' },
  rejected: { label: 'Not verified', tone: 'problem' },
  revoked: { label: 'Revoked by Ops', tone: 'problem' },
};

export const ROLE: Record<HeldView['role'], string> = {
  distributor: 'Distributor',
  dealer: 'Dealer',
};

/** The rows of the price-list textarea for a saved list: "slug, 20". */
export const listLines = (list: B2bListView | undefined) =>
  (list?.products ?? [])
    .filter((p) => p.slug)
    .map((p) => `${p.slug}, ${Number((p.discountBps / 100).toFixed(2))}`)
    .join('\n');

/**
 * The tiers a distributor prices for a brand: its dealers' tiers and the lists it already keeps,
 * each once, in order.
 */
export function tiersFor(
  brandId: string,
  dealers: readonly ServedDealerView[],
  lists: readonly B2bListView[],
): string[] {
  const tiers = new Set<string>();
  for (const d of dealers) if (d.brandId === brandId && d.tier) tiers.add(d.tier);
  for (const l of lists) if (l.brandId === brandId) tiers.add(l.tier);
  return [...tiers].sort();
}
