// Sponsored placement end to end in core-api (docs/design/sponsored-placement.md): a seller's
// campaign on its own offers, scoped to its organisation (A2), through Ops' review, its pause and
// Ops' suspension; the live bids Search reads; clicks counted once per impression and per shopper's
// day, bots, stale and forged tokens never charged (A6); spend within the day's budget under
// concurrent clicks (A7); a campaign's clicks from one network capped a day; Ops' void of a
// disputed day; and the month's statement as counted clicks × prices, written after the grace
// days, invoiced once by Payments and waiting while it is down (A8).
import { randomBytes } from 'node:crypto';
import type { Permission } from '@platform/authz';
import { auditLog } from '@platform/db-kit';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { coreModules, SETTING_DEFINITIONS } from '../src/app';
import { adsCampaignDays, adsClicks, catalogueVariants } from './schema';
import {
  istDay,
  MAX_NETWORK_CLICKS_A_DAY,
  MAX_SHOPPER_CLICKS_A_DAY,
  shopperKey,
  signAdToken,
  type AdTokenPayload,
} from '../src/modules/ads';
import { editPermission } from '../src/modules/settings';
import { SELLER } from './commerce-fixtures';
import { ADS_CLICK_KEY } from './ads-fakes';
import { approveAsSecond, openedApproval, requireSecondApprover } from './approval-gates';
import { startHarness, type Harness } from './harness';
import { previewDrafts } from './preview-helpers';
import { marketplaceFixtures, SELLER_TWO } from './marketplace-fixtures';

let h: Harness;
const m = marketplaceFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  m.reset();
});

/** Well-formed ids nothing has. */
const NONE = (prefix: string) => `${prefix}_${'0'.repeat(22)}ZZZZ`;

const BROWSER =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0';
const OTHER_BROWSER = 'Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0';

interface Campaign {
  id: string;
  sellerOrgId: string;
  status: string;
  version: number;
  offerIds: string[];
  productIds: string[];
  dailyBudgetPaise: string;
  keywords: { id: string; keyword: string; bidPaise: string }[];
  categories: { id: string; categoryId: string; bidPaise: string }[];
  reviewNote: string | null;
  suspendedReason: string | null;
  today: { day: string; budgetPaise: string; spentPaise: string; clicks: number };
}
type Listed = { campaigns: Campaign[] };
interface LiveBid {
  bidId: string;
  campaignId: string;
  sellerOrgId: string;
  productIds: string[];
  kind: string;
  target: string;
  bidPaise: string;
}
interface Statement {
  id: string;
  month: string;
  clicks: number;
  taxablePaise: string;
  gstPaise: string;
  totalPaise: string;
  status: string;
  invoiceNumber: string | null;
  recoveredPaise: string | null;
  lines: { campaignId: string; clicks: number; taxablePaise: string }[];
}

/** A route as a principal calls it; the answer's body as the test reads it. */
async function call<T = { error: { code: string } }>(
  token: string,
  method: 'GET' | 'POST' | 'PUT',
  url: string,
  payload?: unknown,
): Promise<{ status: number; body: T }> {
  const res = await h.app.inject({
    method,
    url,
    headers: { authorization: `Bearer ${token}` },
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
  });
  return { status: res.statusCode, body: res.json() as T };
}

const campaignsOf = (orgId: string) => `/v1/orgs/${orgId}/ads/campaigns`;
const today = () => istDay(h.clock.now());

/** The market (tiles by the anchor seller, adhesive by the second) and the tile's product. */
async function market() {
  const set = await m.market();
  const [variant] = await h.service.db
    .select({ productId: catalogueVariants.productId })
    .from(catalogueVariants)
    .where(eq(catalogueVariants.id, set.tiles));
  return { ...set, tileProduct: variant!.productId };
}

const terms = (set: Awaited<ReturnType<typeof market>>, over: Record<string, unknown> = {}) => ({
  name: 'Grey tiles week',
  offerIds: [set.tileOffer],
  dailyBudgetPaise: '100000',
  startsOn: today(),
  endsOn: null,
  keywords: [{ keyword: 'Grey Tile', bidPaise: '500' }],
  categories: [{ categoryId: set.tilesId, bidPaise: '300' }],
  ...over,
});

/** A draft as the anchor seller's owner writes it. */
async function draft(set: Awaited<ReturnType<typeof market>>, over: Record<string, unknown> = {}) {
  const made = await call<Campaign>('seller-owner', 'POST', campaignsOf(SELLER), terms(set, over));
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  return made.body;
}

async function sellerMove(c: Campaign, move: string, expected = 200) {
  const url = `${campaignsOf(SELLER)}/${c.id}/status`;
  const res = await call<Campaign>('seller-owner', 'POST', url, { move, version: c.version });
  expect(res.status, JSON.stringify(res.body)).toBe(expected);
  return res.body;
}

async function review(c: Campaign, decision: 'approve' | 'reject', note: string | null = null) {
  return call<Campaign>('staff-admin', 'POST', `/admin/ads/campaigns/${c.id}/review`, {
    decision,
    note,
    version: c.version,
  });
}

async function opsMove(c: Campaign, move: string, reason: string | null = null) {
  return call<Campaign>('staff-admin', 'POST', `/admin/ads/campaigns/${c.id}/status`, {
    move,
    reason,
    version: c.version,
  });
}

