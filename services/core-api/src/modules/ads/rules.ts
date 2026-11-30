// Sponsored placement's rules (docs/design/sponsored-placement.md): D32's numbers, the campaign's
// state machine and freeze, keywords in their normal form, the click token Search signs, bot
// agents, IST days and months, and the month's statement. Pure: unit- and property-tested.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { isIPv4, isIPv6 } from 'node:net';
import { Money, stateMachine } from '@platform/kernel';
import { z } from 'zod';

/** D32: the least bid per click, ₹2 (A3): the default of `ads.bids.min_paise`. */
export const MIN_BID_PAISE = 200n;
/** The most a click may be bid, ₹1,000: a safety bound the database keeps. */
export const MAX_BID_PAISE = 100_000n;
/** The most a campaign spends a day, ₹1,00,000: the default of `ads.campaigns.max_daily_budget_paise`. */
export const MAX_DAILY_BUDGET_PAISE = 10_000_000n;
/** The database's hard bounds (adaptability.md §7): a bid above zero, a budget up to ₹10,00,000. */
export const BID_FLOOR_PAISE = 1n;
export const DAILY_BUDGET_CEILING_PAISE = 100_000_000n;
/** D32: sponsored results on a page, at most (A1). */
export const MAX_SPONSORED = 2;
/** GST on advertising services, 18% (SAC 998365). */
export const AD_GST_BPS = 1800n;
export const AD_SAC = '998365';
/** A campaign's offers: the default of `ads.campaigns.max_offers`. */
export const MAX_CAMPAIGN_OFFERS = 20;
/** The setting's and the database's hard bound on a campaign's offers (adaptability.md §7). */
export const CAMPAIGN_OFFERS_CEILING = 100;
export const MAX_KEYWORDS = 20;
export const MAX_CATEGORIES = 10;
/** A click token older than this is stale (A6). */
export const TOKEN_TTL_MS = 30 * 60_000;
/** Clocks differ a little: a token issued up to a minute "ahead" is accepted. */
export const TOKEN_SKEW_MS = 60_000;
/** A shopper's charged clicks in a day, at most (A6, D-R3-05-5). */
export const MAX_SHOPPER_CLICKS_A_DAY = 20;
/**
 * A campaign's charged clicks in a day from one network (an IPv4 /24, an IPv6 /48), at most
 * (A6, D-R3-05-19): rotating addresses within one network does not drain a competitor's budget.
 */
export const MAX_NETWORK_CLICKS_A_DAY = 5;
/**
 * Days of the following month before a month's statement is written (§5, D-R3-05-20): clicks
 * still committing and Ops' voids of disputed days land first. A month is invoiced from the 4th.
 */
export const STATEMENT_GRACE_DAYS = 3;
/** Campaigns a seller keeps not ended, at most. */
export const MAX_OPEN_CAMPAIGNS = 50;

export const CAMPAIGN_STATUSES = [
  'draft',
  'review',
  'active',
  'paused',
  'suspended',
  'ended',
] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

/** §3: who moves a campaign where. */
export const AD_CAMPAIGN = stateMachine<CampaignStatus>('ad campaign', {
  draft: ['review', 'ended'],
  review: ['active', 'draft', 'ended'],
  active: ['paused', 'suspended', 'ended'],
  paused: ['active', 'suspended', 'ended'],
  suspended: ['paused', 'ended'],
  ended: [],
});

export const SELLER_MOVES = ['submit', 'pause', 'resume', 'end'] as const;
export type SellerMove = (typeof SELLER_MOVES)[number];
export const OPS_MOVES = ['suspend', 'reinstate', 'end'] as const;
export type OpsMove = (typeof OPS_MOVES)[number];

/** Where each move goes, and from where it may start (beyond the machine). */
export const MOVE_TARGET: Record<SellerMove | OpsMove | 'approve' | 'reject', CampaignStatus> = {
  submit: 'review',
  pause: 'paused',
  resume: 'active',
  end: 'ended',
  approve: 'active',
  reject: 'draft',
  suspend: 'suspended',
  reinstate: 'paused',
};

