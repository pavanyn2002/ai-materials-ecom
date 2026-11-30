// The auction for sponsored results (docs/design/sponsored-placement.md §4, A1, A4, A5): bids
// matched to the page's words or the product's category, a relevance floor against the page's own
// query, one slot per seller, at most two, each winner paying the next bid in rank order, at least
// the least bid in force (`ads.bids.min_paise`, ₹2 shipped) and never more than its own (D32). And
// the click token core-api checks. Pure: unit-tested.
import { createHmac, randomBytes } from 'node:crypto';

/** D32: at most two sponsored results on a page (A1). */
export const MAX_SPONSORED = 2;
/**
 * D32: the least a click costs, ₹2: the default of core-api's `ads.bids.min_paise`, and the floor
 * when core-api's answer does not say one (a release before it did, in a rolling deploy).
 */
export const MIN_BID_PAISE = 200n;
/** A5: with words, a sponsored product scores at least half the best result. */
export const RELEVANCE_FLOOR_BPS = 5_000;
/** Products looked up for one page's auction, at most. */
export const MAX_CANDIDATES = 200;

export type Placement = 'search' | 'category' | 'collection';

/** A bid core-api says may serve now (`GET /internal/ads/live-bids`). */
export interface LiveBid {
  bidId: string;
  campaignId: string;
  sellerOrgId: string;
  productIds: readonly string[];
  kind: 'keyword' | 'category';
  /** A keyword in its normal form, or a category id. */
  target: string;
  bidPaise: bigint;
}

/** core-api's answer: the bids, and the least bid in force (absent from an older release). */
export interface LiveBidSet {
  bids: readonly LiveBid[];
  minBidPaise?: bigint | undefined;
}

/** A candidate the page's own query found, with its score and its category path. */
export interface Found {
  score: number;
  categoryPath: readonly string[];
}

export interface Winner {
  bid: LiveBid;
  productId: string;
  score: number;
  /** What a click costs: the next bid in rank order, within the least bid and its own (A4). */
  pricePaise: bigint;
}

/** The page's words in core-api's keyword form: lower case, letters and digits. */
export function queryWords(q: string | undefined): string[] {
  return (q ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** A keyword bid matches a page whose words include every word of the keyword. */
export const keywordMatches = (target: string, words: ReadonlySet<string>) =>
  words.size > 0 && target.split(' ').every((word) => words.has(word));

/** The products any bid could place on the page, before the query looks at them. */
export function candidateProducts(
  bids: readonly LiveBid[],
  words: readonly string[],
  exclude: ReadonlySet<string> = new Set(),
): string[] {
  const set = new Set(words);
  const out = new Set<string>();
  for (const bid of bids) {
    if (bid.kind === 'keyword' && !keywordMatches(bid.target, set)) continue;
    for (const productId of bid.productIds) {
      if (!exclude.has(productId)) out.add(productId);
    }
  }
  return [...out].slice(0, MAX_CANDIDATES);
}

/** A5: no floor without words (a category page); with words, half the best score. */
export function clearsFloor(score: number, top: number | null, hasWords: boolean): boolean {
  if (!hasWords || top === null || top <= 0) return true;
  return score * 10_000 >= top * RELEVANCE_FLOOR_BPS;
}

/** The better of two bids of one campaign for one product: the higher, a keyword's on a tie. */
function better(a: LiveBid, b: LiveBid): boolean {
  if (a.bidPaise !== b.bidPaise) return a.bidPaise > b.bidPaise;
  if (a.kind !== b.kind) return a.kind === 'keyword';
  return a.bidId < b.bidId;
}

interface Entry {
  bid: LiveBid;
  productId: string;
  score: number;
}

/** A4: by bid, then score, then campaign and product, so a page's order is stable. */
function byRank(a: Entry, b: Entry): number {
  if (a.bid.bidPaise !== b.bid.bidPaise) return a.bid.bidPaise > b.bid.bidPaise ? -1 : 1;
  if (a.score !== b.score) return b.score - a.score;
  if (a.bid.campaignId !== b.bid.campaignId) return a.bid.campaignId < b.bid.campaignId ? -1 : 1;
  if (a.productId === b.productId) return 0;
  return a.productId < b.productId ? -1 : 1;
}

/**
 * The second price (A4): the next bid, at least the least bid in force (`floor`, ₹2 when core-api
 * did not say), never more than the winner's own.
 */
export function secondPrice(
  own: bigint,
  next: bigint | undefined,
  floor: bigint = MIN_BID_PAISE,
): bigint {
  const price = next === undefined || next < floor ? floor : next;
  return price > own ? own : price;
}

/**
 * The page's sponsored results (§4): the bids that match it, for products its own query found
 * above the floor, each seller's best once, the first two of them, each at the second price.
 */
export function runAuction(
  bids: readonly LiveBid[],
  page: {
    words: readonly string[];
    found: ReadonlyMap<string, Found>;
    topScore: number | null;
    exclude?: ReadonlySet<string> | undefined;
    /** The least bid in force (core-api's `minBidPaise`); ₹2 when absent. */
    minBidPaise?: bigint | undefined;
  },
): Winner[] {
  const words = new Set(page.words);
  const best = new Map<string, Entry>();
  for (const bid of bids) {
    if (bid.kind === 'keyword' && !keywordMatches(bid.target, words)) continue;
    for (const productId of bid.productIds) {
      if (page.exclude?.has(productId)) continue;
      const found = page.found.get(productId);
      if (!found) continue;
      if (bid.kind === 'category' && !found.categoryPath.includes(bid.target)) continue;
      if (!clearsFloor(found.score, page.topScore, words.size > 0)) continue;
      const key = `${bid.campaignId}|${productId}`;
      const seen = best.get(key);
      if (!seen || better(bid, seen.bid)) best.set(key, { bid, productId, score: found.score });
    }
  }
  const ranked: Entry[] = [];
  const sellers = new Set<string>();
  const products = new Set<string>();
  for (const entry of [...best.values()].sort(byRank)) {
    if (sellers.has(entry.bid.sellerOrgId) || products.has(entry.productId)) continue;
    sellers.add(entry.bid.sellerOrgId);
    products.add(entry.productId);
    ranked.push(entry);
  }
  return ranked.slice(0, MAX_SPONSORED).map((entry, k) => ({
    ...entry,
    pricePaise: secondPrice(entry.bid.bidPaise, ranked[k + 1]?.bid.bidPaise, page.minBidPaise),
  }));
}

// ── The click token (§4), as core-api's ads module checks it ──

export interface AdTokenPayload {
  v: 1;
  /** The impression: random, URL-safe. */
  i: string;
  c: string;
  b: string;
  s: string;
  p: string;
  /** The product's slug, for the storefront's redirect. */
  u: string;
  /** The auction's price in paise. */
  k: string;
  /** Issued, epoch milliseconds. */
  t: number;
  pl: Placement;
}

/** A fresh impression id: 16 URL-safe characters. */
export const newImpressionId = () => randomBytes(12).toString('base64url');

/** `<payload>.<mac>`: the payload's JSON and its HMAC-SHA256 under the shared key, base64url. */
export function signAdToken(payload: AdTokenPayload, key: string): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = createHmac('sha256', Buffer.from(key, 'base64')).update(body).digest('base64url');
  return `${body}.${mac}`;
}