/** A campaign through review, serving now. */
async function live(set: Awaited<ReturnType<typeof market>>, over: Record<string, unknown> = {}) {
  const sent = await sellerMove(await draft(set, over), 'submit');
  const approved = await review(sent, 'approve', 'Targets fit the products.');
  expect(approved.status, JSON.stringify(approved.body)).toBe(200);
  return approved.body;
}

const liveBids = async () => {
  const res = await call<{ bids: LiveBid[] }>('svc-search', 'GET', '/internal/ads/live-bids');
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.bids;
};

/** A token as Search signs it for one impression of the campaign's product. */
function token(c: Campaign, over: Partial<AdTokenPayload> = {}, key = ADS_CLICK_KEY): string {
  return signAdToken(
    {
      v: 1,
      i: randomBytes(12).toString('base64url'),
      c: c.id,
      b: c.keywords[0]!.id,
      s: c.sellerOrgId,
      p: c.productIds[0]!,
      u: 'grey-floor-tile',
      k: '400',
      t: h.clock.now().getTime(),
      pl: 'search',
      ...over,
    },
    key,
  );
}

/**
 * A click as the storefront's server sends it: the shopper's X-Forwarded-For as it came (the
 * load balancer's last hop is the shopper's address), their agent, and whether they navigated.
 */
async function click(
  t: string,
  forwardedFor = '203.0.113.9',
  userAgent: string | null = BROWSER,
  navigated = true,
): Promise<{ status: number; body: { outcome: string; chargedPaise: string } }> {
  const res = await h.app.inject({
    method: 'POST',
    url: '/internal/ads/clicks',
    headers: { authorization: 'Bearer svc-web', 'x-forwarded-for': forwardedFor },
    payload: { token: t, userAgent, navigated },
  });
  return { status: res.statusCode, body: res.json() as { outcome: string; chargedPaise: string } };
}

const clicksOf = (c: Campaign) =>
  h.service.db.select().from(adsClicks).where(eq(adsClicks.campaignId, c.id));

/** `n` counted clicks of other campaigns today by the shopper at `address`. */
async function seedCounted(address: string, n: number) {
  const visitor = shopperKey(ADS_CLICK_KEY, ['visitor', address, today()]);
  const now = h.clock.now();
  const seeded = Array.from({ length: n }, (_, k) => ({
    id: `adk_01M4T00000000000000000${String(k).padStart(4, '0')}`,
    impressionId: `seeded-impression-${k}`,
    campaignId: `adc_01M4T00000000000000000${String(k).padStart(4, '0')}`,
    bidId: NONE('adb'),
    sellerOrgId: SELLER_TWO,
    productId: NONE('prd'),
    placement: 'search' as const,
    day: today(),
    outcome: 'counted' as const,
    pricePaise: 200n,
    auctionPaise: 200n,
    visitKey: `seeded-visit-${k}`,
    visitorDayKey: visitor,
    impressionAt: now,
    clickedAt: now,
  }));
  await h.service.db.insert(adsClicks).values(seeded);
}

async function dayOf(c: Campaign) {
  const [row] = await h.service.db
    .select()
    .from(adsCampaignDays)
    .where(and(eq(adsCampaignDays.campaignId, c.id), eq(adsCampaignDays.day, today())));
  return row;
}