/** Which state a move must start from, where the machine alone would allow more. */
export const MOVE_FROM: Partial<Record<keyof typeof MOVE_TARGET, readonly CampaignStatus[]>> = {
  submit: ['draft'],
  pause: ['active'],
  resume: ['paused'],
  approve: ['review'],
  reject: ['review'],
  suspend: ['active', 'paused'],
  reinstate: ['suspended'],
};

export const CLICK_OUTCOMES = [
  'counted',
  'duplicate',
  'bot',
  'budget',
  'inactive',
  'stale',
  'limit',
  // Past the campaign's day's cap for one network (MAX_NETWORK_CLICKS_A_DAY): not charged.
  'network_limit',
  // Counted, then voided by Ops with the rest of its campaign's day (§5): no longer charged.
  'void',
] as const;
export type ClickOutcome = (typeof CLICK_OUTCOMES)[number];

export const PLACEMENTS = ['search', 'category', 'collection'] as const;
export type Placement = (typeof PLACEMENTS)[number];

export type BidKind = 'keyword' | 'category';

// ── Keywords ──

const KEYWORD_MAX = 40;

/**
 * A keyword's normal form: lower-case words of letters and digits joined by one space, 2 to 40
 * characters; null when nothing of it is left. Search reads the page's words the same way.
 */
export function normalKeyword(raw: string): string | null {
  const words = raw
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const keyword = words.join(' ');
  return keyword.length >= 2 && keyword.length <= KEYWORD_MAX ? keyword : null;
}

// ── IST days and months ──

const IST_OFFSET_MS = 330 * 60_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The IST calendar day of an instant, `YYYY-MM-DD`. */
export const istDay = (at: Date): string =>
  new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

/** The IST month of an instant, `YYYY-MM`. */
export const istMonth = (at: Date): string => istDay(at).slice(0, 7);

/**
 * The newest month whose statement is due at `at` (§5): the month before the current IST one,
 * once `STATEMENT_GRACE_DAYS` of the current one have passed; until then the month before that.
 */
export const lastDueMonth = (at: Date): string =>
  previousMonth(istMonth(new Date(at.getTime() - STATEMENT_GRACE_DAYS * 24 * 60 * 60_000)));

/**
 * The advisory lock a seller's month shares between the statement run, which reads its counted
 * clicks, and Ops' void of one of its days (§5), so a void never lands under a written statement.
 */
export const statementLock = (sellerOrgId: string, month: string): string =>
  `ads-statement:${sellerOrgId}:${month}`;

/** The month before `month`. */
export function previousMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** Whether `day` is a real calendar date written `YYYY-MM-DD`. */
export function isDay(day: string): boolean {
  if (!DAY.test(day)) return false;
  return new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day;
}

