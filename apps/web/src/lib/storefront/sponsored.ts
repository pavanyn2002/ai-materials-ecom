// Sponsored results on the storefront (docs/design/sponsored-placement.md A1, §4, §5): read from
// Search fresh for every view (a click is charged once per impression, so a cached token would be
// another shopper's), never more than two, each labelled "Sponsored" where shown, and their clicks
// sent through the storefront's own route to core-api. Reading them never fails a page.
import { z } from 'zod';
import type { Locale } from '../../i18n/catalogue';
import type { Fetch } from './catalogue';
import { hitCard, queryParams, type SearchRequest } from './search';

/** D32: at most two sponsored results on a page (A1). */
export const MAX_SPONSORED = 2;
/** How long a page waits for its sponsored results before going without them. */
export const SPONSORED_TIMEOUT_MS = 800;
/** The click route: a sponsored card links here, never to the product directly. */
export const CLICK_PATH = '/api/ads/click';
/** The longest token core-api takes. */
export const MAX_TOKEN_LENGTH = 800;

export type Placement = 'search' | 'category' | 'collection';

const SponsoredHit = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  brand: z.string(),
  image: z
    .object({
      id: z.string(),
      url: z.string(),
      thumb: z.string().nullable(),
      medium: z.string().nullable(),
    })
    .nullable(),
  category: z.object({ id: z.string(), slug: z.string(), name: z.string() }),
  price: z.string().regex(/^\d+$/).nullable().optional(),
  inStock: z.boolean().optional(),
  dispatchDays: z.number().int().min(0).nullable().optional(),
  adToken: z.string().min(10).max(MAX_TOKEN_LENGTH),
});
export type SponsoredHit = z.infer<typeof SponsoredHit>;

const Answer = z.object({ sponsored: z.array(z.unknown()) });

/** Search's answer as the page shows it: well-formed ones only, at most two (A1). */
export function parseSponsored(body: unknown): SponsoredHit[] {
  const answer = Answer.safeParse(body);
  if (!answer.success) return [];
  return answer.data.sponsored
    .flatMap((item) => {
      const hit = SponsoredHit.safeParse(item);
      return hit.success ? [hit.data] : [];
    })
    .slice(0, MAX_SPONSORED);
}

/** The page's sponsored results; none when Search is slow, down or has ads off. */
export async function sponsoredProducts(
  searchUrl: string,
  request: SearchRequest,
  placement: Placement,
  options: { exclude?: readonly string[]; fetchImpl?: Fetch; forwardedFor?: string } = {},
): Promise<SponsoredHit[]> {
  // Only the first page carries them (D-R3-05-3).
  if (request.page > 1) return [];
  const url = new URL('/v1/search/sponsored', searchUrl);
  const query = queryParams({ ...request, page: 1 }, { forService: true, size: 1 });
  query.set('placement', placement);
  if (options.exclude?.length) query.set('exclude', options.exclude.slice(0, 48).join(','));
  url.search = query.toString();
  try {
    const res = await (options.fetchImpl ?? fetch)(url.toString(), {
      cache: 'no-store',
      signal: AbortSignal.timeout(SPONSORED_TIMEOUT_MS),
      ...(options.forwardedFor ? { headers: { 'x-forwarded-for': options.forwardedFor } } : {}),
    });
    return res.ok ? parseSponsored(await res.json()) : [];
  } catch {
    return [];
  }
}

/** A sponsored result as its card shows it: the shop's card, linked through the click route. */
export const sponsoredCard = (hit: SponsoredHit, locale: Locale) => ({
  ...hitCard(hit, locale),
  href: `${CLICK_PATH}?${new URLSearchParams({ t: hit.adToken }).toString()}`,
});

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * Where a click goes: the product's page, by the slug the token names (only a slug, so the route
 * can never send a shopper elsewhere); the search page when the token does not read.
 */
export function clickTarget(token: string | null): string {
  const body = token?.split('.')[0];
  if (!body) return '/search';
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString()) as { u?: unknown };
    return typeof payload.u === 'string' && SLUG.test(payload.u) && payload.u.length <= 120
      ? `/products/${payload.u}`
      : '/search';
  } catch {
    return '/search';
  }
}

/**
 * A click as core-api takes it: the token, the shopper's agent, and whether the shopper navigated
 * to it. Their address is not in it: core-api takes it from the X-Forwarded-For sent along, by the
 * rule every service uses (R1-52), so no shopper can name their own.
 */
export interface AdClick {
  token: string;
  userAgent: string | null;
  navigated: boolean;
}

/** The request's headers as the storefront reads them. */
export type HeaderOf = (name: string) => string | null;

/**
 * Whether the request is the shopper's own click on our page (§5): a top-level navigation the
 * shopper made from the storefront itself (`same-origin`). A link typed in, bookmarked or opened
 * from another app (`none`, which a page elsewhere can also cause), an image, a script or a frame
 * on another site that loads the click route is none, nor is a browser that sends no Sec-Fetch
 * headers; such a click still lands on the product but is logged and never charged.
 */
export function isShopperNavigation(get: HeaderOf): boolean {
  return (
    get('sec-fetch-mode') === 'navigate' &&
    get('sec-fetch-dest') === 'document' &&
    get('sec-fetch-user') === '?1' &&
    get('sec-fetch-site') === 'same-origin'
  );
}

/**
 * Sends a click as the storefront, with the shopper's X-Forwarded-For as it came, so core-api
 * knows the shopper and limits each one; whether core-api took it (never throws).
 */
export async function sendAdClick(
  coreApiUrl: string,
  token: string,
  click: AdClick,
  options: { forwardedFor?: string | undefined; fetchImpl?: Fetch } = {},
): Promise<boolean> {
  try {
    const url = new URL('/internal/ads/clicks', coreApiUrl).toString();
    const res = await (options.fetchImpl ?? fetch)(url, {
      method: 'POST',
      cache: 'no-store',
      headers: {
        // i18n-ignore: HTTP header
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        ...(options.forwardedFor ? { 'x-forwarded-for': options.forwardedFor } : {}),
      },
      body: JSON.stringify(click),
    });
    return res.ok;
  } catch {
    return false;
  }
}