describe('a seller’s campaign (§3, A2)', () => {
  it('goes from draft through Ops’ review to serving, on its own offers only', async () => {
    const set = await market();
    const made = await draft(set);
    expect(made).toMatchObject({
      sellerOrgId: SELLER,
      status: 'draft',
      productIds: [set.tileProduct],
      keywords: [expect.objectContaining({ keyword: 'grey tile', bidPaise: '500' })],
      categories: [expect.objectContaining({ categoryId: set.tilesId, bidPaise: '300' })],
      today: { day: today(), budgetPaise: '100000', spentPaise: '0', clicks: 0 },
    });

    // Another seller's offer, an unknown category and a thin budget are refused by name.
    const theirs = await call('seller-owner', 'POST', campaignsOf(SELLER), {
      ...terms(set),
      offerIds: [set.adhesiveOffer],
    });
    expect(theirs.status).toBe(422);
    expect(theirs.body.error.code).toBe('AD_CAMPAIGN_INVALID');
    const nowhere = await call('seller-owner', 'POST', campaignsOf(SELLER), {
      ...terms(set),
      categories: [{ categoryId: NONE('cat'), bidPaise: '300' }],
    });
    expect(nowhere.status).toBe(422);
    const thin = await call('seller-owner', 'POST', campaignsOf(SELLER), {
      ...terms(set),
      dailyBudgetPaise: '400',
    });
    expect(thin.status).toBe(422);
    const cheap = await call('seller-owner', 'POST', campaignsOf(SELLER), {
      ...terms(set),
      keywords: [{ keyword: 'grey tile', bidPaise: '199' }],
    });
    expect(cheap.status).toBe(422);

    // Members read; only those who run the offers write. Another seller sees nothing.
    const read = await call<Listed>('seller-member', 'GET', campaignsOf(SELLER));
    expect(read.body.campaigns.map((c) => c.id)).toEqual([made.id]);
    expect((await call('seller-member', 'POST', campaignsOf(SELLER), terms(set))).status).toBe(403);
    expect((await call('seller-two-owner', 'GET', campaignsOf(SELLER))).status).toBe(403);
    const peek = await call('seller-two-owner', 'GET', `${campaignsOf(SELLER_TWO)}/${made.id}`);
    expect(peek.status).toBe(404);

    // Sent for review it does not serve; approved it does, with both its bids.
    const sent = await sellerMove(made, 'submit');
    expect(sent.status).toBe('review');
    expect(await liveBids()).toEqual([]);
    expect((await review(sent, 'reject')).status).toBe(422);
    const approved = await review(sent, 'approve', 'Targets fit the products.');
    expect(approved.body).toMatchObject({
      status: 'active',
      reviewNote: 'Targets fit the products.',
    });
    const bids = await liveBids();
    expect(bids.map((b) => [b.kind, b.target, b.bidPaise]).sort()).toEqual([
      ['category', set.tilesId, '300'],
      ['keyword', 'grey tile', '500'],
    ]);
    expect(bids.every((b) => b.productIds.join() === set.tileProduct)).toBe(true);

    const [audit] = await h.service.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.aggregateId, made.id), eq(auditLog.action, 'ads.campaign.approve')));
    expect(audit?.actorType).toBe('staff');
  });

  it('waits for an approval policy’s second approver before it serves (§6.2)', async () => {
    await requireSecondApprover(h, 'ads.campaign.approve');
    const set = await market();
    const sent = await sellerMove(await draft(set), 'submit');
    const asked = await review(sent, 'approve', 'Targets fit the products.');
    expect(asked.status).toBe(409);
    const approvalId = openedApproval(asked.body);
    expect(await liveBids()).toEqual([]);
    expect((await approveAsSecond(h, approvalId)).status).toBe('done');
    const listed = await call<Listed>('seller-owner', 'GET', campaignsOf(SELLER));
    expect(listed.body.campaigns[0]).toMatchObject({
      status: 'active',
      reviewNote: 'Targets fit the products.',
    });
    expect(await liveBids()).toHaveLength(2);
  });

  it('is rejected back to draft with Ops’ note, and changes freely there', async () => {
    const set = await market();
    const sent = await sellerMove(await draft(set), 'submit');
    const rejected = await review(sent, 'reject', 'Grey tile is not this product’s name.');
    expect(rejected.body).toMatchObject({
      status: 'draft',
      reviewNote: expect.stringContaining('Grey'),
    });
    const url = `${campaignsOf(SELLER)}/${sent.id}`;
    const changed = await call<Campaign>('seller-owner', 'PUT', url, {
      ...terms(set, { keywords: [{ keyword: 'floor tile', bidPaise: '450' }] }),
      version: rejected.body.version,
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(changed.body.keywords.map((k) => k.keyword)).toEqual(['floor tile']);
  });

  it('pauses and resumes; Ops suspend it at once and only Ops reinstate it', async () => {
    const set = await market();
    const active = await live(set);
    const paused = await sellerMove(active, 'pause');
    expect(await liveBids()).toEqual([]);
    const resumed = await sellerMove(paused, 'resume');
    expect(await liveBids()).toHaveLength(2);

    expect((await opsMove(resumed, 'suspend')).status).toBe(422);
    const suspended = await opsMove(resumed, 'suspend', 'Misleading keyword.');
    expect(suspended.body).toMatchObject({
      status: 'suspended',
      suspendedReason: 'Misleading keyword.',
    });
    expect(await liveBids()).toEqual([]);
    const tried = await call('seller-owner', 'POST', `${campaignsOf(SELLER)}/${active.id}/status`, {
      move: 'resume',
      version: suspended.body.version,
    });
    expect(tried.status).toBe(409);
    expect(tried.body.error.code).toBe('INVALID_TRANSITION');
    const reinstated = await opsMove(suspended.body, 'reinstate');
    expect(reinstated.body).toMatchObject({ status: 'paused', suspendedReason: null });
    const again = await sellerMove(reinstated.body, 'resume');
    expect(again.status).toBe('active');

    // A stale version is refused; an ended campaign never comes back.
    await sellerMove(active, 'pause', 409);
    const ended = await sellerMove(again, 'end');
    expect(ended.status).toBe('ended');
    await sellerMove(ended, 'resume', 409);
  });

  it('keeps an approved campaign’s targets and lets its budget and bids change (D-R3-05-4)', async () => {
    const set = await market();
    const active = await live(set);
    const url = `${campaignsOf(SELLER)}/${active.id}`;
    const retarget = await call('seller-owner', 'PUT', url, {
      ...terms(set, { keywords: [{ keyword: 'marble', bidPaise: '500' }] }),
      version: active.version,
    });
    expect(retarget.status).toBe(409);
    expect(retarget.body.error.code).toBe('AD_CAMPAIGN_FROZEN');
    const richer = await call<Campaign>('seller-owner', 'PUT', url, {
      ...terms(set, {
        dailyBudgetPaise: '250000',
        keywords: [{ keyword: 'grey tile', bidPaise: '800' }],
      }),
      version: active.version,
    });
    expect(richer.status, JSON.stringify(richer.body)).toBe(200);
    expect(richer.body).toMatchObject({ status: 'active', dailyBudgetPaise: '250000' });
    expect((await liveBids()).find((b) => b.kind === 'keyword')?.bidPaise).toBe('800');
  });

  it('is reached only with the right permission, by the right kind of caller', async () => {
    const set = await market();
    await draft(set);
    expect((await call('staff-ops', 'GET', '/admin/ads/campaigns')).status).toBe(403);
    const queue = await call<Listed>('staff-admin', 'GET', '/admin/ads/campaigns');
    expect(queue.status).toBe(200);
    expect(queue.body.campaigns).toHaveLength(1);
    expect((await call('svc-web', 'GET', '/internal/ads/live-bids')).status).toBe(403);
    expect((await call('seller-owner', 'GET', '/internal/ads/live-bids')).status).toBe(403);
    const unknown = await click(signAdToken(fakePayload(), ADS_CLICK_KEY));
    expect(unknown.body).toEqual({ outcome: 'inactive', chargedPaise: '0' });
    const asSearch = await call('svc-search', 'POST', '/internal/ads/clicks', {
      token: 'x'.repeat(20),
      userAgent: null,
      navigated: true,
    });
    expect(asSearch.status).toBe(403);
  });
});