const MONTH_FORMAT = new Intl.DateTimeFormat('en-IN', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** "October 2026", for the invoice's text. */
export function monthName(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return MONTH_FORMAT.format(new Date(Date.UTC(y, m - 1, 1)));
}

// ── The campaign's terms ──

export interface CampaignTerms {
  name: string;
  offerIds: readonly string[];
  dailyBudgetPaise: bigint;
  startsOn: string;
  endsOn: string | null;
  keywords: readonly { keyword: string; bidPaise: bigint }[];
  categories: readonly { categoryId: string; bidPaise: bigint }[];
}

/** The limits a campaign's terms are checked under: the settings in force (adaptability.md §7). */
export interface CampaignLimits {
  minBidPaise: bigint;
  minDailyBudgetPaise: bigint;
  maxDailyBudgetPaise: bigint;
  maxOffers: number;
}

/** The shipped limits (D32): what the settings answer while no value is set. */
export const DEFAULT_CAMPAIGN_LIMITS: CampaignLimits = {
  minBidPaise: MIN_BID_PAISE,
  minDailyBudgetPaise: MIN_BID_PAISE,
  maxDailyBudgetPaise: MAX_DAILY_BUDGET_PAISE,
  maxOffers: MAX_CAMPAIGN_OFFERS,
};

const RUPEES = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
/** An amount in rupees as the messages show it: 200n is "₹2", 10,000,000n "₹1,00,000". */
export const rupees = (paise: bigint): string => `₹${RUPEES.format(Number(paise) / 100)}`;

/** What is wrong with a campaign's terms, in words; none when it may be saved (A3). */
export function termProblems(
  terms: CampaignTerms,
  limits: CampaignLimits = DEFAULT_CAMPAIGN_LIMITS,
): string[] {
  const problems: string[] = [];
  const offers = new Set(terms.offerIds);
  if (offers.size === 0 || offers.size > limits.maxOffers) {
    problems.push(`offerIds: 1 to ${limits.maxOffers} of your offers`);
  }
  if (offers.size !== terms.offerIds.length) problems.push('offerIds: an offer is named twice');
  if (terms.keywords.length === 0 && terms.categories.length === 0) {
    problems.push('bids: bid on at least one keyword or category');
  }
  if (terms.keywords.length > MAX_KEYWORDS) problems.push(`keywords: at most ${MAX_KEYWORDS}`);
  if (terms.categories.length > MAX_CATEGORIES) {
    problems.push(`categories: at most ${MAX_CATEGORIES}`);
  }
  const keywords = terms.keywords.map((k) => normalKeyword(k.keyword));
  if (keywords.some((k) => k === null)) {
    problems.push('keywords: 2 to 40 letters and digits each');
  }
  if (new Set(keywords).size !== keywords.length) problems.push('keywords: a keyword is twice');
  if (new Set(terms.categories.map((c) => c.categoryId)).size !== terms.categories.length) {
    problems.push('categories: a category is twice');
  }
  const bids = [...terms.keywords, ...terms.categories].map((b) => b.bidPaise);
  if (bids.some((b) => b < limits.minBidPaise || b > MAX_BID_PAISE)) {
    problems.push(
      `bids: each from ${rupees(limits.minBidPaise)} to ${rupees(MAX_BID_PAISE)} a click`,
    );
  }
  const highest = bids.reduce((a, b) => (b > a ? b : a), 0n);
  if (terms.dailyBudgetPaise > limits.maxDailyBudgetPaise) {
    problems.push(`dailyBudgetPaise: at most ${rupees(limits.maxDailyBudgetPaise)} a day`);
  }
  if (terms.dailyBudgetPaise < limits.minDailyBudgetPaise) {
    problems.push(`dailyBudgetPaise: at least ${rupees(limits.minDailyBudgetPaise)} a day`);
  }
  if (terms.dailyBudgetPaise < highest) {
    problems.push('dailyBudgetPaise: at least the highest bid');
  }
  if (!isDay(terms.startsOn)) problems.push('startsOn: a date');
  if (terms.endsOn !== null && (!isDay(terms.endsOn) || terms.endsOn < terms.startsOn)) {
    problems.push('endsOn: on or after the start');
  }
  return problems;
}

/**
 * D-R3-05-4: what an approved campaign may not change (its offers and targets); none in draft.
 * Its name, budget, bid amounts and end stay open.
 */
export function frozenChanges(
  status: CampaignStatus,
  current: CampaignTerms,
  next: CampaignTerms,
): string[] {
  if (status === 'draft') return [];
  const changed: string[] = [];
  const same = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && [...a].sort().every((v, i) => v === [...b].sort()[i]);
  if (!same(current.offerIds, next.offerIds)) changed.push('offerIds');
  const keywords = (t: CampaignTerms) => t.keywords.map((k) => normalKeyword(k.keyword) ?? '');
  if (!same(keywords(current), keywords(next))) changed.push('keywords');
  const categories = (t: CampaignTerms) => t.categories.map((c) => c.categoryId);
  if (!same(categories(current), categories(next))) changed.push('categories');
  if (current.startsOn !== next.startsOn && status !== 'review') changed.push('startsOn');
  return changed;
}

/** Whether a campaign serves on `day` (§3): active, between its start and its end. */
export const servesOn = (
  campaign: { status: CampaignStatus; startsOn: string; endsOn: string | null },
  day: string,
) =>
  campaign.status === 'active' &&
  campaign.startsOn <= day &&
  (campaign.endsOn === null || day <= campaign.endsOn);

// ── The click token (§4) ──

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const TokenPayload = z.object({
  v: z.literal(1),
  /** The impression: random, 16 to 32 URL-safe characters. */
  i: z.string().regex(/^[A-Za-z0-9_-]{16,32}$/),
  c: z.string().regex(new RegExp(`^adc_${ULID}$`)),
  b: z.string().regex(new RegExp(`^adb_${ULID}$`)),
  s: z.string().regex(new RegExp(`^org_${ULID}$`)),
  p: z.string().regex(/^prd_[0-9A-Za-z]{1,40}$/),
  /** The product's slug, for the storefront's redirect. */
  u: z
    .string()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    .max(120),
  /** The auction's price in paise, at least the least bid. */
  k: z.string().regex(/^[1-9]\d{0,7}$/),
  /** When Search issued it, epoch milliseconds. */
  t: z.number().int().positive(),
  pl: z.enum(PLACEMENTS),
});
export type AdTokenPayload = z.infer<typeof TokenPayload>;

/** The most a token may be, in characters. */
export const MAX_TOKEN_LENGTH = 800;

const b64url = (data: Buffer | string) => Buffer.from(data).toString('base64url');
const macOf = (key: string, payload: string) =>
  createHmac('sha256', Buffer.from(key, 'base64')).update(payload).digest();

/** `<payload>.<mac>`: the payload's JSON and its HMAC-SHA256 under the shared key, base64url. */
export function signAdToken(payload: AdTokenPayload, key: string): string {
  const body = b64url(JSON.stringify(payload));
  return `${body}.${b64url(macOf(key, body))}`;
}

/**
 * The token's payload when its MAC is the key's, its fields are well formed and its price is at
 * least `floorPaise`; else null.
 */
export function verifyAdToken(
  token: string,
  key: string,
  floorPaise: bigint = MIN_BID_PAISE,
): AdTokenPayload | null {
  if (token.length > MAX_TOKEN_LENGTH) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, mac] = parts as [string, string];
  const given = Buffer.from(mac, 'base64url');
  const expected = macOf(key, body);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const parsed = TokenPayload.safeParse(JSON.parse(Buffer.from(body, 'base64url').toString()));
    if (!parsed.success || BigInt(parsed.data.k) < floorPaise) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

/** Whether the token is too old, or from the future (A6). */
export const isStale = (payload: Pick<AdTokenPayload, 't'>, now: Date) =>
  now.getTime() - payload.t > TOKEN_TTL_MS || payload.t - now.getTime() > TOKEN_SKEW_MS;

// ── Shoppers ──

/** Words in the agents of crawlers, scripts, link previews and monitors. */
const BOT_WORDS = [
  'bot',
  'crawl',
  'spider',
  'slurp',
  'headless',
  'lighthouse',
  'python-requests',
  'python-urllib',
  'curl/',
  'wget',
  'httpclient',
  'okhttp',
  'scrapy',
  'axios',
  'node-fetch',
  'go-http',
  'java/',
  'facebookexternalhit',
  'whatsapp',
  'preview',
  'monitor',
  'uptime',
];
const BOT_AGENT = new RegExp(BOT_WORDS.join('|'), 'i');

/** A crawler's agent, or none worth the name: never charged (A6). */
export const isBotAgent = (agent: string | null | undefined): boolean =>
  !agent || agent.trim().length < 10 || BOT_AGENT.test(agent);

/** An IPv4 address written as an IPv4-mapped IPv6 one (`::ffff:a.b.c.d`): its IPv4 part. */
const mappedIPv4 = (address: string): string | undefined =>
  /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address)?.[1];

