// The public directory's rules (docs/design/public-directory.md §1, §3; TV-04): the enquiry's
// machine, which vendors serve a city (D3 of §10), the directory's order and minimum rating (D2,
// D3) and its pages. Pure.
import { normaliseContact, stateMachine } from '@platform/kernel';

export const ENQUIRY_STATUSES = ['new', 'contacted', 'converted', 'closed'] as const;
export type EnquiryStatus = (typeof ENQUIRY_STATUSES)[number];

/**
 * §3: a converted enquiry goes back to `contacted` only when its workspace is withdrawn (D7), or
 * closes then when the same number sent a newer one meanwhile (D5).
 */
export const ENQUIRY = stateMachine<EnquiryStatus>('directory enquiry', {
  new: ['contacted', 'converted', 'closed'],
  contacted: ['converted', 'closed'],
  converted: ['contacted', 'closed'],
  closed: [],
});

/** D5: the states an enquiry is open in (one per vendor and number). */
export const OPEN_ENQUIRY: readonly EnquiryStatus[] = ['new', 'contacted'];

export const isOpenEnquiry = (status: EnquiryStatus): boolean => OPEN_ENQUIRY.includes(status);

/** Every source a project or enquiry is tagged with (§1): how it came. */
export const SOURCES = ['directory', 'vendor_brought', 'operator'] as const;
export type Source = (typeof SOURCES)[number];

/** The most candidates one search reads (§10 D7). */
export const DIRECTORY_CANDIDATES_MAX = 2000;

/** The most pages a search goes to; past it the visitor narrows the filters. */
export const DIRECTORY_PAGES_MAX = 50;

/** §10 D3: a vendor serves a city when one of its pincodes is inside one of the city's prefixes. */
export const servesCity = (pincodes: readonly string[], prefixes: readonly string[]): boolean =>
  prefixes.length > 0 && pincodes.some((pin) => prefixes.some((prefix) => pin.startsWith(prefix)));

/** One vendor as the directory orders it. */
export interface Listed {
  slug: string;
  rating: { average: number | null; count: number };
  verifiedAt: Date | null;
}

/** D2: rated vendors only, at or above the minimum; no minimum, everyone. */
export const meetsRating = (listed: Pick<Listed, 'rating'>, minRating: number | null): boolean =>
  minRating === null || (listed.rating.average !== null && listed.rating.average >= minRating);

/**
 * D3: average rating (unrated last), then the number of reviews, then the longest verified (never
 * verified last), then the address: a total order, the same for every visitor.
 */
export function compareListed(a: Listed, b: Listed): number {
  const avg = (x: Listed) => x.rating.average ?? -1;
  if (avg(a) !== avg(b)) return avg(b) - avg(a);
  if (a.rating.count !== b.rating.count) return b.rating.count - a.rating.count;
  const since = (x: Listed) => x.verifiedAt?.getTime() ?? Number.MAX_SAFE_INTEGER;
  if (since(a) !== since(b)) return since(a) - since(b);
  return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
}

/** D2, D3: those meeting the minimum, in the directory's order. */
export const rankListed = <T extends Listed>(all: readonly T[], minRating: number | null): T[] =>
  all.filter((x) => meetsRating(x, minRating)).sort(compareListed);

/** One page (1-based) of `size`; a page past the end is empty. */
export function pageOf<T>(all: readonly T[], page: number, size: number): T[] {
  const from = (page - 1) * size;
  return all.slice(from, from + size);
}

/** D4: the phone as Ops see it: `+91•••••••345`; null when it is not a phone number. */
export function phoneHintOf(phone: string): string | null {
  const normalised = normaliseContact('phone', phone);
  if (!normalised) return null;
  return `${normalised.slice(0, 3)}${'•'.repeat(7)}${normalised.slice(-3)}`;
}

/** The phone the hash is taken of: E.164, the same for any spelling; null when not a number. */
export const phoneOf = (phone: string): string | null => normaliseContact('phone', phone);