/** A well-signed token for a campaign that does not exist. */
const fakePayload = (): AdTokenPayload => ({
  v: 1,
  i: randomBytes(12).toString('base64url'),
  c: NONE('adc'),
  b: NONE('adb'),
  s: SELLER,
  p: NONE('prd'),
  u: 'nothing',
  k: '300',
  t: Date.parse('2026-10-13T06:00:00.000Z'),
  pl: 'search',
});

describe('clicks (§5, A6)', () => {
  it('are charged once per impression and once per shopper, ad and day', async () => {
    const set = await market();
    const c = await live(set);
    const t = token(c);
    expect((await click(t)).body).toEqual({ outcome: 'counted', chargedPaise: '400' });
    // The same impression again, from anywhere: a replay, which writes no second row.
    expect((await click(t, '198.51.100.7')).body.outcome).toBe('duplicate');
    // The same shopper's next impression of the ad, the same day.
    expect((await click(token(c))).body.outcome).toBe('duplicate');
    // Another shopper.
    expect((await click(token(c), '198.51.100.7')).body.outcome).toBe('counted');
    // The same shopper the next day.
    h.clock.advance(24 * 60 * 60_000);
    expect((await click(token(c))).body.outcome).toBe('counted');
    const rows = await clicksOf(c);
    expect(rows.map((r) => r.outcome).sort()).toEqual([
      'counted',
      'counted',
      'counted',
      'duplicate',
    ]);
    // Never the shopper's address, only keyed hashes.
    const stored = JSON.stringify(rows, (_, v: unknown) => (typeof v === 'bigint' ? `${v}` : v));
    expect(stored).not.toContain('203.0.113.9');
  });

  it('never charges bots, stale tokens, forged ones or a campaign that does not serve', async () => {
    const set = await market();
    const c = await live(set);
    expect((await click(token(c), '203.0.113.20', 'Googlebot/2.1')).body.outcome).toBe('bot');
    expect((await click(token(c), '203.0.113.21', null)).body.outcome).toBe('bot');
    const old = token(c);
    h.clock.advance(31 * 60_000);
    expect((await click(old, '203.0.113.22')).body.outcome).toBe('stale');
    const forged = await click(token(c, {}, Buffer.alloc(32, 1).toString('base64')));
    expect(forged.status).toBe(422);
    expect(forged.body).toMatchObject({ error: { code: 'AD_TOKEN_INVALID' } });
    const otherProduct = await click(token(c, { p: NONE('prd') }));
    expect(otherProduct.body.outcome).toBe('inactive');
    await sellerMove(c, 'pause');
    expect((await click(token(c), '203.0.113.23')).body.outcome).toBe('inactive');
    const day = await dayOf(c);
    expect(day?.spentPaise ?? 0n).toBe(0n);
  });

  it('never charges a click the shopper did not navigate to (an image or frame elsewhere)', async () => {
    const set = await market();
    const c = await live(set);
    const forced = await click(token(c), '203.0.113.30', BROWSER, false);
    expect(forced.body).toEqual({ outcome: 'bot', chargedPaise: '0' });
    expect((await dayOf(c))?.spentPaise ?? 0n).toBe(0n);
  });

  it('know the shopper by the address the services believe, whatever they name or send', async () => {
    const set = await market();
    const c = await live(set);
    // The load balancer appends the shopper's address; anything before it is the shopper's own.
    expect((await click(token(c), '192.0.2.201, 203.0.113.40')).body.outcome).toBe('counted');
    const spoofed = await click(token(c), '192.0.2.202, 203.0.113.40', OTHER_BROWSER);
    expect(spoofed.body.outcome).toBe('duplicate');
    // An IPv6 shopper by their /64, which they can rotate within.
    expect((await click(token(c), '2001:db8:5:6::1')).body.outcome).toBe('counted');
    expect((await click(token(c), '2001:db8:5:6::99')).body.outcome).toBe('duplicate');
    expect((await click(token(c), '2001:db8:5:7::1')).body.outcome).toBe('counted');
  });

  it('are limited per shopper, so one cannot flood them and starve another', async () => {
    const set = await market();
    const c = await live(set);
    // One after another, rotating the hop the shopper writes: the limit counts the trusted one.
    // (At once, the in-memory limiter's counter is read after it has counted them all.)
    const flood: Awaited<ReturnType<typeof click>>[] = [];
    for (let n = 0; n < 31; n += 1) {
      flood.push(await click(token(c), `192.0.2.${n}, 198.51.100.250`));
    }
    expect(flood.map((r) => r.status)).toEqual([...Array<number>(30).fill(200), 429]);
    const taken = flood.filter((r) => r.status === 200).map((r) => r.body.outcome);
    expect(taken.filter((o) => o === 'counted')).toHaveLength(1);
    expect(await clicksOf(c)).toHaveLength(30);
    expect((await click(token(c), '198.51.100.251')).body.outcome).toBe('counted');
  });

  it('charges no more than the bid stands at when the shopper clicks', async () => {
    const set = await market();
    const c = await live(set);
    const t = token(c, { k: '500' });
    const url = `${campaignsOf(SELLER)}/${c.id}`;
    const lowered = await call<Campaign>('seller-owner', 'PUT', url, {
      ...terms(set, { keywords: [{ keyword: 'grey tile', bidPaise: '350' }] }),
      version: c.version,
    });
    expect(lowered.status, JSON.stringify(lowered.body)).toBe(200);
    // The bid keeps its id: the token Search issued before still names it, charged at the bid now.
    expect(lowered.body.keywords[0]!.id).toBe(c.keywords[0]!.id);
    expect((await click(t)).body).toEqual({ outcome: 'counted', chargedPaise: '350' });
    const after = token(lowered.body, { k: '500' });
    const fresh = await click(after, '198.51.100.9');
    expect(fresh.body).toEqual({ outcome: 'counted', chargedPaise: '350' });
  });

  it('stops charging a shopper past 20 clicks a day, whatever agent or address they name', async () => {
    const set = await market();
    const c = await live(set);
    await seedCounted('203.0.113.9', MAX_SHOPPER_CLICKS_A_DAY);
    expect((await click(token(c))).body.outcome).toBe('limit');
    const rotated = await click(token(c), '192.0.2.203, 203.0.113.9', OTHER_BROWSER);
    expect(rotated.body.outcome).toBe('limit');
    expect((await click(token(c), '198.51.100.4')).body.outcome).toBe('counted');
  });

  it('hold the cap when the shopper clicks two campaigns at once', async () => {
    const set = await market();
    const one = await live(set);
    const two = await live(set, { name: 'Grey tiles weekend' });
    await seedCounted('203.0.113.60', MAX_SHOPPER_CLICKS_A_DAY - 1);
    const both = await Promise.all([
      click(token(one), '203.0.113.60'),
      click(token(two), '203.0.113.60'),
    ]);
    expect(both.map((r) => r.body.outcome).sort()).toEqual(['counted', 'limit']);
  });

  it('charge a campaign at most 5 clicks a day from one network, however it rotates addresses', async () => {
    const set = await market();
    const c = await live(set);
    const other = await live(set, { name: 'Grey tiles weekend' });
    // Five addresses of one IPv4 /24, each a shopper of its own: counted; the sixth is not.
    for (let n = 1; n <= MAX_NETWORK_CLICKS_A_DAY; n += 1) {
      expect((await click(token(c), `203.0.113.${n}`)).body.outcome).toBe('counted');
    }
    const sixth = await click(token(c), '203.0.113.77');
    expect(sixth.body).toEqual({ outcome: 'network_limit', chargedPaise: '0' });
    // An IPv6 network by its /48, whichever /64 within it.
    for (let n = 1; n <= MAX_NETWORK_CLICKS_A_DAY; n += 1) {
      expect((await click(token(c), `2001:db8:7:${n}::1`)).body.outcome).toBe('counted');
    }
    expect((await click(token(c), '2001:db8:7:99::1')).body.outcome).toBe('network_limit');
    // Another network, another campaign and the next day count on their own.
    expect((await click(token(c), '203.0.114.1')).body.outcome).toBe('counted');
    expect((await click(token(c), '2001:db8:8:1::1')).body.outcome).toBe('counted');
    expect((await click(token(other), '203.0.113.78')).body.outcome).toBe('counted');
    expect(await dayOf(c)).toMatchObject({ clicks: 12, spentPaise: 4_800n });
    h.clock.advance(24 * 60 * 60_000);
    expect((await click(token(c), '203.0.113.79')).body.outcome).toBe('counted');
    // Each click keeps a keyed hash of its network, never the network itself.
    const rows = await clicksOf(c);
    expect(rows.every((r) => typeof r.networkKey === 'string')).toBe(true);
    expect(JSON.stringify(rows.map((r) => r.networkKey))).not.toMatch(/203\.0\.113|2001:db8/);
  });
});

