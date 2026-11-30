// Sponsored results for a page (docs/design/sponsored-placement.md §4): the live bids read from
// core-api and held 15 seconds (kept through an outage for 5 minutes, then none), the auction over
// the candidates the page's own query finds, and a signed token per winner for its click. Nothing
// here can fail a search: any error answers no sponsored results.
import type { createCoreApiClient } from '@platform/contracts/clients/core-api';
import type { Clock } from '@platform/kernel';
import { z } from 'zod';
import type { SearchHit, SimilarParams } from './query';
import {
  candidateProducts,
  newImpressionId,
  queryWords,
  runAuction,
  signAdToken,
  type Found,
  type LiveBidSet,
  type Placement,
} from './sponsored-rules';

export const BIDS_TTL_MS = 15_000;
/** Bids older than this are not served: ads go, search stays (§9). */
export const BIDS_STALE_MS = 5 * 60_000;
/** After a failed read, the next is tried this much later. */
const BIDS_RETRY_MS = 5_000;

/** core-api's live bids and the least bid in force; a fake in tests. */
export type AdBidSource = () => Promise<LiveBidSet>;

const NONE: LiveBidSet = { bids: [] };

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const LiveBids = z.object({
  bids: z
    .array(
      z.object({
        bidId: z.string().regex(new RegExp(`^adb_${ULID}$`)),
        campaignId: z.string().regex(new RegExp(`^adc_${ULID}$`)),
        sellerOrgId: z.string().regex(new RegExp(`^org_${ULID}$`)),
        productIds: z.array(z.string().regex(/^prd_[0-9A-Za-z]{1,40}$/)).max(20),
        kind: z.enum(['keyword', 'category']),
        target: z.string().min(2).max(64),
        // Any positive price: the least bid is a setting now (`ads.bids.min_paise`).
        bidPaise: z.string().regex(/^[1-9]\d{0,7}$/),
      }),
    )
    .max(20_000),
  /** The least bid in force; absent from a core-api before R3-31's review (₹2 then). */
  minBidPaise: z
    .string()
    .regex(/^[1-9]\d{0,7}$/)
    .optional(),
});

/** core-api over its generated client; its answer is checked before any of it is used. */
export function coreApiAdBids(client: ReturnType<typeof createCoreApiClient>): AdBidSource {
  return async () => {
    const { data, error, response } = await client.GET('/internal/ads/live-bids');
    if (!data)
      throw new Error(`core-api live bids: HTTP ${response.status} ${JSON.stringify(error)}`);
    const parsed = LiveBids.safeParse(data);
    if (!parsed.success) throw new Error(`core-api live bids: ${parsed.error.message}`);
    const { bids, minBidPaise } = parsed.data;
    return {
      bids: bids.map((b) => ({ ...b, bidPaise: BigInt(b.bidPaise) })),
      ...(minBidPaise === undefined ? {} : { minBidPaise: BigInt(minBidPaise) }),
    };
  };
}

/**
 * The bids as a page reads them: answered at once from what is held, refreshed behind the page
 * once older than 15 s; only the very first read waits for core-api.
 */
export function adBidCache(deps: {
  source: AdBidSource;
  clock: Clock;
  onError?: ((error: unknown) => void) | undefined;
}) {
  let bids: LiveBidSet = NONE;
  let readAt: number | null = null;
  let next = 0;
  let pending: Promise<void> | undefined;

  const refresh = () => {
    pending ??= (async () => {
      const at = deps.clock.now().getTime();
      try {
        bids = await deps.source();
        readAt = at;
        next = at + BIDS_TTL_MS;
      } catch (error) {
        deps.onError?.(error);
        next = at + BIDS_RETRY_MS;
      }
    })().finally(() => {
      pending = undefined;
    });
    return pending;
  };

  return async function current(): Promise<LiveBidSet> {
    const now = deps.clock.now().getTime();
    if (now >= next) {
      const reading = refresh();
      if (readAt === null) await reading;
    }
    if (readAt === null || now - readAt > BIDS_STALE_MS) return NONE;
    return bids;
  };
}

/** A sponsored result: a hit as `hits` show it, and the token its click carries. */
export interface SponsoredHit extends SearchHit {
  adToken: string;
}

/** The page's own query over the candidates: each one it finds, and its best organic score. */
export interface ProbeResult {
  top: number | null;
  found: ReadonlyMap<string, Found & { hit: SearchHit }>;
}

/** What the auction asks of the page's own query (query.ts). */
export type RelevanceProbe = (
  params: SimilarParams,
  q: string,
  productIds: readonly string[],
) => Promise<ProbeResult>;

export interface SponsoredRequest {
  params: SimilarParams;
  q: string;
  placement: Placement;
  /** Products already on the page (a collection's). */
  exclude?: readonly string[] | undefined;
}

export type Sponsor = (request: SponsoredRequest) => Promise<SponsoredHit[]>;

export function createSponsor(deps: {
  bids: () => Promise<LiveBidSet>;
  probe: RelevanceProbe;
  /** `ADS_CLICK_KEY`, shared with core-api. */
  key: string;
  clock: Clock;
  onError?: ((error: unknown) => void) | undefined;
}): Sponsor {
  return async (request) => {
    try {
      const { bids, minBidPaise } = await deps.bids();
      if (bids.length === 0) return [];
      const words = queryWords(request.q);
      const exclude = new Set(request.exclude ?? []);
      const products = candidateProducts(bids, words, exclude);
      if (products.length === 0) return [];
      const { top, found } = await deps.probe(request.params, request.q, products);
      const winners = runAuction(bids, { words, found, topScore: top, exclude, minBidPaise });
      const issuedAt = deps.clock.now().getTime();
      return winners.map((winner) => {
        const hit = found.get(winner.productId)!.hit;
        const adToken = signAdToken(
          {
            v: 1,
            i: newImpressionId(),
            c: winner.bid.campaignId,
            b: winner.bid.bidId,
            s: winner.bid.sellerOrgId,
            p: winner.productId,
            u: hit.slug,
            k: winner.pricePaise.toString(),
            t: issuedAt,
            pl: request.placement,
          },
          deps.key,
        );
        return { ...hit, adToken };
      });
    } catch (error) {
      deps.onError?.(error);
      return [];
    }
  };
}