/** An IPv6 address's eight groups, lower-case hex without leading zeros. */
function ipv6Groups(address: string): string[] {
  const groups = (part: string | undefined) =>
    part ? part.split(':').flatMap((g) => (g.includes('.') ? ['0', '0'] : [g])) : [];
  const [head, tail] = address.toLowerCase().split('::');
  const before = groups(head);
  const after = groups(tail);
  const full = [...before, ...Array<string>(8 - before.length - after.length).fill('0'), ...after];
  return full.map((g) => Number.parseInt(g, 16).toString(16));
}

/**
 * The shopper as A6 counts them: the address the services believe (`request.ip`, the rightmost
 * hop that is not ours, R1-52), never the agent, which the client chooses. An IPv6 address counts
 * by its /64, the one prefix a home or phone has and can rotate within.
 */
export function visitorOf(address: string): string {
  const mapped = mappedIPv4(address);
  if (mapped) return mapped;
  if (isIPv4(address) || !isIPv6(address)) return address;
  return `${ipv6Groups(address).slice(0, 4).join(':')}::/64`;
}

/**
 * The shopper's network, from the same address (D-R3-05-19): an IPv4 one's /24, an IPv6 one's
 * /48 (a site's prefix, within which one party holds many /64s). A campaign is charged at most
 * `MAX_NETWORK_CLICKS_A_DAY` clicks a day from one.
 */