describe('the day’s budget under concurrent clicks (A7)', () => {
  it('is never passed, and the spend is exactly the counted clicks’ prices', async () => {
    const set = await market();
    const c = await live(set, {
      dailyBudgetPaise: '1000',
      keywords: [{ keyword: 'grey tile', bidPaise: '300' }],
      categories: [],
    });
    const shopper = (n: number) => `10.0.${n >> 8}.${n & 255}`;
    const results = await Promise.all(
      Array.from({ length: 50 }, (_, n) => click(token(c, { k: '300' }), shopper(n))),
    );
    const counted = results.filter((r) => r.body.outcome === 'counted');
    expect(counted).toHaveLength(3);
    expect(results.filter((r) => r.body.outcome === 'budget')).toHaveLength(47);
    const day = await dayOf(c);
    expect(day).toMatchObject({ spentPaise: 900n, budgetPaise: 1000n, clicks: 3 });
    // Exhausted, it leaves the live bids (less than ₹2 left).
    expect((await liveBids()).filter((b) => b.campaignId === c.id)).toEqual([]);
  });

  it('holds for any prices and budgets (property, concurrent)', async () => {
    const set = await market();
    let seed = 7;
    const next = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % n;
    };
    for (let run = 0; run < 4; run += 1) {
      const budget = 200 + next(4_000);
      const c = await live(set, {
        name: `Budget run ${run}`,
        dailyBudgetPaise: String(Math.max(budget, 1_000)),
        keywords: [{ keyword: `grey tile ${run}`, bidPaise: '1000' }],
        categories: [],
      });
      const clicks = await Promise.all(
        Array.from({ length: 30 }, (_, n) =>
          click(token(c, { k: String(200 + next(800)) }), `10.${run}.${n}.1`),
        ),
      );
      const charged = clicks.reduce((sum, r) => sum + BigInt(r.body.chargedPaise), 0n);
      const day = await dayOf(c);
      expect(day!.spentPaise).toBe(charged);
      expect(day!.spentPaise <= day!.budgetPaise).toBe(true);
      expect(day!.clicks).toBe(clicks.filter((r) => r.body.outcome === 'counted').length);
    }
  });

  it('keeps a token issued before a budget change chargeable: the bids keep their ids', async () => {
    const set = await market();
    const c = await live(set);
    const before = token(c);
    const url = `${campaignsOf(SELLER)}/${c.id}`;
    const richer = await call<Campaign>('seller-owner', 'PUT', url, {
      ...terms(set, { dailyBudgetPaise: '200000' }),
      version: c.version,
    });
    expect(richer.status, JSON.stringify(richer.body)).toBe(200);
    expect(richer.body.keywords.map((k) => k.id)).toEqual(c.keywords.map((k) => k.id));
    expect(richer.body.categories.map((k) => k.id)).toEqual(c.categories.map((k) => k.id));
    expect((await click(before)).body).toEqual({ outcome: 'counted', chargedPaise: '400' });
  });

  it('follows a budget lowered during the day, never below what is spent', async () => {
    const set = await market();
    const c = await live(set);
    expect((await click(token(c))).body.outcome).toBe('counted');
    const lowered = await call<Campaign>('seller-owner', 'PUT', `${campaignsOf(SELLER)}/${c.id}`, {
      ...terms(set, { dailyBudgetPaise: '500' }),
      version: c.version,
    });
    expect(lowered.status, JSON.stringify(lowered.body)).toBe(200);
    expect(lowered.body.today).toMatchObject({ spentPaise: '400', budgetPaise: '500' });
    const t = token(lowered.body, { b: lowered.body.keywords[0]!.id });
    const next = await click(t, '198.51.100.1');
    expect(next.body.outcome).toBe('budget');
  });

  it('holds a budget cut against the day’s first click that read the campaign before it', async () => {
    const set = await market();
    const c = await live(set);
    const cut = await call<Campaign>('seller-owner', 'PUT', `${campaignsOf(SELLER)}/${c.id}`, {
      ...terms(set, { dailyBudgetPaise: '500' }),
      version: c.version,
    });
    expect(cut.status, JSON.stringify(cut.body)).toBe(200);
    // Today's row carries the cut before the day has a click...
    expect(await dayOf(c)).toMatchObject({ budgetPaise: 500n, spentPaise: 0n, clicks: 0 });
    // ...so a click that read the old budget, and writes the day's row with it, finds it there.
    await h.service.db
      .insert(adsCampaignDays)
      .values({ campaignId: c.id, day: today(), budgetPaise: 100_000n, spentPaise: 0n, clicks: 0 })
      .onConflictDoNothing();
    expect((await click(token(c))).body.outcome).toBe('counted');
    expect((await click(token(c), '198.51.100.1')).body.outcome).toBe('budget');
    expect(await dayOf(c)).toMatchObject({ budgetPaise: 500n, spentPaise: 400n });
  });
});

describe('the month’s statement (§5, A8)', () => {
  /** Counted clicks of the campaign at these prices, each from another shopper. */
  async function clicks(c: Campaign, prices: readonly number[]) {
    for (const [n, k] of prices.entries()) {
      const res = await click(token(c, { k: String(k) }), `192.0.2.${n + 1}`);
      expect(res.body.outcome).toBe('counted');
    }
  }

  it('is the counted clicks × prices with 18% GST, invoiced once by Payments', async () => {
    const set = await market();
    const c = await live(set);
    await clicks(c, [400, 350, 500, 275]);
    // Not counted: a bot and a duplicate.
    await click(token(c), '192.0.2.1');
    await click(token(c), '192.0.2.99', 'curl/8.4.0');
    // November's clicks wait for November's statement; October's is written from 4 November.
    h.clock.set(new Date('2026-11-04T06:00:00.000Z'));
    expect((await click(token(c), '192.0.2.50')).body.outcome).toBe('counted');
    const finance = await call<{ written: number; issued: number; pending: number }>(
      'staff-admin',
      'POST',
      '/admin/ads/statements/issue',
    );
    expect(finance.body).toEqual({ written: 1, issued: 1, pending: 0 });
    const [issued] = [...h.adInvoices.issued.values()];
    expect(issued).toMatchObject({
      payeeRef: SELLER,
      month: '2026-10',
      clicks: 4,
      taxablePaise: 1_525n,
      gstPaise: 275n,
      description: 'Sponsored placement: 4 clicks in October 2026',
    });
    // Run again: nothing new, nothing sent twice.
    const again = await call('staff-admin', 'POST', '/admin/ads/statements/issue');
    expect(again.body).toEqual({ written: 0, issued: 0, pending: 0 });
    expect(h.adInvoices.calls).toBe(1);

    const seen = await call<{ statements: Statement[] }>(
      'seller-books',
      'GET',
      `/v1/orgs/${SELLER}/ads/statements`,
    );
    expect(seen.body.statements).toEqual([
      expect.objectContaining({
        month: '2026-10',
        clicks: 4,
        taxablePaise: '1525',
        gstPaise: '275',
        totalPaise: '1800',
        status: 'issued',
        invoiceNumber: 'PF/2627/000001',
        recoveredPaise: '0',
        lines: [{ campaignId: c.id, name: 'Grey tiles week', clicks: 4, taxablePaise: '1525' }],
      }),
    ]);
    h.adInvoices.recovered.set(seen.body.statements[0]!.id, 1_800n);
    const after = await call<{ statements: Statement[] }>(
      'seller-books',
      'GET',
      `/v1/orgs/${SELLER}/ads/statements`,
    );
    expect(after.body.statements[0]?.recoveredPaise).toBe('1800');
    const member = await call('seller-member', 'GET', `/v1/orgs/${SELLER}/ads/statements`);
    expect(member.status).toBe(403);
    expect((await call('staff-ops', 'POST', '/admin/ads/statements/issue')).status).toBe(403);
  });

  it('waits while Payments is down and is sent once it answers', async () => {
    const set = await market();
    const c = await live(set);
    await clicks(c, [300, 300]);
    h.clock.set(new Date('2026-11-04T00:30:00.000Z'));
    h.adInvoices.down = true;
    const waiting = await statementsJob().issueDue();
    expect(waiting).toEqual({ written: 1, issued: 0, pending: 1 });
    const pending = await call<{ statements: Statement[] }>(
      'seller-books',
      'GET',
      `/v1/orgs/${SELLER}/ads/statements`,
    );
    expect(pending.body.statements[0]).toMatchObject({ status: 'pending', recoveredPaise: '0' });
    h.adInvoices.down = false;
    expect(await statementsJob().issueDue()).toEqual({ written: 0, issued: 1, pending: 0 });
    expect(h.adInvoices.issued.size).toBe(1);
    const [sent] = [...h.adInvoices.issued.values()];
    expect(sent).toMatchObject({ taxablePaise: 600n, gstPaise: 108n });
  });
});