export function networkOf(address: string): string {
  const v4 = mappedIPv4(address) ?? (isIPv4(address) ? address : undefined);
  if (v4) return `${v4.split('.').slice(0, 3).join('.')}.0/24`;
  if (!isIPv6(address)) return address;
  return `${ipv6Groups(address).slice(0, 3).join(':')}::/48`;
}

/** A keyed hash of the shopper and what it names; the address itself is never kept (§2). */
export function shopperKey(key: string, parts: readonly string[]): string {
  return createHmac('sha256', Buffer.from(key, 'base64'))
    .update(parts.join('\u0000'))
    .digest('base64url');
}

// ── Money ──

/** A click's charge (§5): the auction's price, never more than the bid stands at now. */
export const chargeOf = (auctionPaise: bigint, bidNowPaise: bigint): bigint =>
  auctionPaise < bidNowPaise ? auctionPaise : bidNowPaise;

/** Whether a click of `price` fits in the day (A7). */
export const fitsBudget = (day: { spentPaise: bigint; budgetPaise: bigint }, price: bigint) =>
  day.spentPaise + price <= day.budgetPaise;

/** 18% of the taxable value, rounded half up to the paisa. */
export const adGstPaise = (taxablePaise: bigint): bigint =>
  Money.percentage(Money.ofPaise(taxablePaise), AD_GST_BPS).amountPaise;

export interface CountedClick {
  campaignId: string;
  campaignName: string;
  pricePaise: bigint;
}

export interface StatementLine {
  campaignId: string;
  name: string;
  clicks: number;
  taxablePaise: bigint;
}

export interface StatementAmounts {
  clicks: number;
  taxablePaise: bigint;
  gstPaise: bigint;
  totalPaise: bigint;
  lines: StatementLine[];
}

/** A8: a statement's amounts from its lines: their taxable values summed, with 18% GST. */
export function statementOfLines(lines: readonly StatementLine[]): StatementAmounts {
  const sorted = [...lines].sort((a, b) => a.campaignId.localeCompare(b.campaignId));
  const taxablePaise = sorted.reduce((sum, l) => sum + l.taxablePaise, 0n);
  const gstPaise = adGstPaise(taxablePaise);
  return {
    clicks: sorted.reduce((sum, l) => sum + l.clicks, 0),
    taxablePaise,
    gstPaise,
    totalPaise: taxablePaise + gstPaise,
    lines: sorted,
  };
}

/** A8: the month's statement from its counted clicks: their prices summed, per campaign. */
export function statementOf(clicks: readonly CountedClick[]): StatementAmounts {
  const byCampaign = new Map<string, StatementLine>();
  for (const click of clicks) {
    const line = byCampaign.get(click.campaignId) ?? {
      campaignId: click.campaignId,
      name: click.campaignName,
      clicks: 0,
      taxablePaise: 0n,
    };
    byCampaign.set(click.campaignId, {
      ...line,
      clicks: line.clicks + 1,
      taxablePaise: line.taxablePaise + click.pricePaise,
    });
  }
  return statementOfLines([...byCampaign.values()]);
}