describe('a month’s grace before its statement, and Ops’ void of a disputed day (§5)', () => {
  const clicked = async (c: Campaign, address: string) =>
    expect((await click(token(c), address)).body.outcome).toBe('counted');
  const voidOf = (c: Campaign, day: string, reason: string, as = 'staff-admin') =>
    call<{ campaignId: string; day: string; clicks: number; amountPaise: string }>(
      as,
      'POST',
      `/admin/ads/campaigns/${c.id}/days/${day}/void`,
      { reason },
    );

  it('writes a month’s statement only from the 4th IST day of the next', async () => {
    const set = await market();
    const c = await live(set);
    await clicked(c, '203.0.113.1');
    // 3 November, 23:59 IST: October's clicks may still be voided.
    h.clock.set(new Date('2026-11-03T18:29:00.000Z'));
    expect(await statementsJob().issueDue()).toEqual({ written: 0, issued: 0, pending: 0 });
    // 4 November, 00:00 IST.
    h.clock.set(new Date('2026-11-03T18:30:00.000Z'));
    expect(await statementsJob().issueDue()).toEqual({ written: 1, issued: 1, pending: 0 });
  });

  it('voids the day’s counted clicks and gives its spend back, audited with who and why', async () => {
    const set = await market();
    const c = await live(set, {
      dailyBudgetPaise: '1000',
      keywords: [{ keyword: 'grey tile', bidPaise: '400' }],
      categories: [],
    });
    await clicked(c, '203.0.113.1');
    await clicked(c, '198.51.100.1');
    expect((await click(token(c), '192.0.2.1')).body.outcome).toBe('budget');
    const day = today();
    // Only Ops who manage ads, and with a reason.
    expect((await voidOf(c, day, 'Click farm.', 'staff-ops')).status).toBe(403);
    expect((await voidOf(c, day, 'no')).status).toBe(400);
    const voided = await voidOf(c, day, 'Clicks from one click farm.');
    expect(voided.status, JSON.stringify(voided.body)).toBe(200);
    expect(voided.body).toEqual({ campaignId: c.id, day, clicks: 2, amountPaise: '800' });
    expect(await dayOf(c)).toMatchObject({ budgetPaise: 1000n, spentPaise: 0n, clicks: 0 });
    expect((await clicksOf(c)).map((r) => r.outcome).sort()).toEqual(['budget', 'void', 'void']);
    const [audit] = await h.service.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.aggregateId, c.id), eq(auditLog.action, 'ads.day.voided')));
    expect(audit).toMatchObject({
      actorType: 'staff',
      actorId: 'usr_01M4T0000000000000000STAFF',
      after: expect.objectContaining({
        day,
        clicks: 2,
        amountPaise: '800',
        reason: 'Clicks from one click farm.',
      }),
    });
    // The day serves again; only its clicks after the void are invoiced.
    await clicked(c, '192.0.2.2');
    h.clock.set(new Date('2026-11-04T06:00:00.000Z'));
    expect(await statementsJob().issueDue()).toEqual({ written: 1, issued: 1, pending: 0 });
    const [sent] = [...h.adInvoices.issued.values()];
    expect(sent).toMatchObject({ clicks: 1, taxablePaise: 400n });
  });

  it('gives a voided day’s budget back, never its visits or its places under the caps', async () => {
    const set = await market();
    const c = await live(set);
    const other = await live(set, { name: 'Grey tiles weekend' });
    // Five shoppers of one /24 reach the network's cap; the first has 19 other clicks today.
    await seedCounted('203.0.113.1', MAX_SHOPPER_CLICKS_A_DAY - 1);
    for (let n = 1; n <= MAX_NETWORK_CLICKS_A_DAY; n += 1) await clicked(c, `203.0.113.${n}`);
    const day = today();
    const voided = await voidOf(c, day, 'Clicks from one click farm.');
    expect(voided.status, JSON.stringify(voided.body)).toBe(200);
    expect(voided.body).toMatchObject({ clicks: MAX_NETWORK_CLICKS_A_DAY, amountPaise: '2000' });
    // A voided shopper's next impression of the ad is the visit they already made.
    const repeat = await click(token(c), '203.0.113.2');
    expect(repeat.body).toEqual({ outcome: 'duplicate', chargedPaise: '0' });
    // The network's voided clicks still fill its cap for the campaign today.
    const sameNetwork = await click(token(c), '203.0.113.77');
    expect(sameNetwork.body).toEqual({ outcome: 'network_limit', chargedPaise: '0' });
    // The shopper's voided click still counts toward their 20 a day, on any campaign.
    const capped = await click(token(other), '203.0.113.1');
    expect(capped.body).toEqual({ outcome: 'limit', chargedPaise: '0' });
    // Others are charged again, within the budget the void gave back.
    await clicked(c, '198.51.100.1');
    expect(await dayOf(c)).toMatchObject({ spentPaise: 400n, clicks: 1 });
    const outcomes = (await clicksOf(c)).map((r) => r.outcome);
    expect(outcomes.filter((o) => o === 'void')).toHaveLength(MAX_NETWORK_CLICKS_A_DAY);
    expect(outcomes.filter((o) => o === 'counted')).toHaveLength(1);
  });

  it('refuses a void once the day’s month has a statement, and a day without clicks', async () => {
    const set = await market();
    const c = await live(set);
    await clicked(c, '203.0.113.1');
    const day = today();
    h.clock.set(new Date('2026-11-04T06:00:00.000Z'));
    expect((await statementsJob().issueDue()).written).toBe(1);
    const late = await call(
      'staff-admin',
      'POST',
      `/admin/ads/campaigns/${c.id}/days/${day}/void`,
      {
        reason: 'Reported after the invoice.',
      },
    );
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('AD_DAY_INVOICED');
    expect((await clicksOf(c)).map((r) => r.outcome)).toEqual(['counted']);
    expect((await voidOf(c, '2026-11-04', 'Nothing happened that day.')).status).toBe(404);
  });
});

describe('the statement run’s audit', () => {
  it('names the staff member who ran it, or the job', async () => {
    const set = await market();
    const c = await live(set);
    expect((await click(token(c), '203.0.113.1')).body.outcome).toBe('counted');
    h.clock.set(new Date('2026-11-04T06:00:00.000Z'));
    h.adInvoices.down = true;
    const ran = await call('staff-admin', 'POST', '/admin/ads/statements/issue');
    expect(ran.body).toEqual({ written: 1, issued: 0, pending: 1 });
    h.adInvoices.down = false;
    expect(await statementsJob().issueDue()).toEqual({ written: 0, issued: 1, pending: 0 });
    const audits = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.aggregateType, 'ad_statement'));
    expect(audits.map((a) => [a.action, a.actorType, a.actorId]).sort()).toEqual([
      ['ads.statement.issued', 'system', null],
      ['ads.statement.written', 'staff', 'usr_01M4T0000000000000000STAFF'],
    ]);
  });
});

/** The statements as the server's job runs them, on the app's own dependencies. */
const statementsJob = () => coreModules(h.deps).ads.statements;

describe('the least bid Search prices at (R3-31)', () => {
  it('comes with the live bids, as the setting in force says', async () => {
    const read = () =>
      call<{ bids: LiveBid[]; minBidPaise: string }>(
        'svc-search',
        'GET',
        '/internal/ads/live-bids',
      );
    expect((await read()).body.minBidPaise).toBe('200');
    const setting = SETTING_DEFINITIONS.find((d) => d.key === 'ads.bids.min_paise')!;
    const permissions: Permission[] = ['config:manage', 'config:activate', editPermission(setting)];
    const row = await h.deps.settings.create(
      setting.key,
      { value: 50, validFrom: new Date(h.clock.now().getTime() + 24 * 60 * 60_000) },
      { id: 'usr_ads_floor_author', permissions },
    );
    if (row.status === 'draft') {
      // A6: an amount a second person activates is previewed first (R3-37).
      await previewDrafts(h, { settings: [row.id] });
      await h.deps.settings.activate(row.id, { id: 'usr_ads_floor_second', permissions });
    }
    expect((await read()).body.minBidPaise).toBe('200');
    h.clock.advance(2 * 24 * 60 * 60_000);
    const later = await read();
    expect(later.status, JSON.stringify(later.body)).toBe(200);
    expect(later.body.minBidPaise).toBe('50');
  });
});
