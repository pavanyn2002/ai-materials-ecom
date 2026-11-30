// Referrals and trade points end to end (docs/design/growth.md): a customer's referral rewarded
// once the referred person's first order is paid out to its seller (G2), with the refusals of G1;
// a vendor's referral at the referred vendor's first paid-out job; trade points earned on a
// released order, redeemed as an owned coupon (G4), given back when it goes unused and expiring
// oldest first (G3); Ops' review and the programme's versions (G6).
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { coreModules } from '../src/app';
import {
  growthPointAccounts,
  growthPoints,
  growthReferrals,
  outboxEvents,
  pricingPromotions,
} from './schema';
import { ORG_A, ORG_T, ORG_V2, PRINCIPALS, startHarness, type Harness } from './harness';
import { marketplaceFixtures } from './marketplace-fixtures';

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

const DAY_MS = 86_400_000;
const userOf = (name: string) => (PRINCIPALS[name] as { userId: string }).userId;
const REFERRER = 'outsider';
const CUSTOMER = 'household-owner';
const growth = () => coreModules(h.deps).growth;

async function codeOf(name: string) {
  const res = await h.client(name).GET('/v1/me/referral');
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!;
}

const claim = (name: string, code: string) =>
  h.client(name).POST('/v1/me/referral/claim', { body: { code } });

const ownedCoupons = (ownerRef: string) =>
  h.service.db.select().from(pricingPromotions).where(eq(pricingPromotions.ownerRef, ownerRef));

/** The two-seller checkout paid, delivered, past its return window and paid out to sellers. */
async function releasedCheckout() {
  const set = await m.paidCheckout();
  await m.accept(set.tileOrder);
  await m.accept(set.adhesiveOrder);
  await m.carry('2026-10-16T10:30:00.000Z');
  h.clock.set(new Date('2026-10-24T10:00:00.000Z'));
  await m.commerce().sweep();
  for (const id of [set.tileOrder, set.adhesiveOrder]) {
    const row = await m.order(id);
    await m.paymentEvent('payments.hold.released.v1', {
      holdId: row.holdId,
      purposeRef: id,
      payoutIds: [`pay_01M4T0000000000000000${id.slice(-5)}`],
    });
    expect((await m.order(id)).status).toBe('released');
  }
  return set;
}

describe('a customer referral (G1, G2)', () => {
  it('rewards both people once the referred person’s first order is paid out', async () => {
    const mine = await codeOf(REFERRER);
    expect(mine).toMatchObject({
      kind: 'customer',
      referrals: [],
      terms: { rewardPaise: '25000', minOrderPaise: '200000', points: null },
    });
    expect((await codeOf(REFERRER)).code).toBe(mine.code);

    const used = await claim(CUSTOMER, mine.code.toLowerCase());
    expect(used.response.status, JSON.stringify(used.error)).toBe(200);
    expect(used.data).toMatchObject({ kind: 'customer', status: 'attributed' });
    // The same claim again answers the same referral; the referrer sees its state, not the person.
    expect((await claim(CUSTOMER, mine.code)).data?.id).toBe(used.data!.id);
    expect((await codeOf(REFERRER)).referrals).toEqual([
      expect.objectContaining({ id: used.data!.id, status: 'attributed' }),
    ]);

    const set = await releasedCheckout();
    const [row] = await h.service.db.select().from(growthReferrals);
    expect(row).toMatchObject({ status: 'rewarded', flag: null });
    const [referrerCoupon] = await ownedCoupons(userOf(REFERRER));
    const [referredCoupon] = await ownedCoupons(userOf(CUSTOMER));
    expect(referrerCoupon).toMatchObject({
      id: row!.referrerCouponId,
      kind: 'coupon',
      status: 'active',
      benefitPaise: 25_000n,
      minGoodsPaise: 200_000n,
      totalUses: 1,
      perCustomer: 1,
    });
    expect(referredCoupon?.id).toBe(row!.referredCouponId);
    const events = await h.service.db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.type, 'growth.referral.rewarded.v1'));
    expect(events.map((e) => (e.envelope as { data: unknown }).data)).toEqual([
      {
        referralId: row!.id,
        kind: 'customer',
        referrerRef: userOf(REFERRER),
        referredRef: userOf(CUSTOMER),
      },
    ]);

    // Each sees their own coupon to use; nobody else's.
    const mineToUse = await m.customer().GET('/v1/me/coupons');
    expect(mineToUse.data?.coupons).toEqual([
      expect.objectContaining({ code: referredCoupon!.code, amountPaise: '25000' }),
    ]);
    // The referred person's coupon applies in their own cart; nobody else's.
    await m.addToCart(set.tiles, 2, set.tileOffer);
    const typed = await m.customer().PUT('/v1/cart/coupon', {
      body: { code: referredCoupon!.code! },
    });
    expect(typed.data).toMatchObject({ coupon: { refusal: null }, discountPaise: '25000' });
    const theirs = await m.customer().PUT('/v1/cart/coupon', {
      body: { code: referrerCoupon!.code! },
    });
    expect(theirs.data?.coupon?.refusal).toBe('COUPON_NOT_YOURS');
  });

  it('refuses oneself, an unknown code, an existing account and a second referral', async () => {
    const mine = await codeOf(REFERRER);
    const other = await codeOf('trade-owner');
    expect((await claim(REFERRER, mine.code)).error).toMatchObject({
      error: { code: 'REFERRAL_SELF' },
    });
    expect((await claim(CUSTOMER, 'ZZZZZZZZ')).response.status).toBe(404);
    expect((await claim(CUSTOMER, 'not-a-code')).response.status).toBe(400);
    h.subjects.set(userOf(CUSTOMER), {
      createdAt: new Date(h.clock.now().getTime() - 8 * DAY_MS),
      orgKind: null,
    });
    expect((await claim(CUSTOMER, mine.code)).error).toMatchObject({
      error: { code: 'REFERRAL_EXISTING_ACCOUNT' },
    });
    h.subjects.clear();
    expect((await claim(CUSTOMER, mine.code)).response.status).toBe(200);
    // `trade-owner` is the same person as the customer: their code is theirs, and one is enough.
    expect((await claim(CUSTOMER, other.code)).error).toMatchObject({
      error: { code: 'REFERRAL_SELF' },
    });
    expect((await claim('org-member', mine.code)).response.status).toBe(200);
    const late = await codeOf('vendor-two');
    expect((await claim('org-member', late.code)).error).toMatchObject({
      error: { code: 'REFERRAL_TAKEN' },
    });
  });
});

describe('a vendor referral (G2)', () => {
  it('rewards the referring vendor at the referred vendor’s first paid-out job', async () => {
    const theirs = await h.client('org-owner').GET('/v1/orgs/{orgId}/referral', {
      params: { path: { orgId: ORG_A } },
    });
    expect(theirs.data).toMatchObject({ kind: 'vendor' });
    // A household cannot take part; the referred vendor claims for its organisation.
    const wrong = await h.client('vendor-two').POST('/v1/me/referral/claim', {
      body: { code: theirs.data!.code },
    });
    expect(wrong.error).toMatchObject({ error: { code: 'REFERRAL_WRONG_KIND' } });
    h.subjects.set(ORG_V2, { createdAt: h.clock.now(), orgKind: 'vendor', memberIds: [] });
    const used = await h.client('vendor-two').POST('/v1/orgs/{orgId}/referral/claim', {
      params: { path: { orgId: ORG_V2 } },
      body: { code: theirs.data!.code },
    });
    expect(used.response.status, JSON.stringify(used.error)).toBe(200);
    await h.service.db.transaction((tx) =>
      growth().onJobReleased(tx, { vendorOrgId: ORG_V2, ref: 'qjb_01M4T00000000000000000JOB1' }),
    );
    const [row] = await h.service.db.select().from(growthReferrals);
    expect(row).toMatchObject({
      kind: 'vendor',
      status: 'rewarded',
      qualifiedBy: 'qjb_01M4T00000000000000000JOB1',
    });
    expect(await ownedCoupons(userOf('org-owner'))).toEqual([
      expect.objectContaining({ id: row!.referrerCouponId, benefitPaise: 100_000n }),
    ]);
    // Paid out again: nothing more.
    await h.service.db.transaction((tx) =>
      growth().onJobReleased(tx, { vendorOrgId: ORG_V2, ref: 'qjb_01M4T00000000000000000JOB2' }),
    );
    expect(await ownedCoupons(userOf('org-owner'))).toHaveLength(1);
  });
});

describe('trade points (G3, G4)', () => {
  const trade = () => h.client('trade-owner');
  const points = async () =>
    (await trade().GET('/v1/orgs/{orgId}/points', { params: { path: { orgId: ORG_T } } })).data!;
  const redeem = (n: number) =>
    trade().POST('/v1/orgs/{orgId}/points/redeem', {
      params: { path: { orgId: ORG_T } },
      body: { points: n },
    });
  const earn = (orderId: string, paidGoodsPaise: bigint) =>
    h.service.db.transaction((tx) =>
      growth().onOrderReleased(tx, {
        orderId,
        customerId: userOf('trade-owner'),
        buyerOrgId: ORG_T,
        paidGoodsPaise,
      }),
    );

  it('earns on released orders, redeems as an owned coupon, gives back an unused one, expires', async () => {
    const expires = new Date(h.clock.now());
    expires.setUTCMonth(expires.getUTCMonth() + 12);
    await earn('mto_01M4T0000000000000000ORD01', 1_234_500n);
    await earn('mto_01M4T0000000000000000ORD01', 1_234_500n);
    const earned = await points();
    expect(earned).toMatchObject({ balance: 123, pointValuePaise: '100', minRedeemPoints: 100 });
    expect(earned.nextExpiry).toEqual({ points: 123, at: expires.toISOString() });

    expect((await redeem(50)).error).toMatchObject({ error: { code: 'POINTS_TOO_FEW' } });
    expect((await redeem(500)).error).toMatchObject({ error: { code: 'POINTS_SHORT' } });
    const done = await redeem(100);
    expect(done.response.status, JSON.stringify(done.error)).toBe(201);
    expect(done.data).toMatchObject({ points: 100, amountPaise: '10000', minGoodsPaise: '50000' });
    expect((await points()).balance).toBe(23);
    const [coupon] = await ownedCoupons(userOf('trade-owner'));
    expect(coupon).toMatchObject({ code: done.data!.couponCode, benefitPaise: 10_000n });

    // Unused while it runs: nothing comes back; past its 30 days: all of it, once.
    expect(await growth().sweep()).toBe(0);
    h.clock.advance(31 * DAY_MS);
    expect(await growth().sweep()).toBe(1);
    expect(await growth().sweep()).toBe(0);
    expect((await points()).balance).toBe(123);

    // A year on, the lot expires: restored points count as never used.
    h.clock.set(new Date(expires.getTime() + 1));
    expect(await growth().sweep()).toBe(1);
    const expired = await points();
    expect(expired.balance).toBe(0);
    expect(expired.movements.map((mv) => [mv.reason, mv.delta])).toEqual([
      ['expired', -123],
      ['restored', 100],
      ['redeemed', -100],
      ['earned', 123],
    ]);
    const [account] = await h.service.db
      .select()
      .from(growthPointAccounts)
      .where(eq(growthPointAccounts.orgId, ORG_T));
    const sum = (
      await h.service.db.select().from(growthPoints).where(eq(growthPoints.orgId, ORG_T))
    ).reduce((s, mv) => s + mv.delta, 0);
    expect(account?.balance).toBe(sum);
  });

  it('rewards both trade accounts of a trade referral with points', async () => {
    const theirs = await trade().GET('/v1/orgs/{orgId}/referral', {
      params: { path: { orgId: ORG_T } },
    });
    expect(theirs.data).toMatchObject({ kind: 'trade' });
    const NEW_FIRM = 'org_01M4T000000000000000NEWFRM';
    await growth().claim(
      theirs.data!.code,
      { kind: 'trade', userId: userOf(REFERRER), orgId: NEW_FIRM, memberOf: [] },
      { userId: userOf(REFERRER) },
    );
    // Too small an order does not qualify it; a big enough one does.
    const order = (id: string, paise: bigint) =>
      h.service.db.transaction((tx) =>
        growth().onOrderReleased(tx, {
          orderId: id,
          customerId: userOf(REFERRER),
          buyerOrgId: NEW_FIRM,
          paidGoodsPaise: paise,
        }),
      );
    await order('mto_01M4T0000000000000000SMALL', 100_000n);
    expect((await h.service.db.select().from(growthReferrals))[0]?.status).toBe('attributed');
    await order('mto_01M4T00000000000000000BIG1', 300_000n);
    expect((await h.service.db.select().from(growthReferrals))[0]?.status).toBe('rewarded');
    const referral = await h.service.db
      .select()
      .from(growthPoints)
      .where(and(eq(growthPoints.reason, 'referral')));
    expect(referral.map((r) => [r.orgId, r.delta]).sort()).toEqual(
      [
        [NEW_FIRM, 250],
        [ORG_T, 250],
      ].sort(),
    );
  });
});

describe('the review’s cases (G1, G6, H2)', () => {
  it('refuses an organisation its own code, and one that shares a member with the referrer', async () => {
    const own = await h.client('trade-owner').GET('/v1/orgs/{orgId}/referral', {
      params: { path: { orgId: ORG_T } },
    });
    const self = await h.client('trade-owner').POST('/v1/orgs/{orgId}/referral/claim', {
      params: { path: { orgId: ORG_T } },
      body: { code: own.data!.code },
    });
    expect(self.error).toMatchObject({ error: { code: 'REFERRAL_SELF' } });
    // A new firm whose members include the code's sharer is the same people.
    const FIRM = 'org_01M4T000000000000000NEWFRM';
    h.subjects.set(FIRM, {
      createdAt: h.clock.now(),
      orgKind: 'trade_buyer',
      memberIds: [userOf('trade-owner'), userOf(REFERRER)],
    });
    await expect(
      growth().claim(
        own.data!.code,
        { kind: 'trade', userId: userOf(REFERRER), orgId: FIRM, memberOf: [] },
        { userId: userOf(REFERRER) },
      ),
    ).rejects.toMatchObject({ code: 'REFERRAL_SELF' });
    // Identity says it is a vendor, whatever the session says.
    h.subjects.set(FIRM, { createdAt: h.clock.now(), orgKind: 'vendor', memberIds: [] });
    await expect(
      growth().claim(
        own.data!.code,
        { kind: 'trade', userId: userOf(REFERRER), orgId: FIRM, memberOf: [] },
        { userId: userOf(REFERRER) },
      ),
    ).rejects.toMatchObject({ code: 'REFERRAL_WRONG_KIND' });
  });

  it('rewards at the terms the code was used under, after Ops change them', async () => {
    const mine = await codeOf(REFERRER);
    await claim(CUSTOMER, mine.code);
    const ops = h.client('staff-admin');
    const now = await ops.GET('/admin/growth/settings');
    await ops.PUT('/admin/growth/settings', {
      body: { ...now.data!, customerRewardPaise: '10000' },
    });
    await h.service.db.transaction((tx) =>
      growth().onOrderReleased(tx, {
        orderId: 'mto_01M4T00000000000000000BIG1',
        customerId: userOf(CUSTOMER),
        buyerOrgId: null,
        paidGoodsPaise: 300_000n,
      }),
    );
    const [coupon] = await ownedCoupons(userOf(CUSTOMER));
    expect(coupon?.benefitPaise).toBe(25_000n);
    // The referral kept the programme in force when the code was used (configuration.md C3).
    const [referral] = await h.service.db.select().from(growthReferrals);
    expect(referral?.settingRefs).toHaveLength(9);
    expect(referral?.settingRefs?.[0]).toEqual({
      key: 'growth.referrals.customer_reward_paise',
      rowId: null,
      value: 25_000,
    });
  });

  it('never lets a failing growth step undo the release it runs in', async () => {
    const mine = await codeOf(REFERRER);
    await claim(CUSTOMER, mine.code);
    // The reward cannot be made (its coupon's owner is not a person): growth fails inside.
    await h.service.db
      .update(growthReferrals)
      .set({ referrerUserId: 'not-a-user' })
      .where(eq(growthReferrals.referredUserId, userOf(CUSTOMER)));
    await h.service.db.execute(
      sql`alter table pricing_promotions add constraint test_owner_ck check (owner_ref is null or owner_ref like 'usr_%') not valid`,
    );
    try {
      const outcome = await h.service.db.transaction(async (tx) => {
        await growth().onOrderReleased(tx, {
          orderId: 'mto_01M4T00000000000000000BIG1',
          customerId: userOf(CUSTOMER),
          buyerOrgId: null,
          paidGoodsPaise: 300_000n,
        });
        return 'released';
      });
      expect(outcome).toBe('released');
      expect((await h.service.db.select().from(growthReferrals))[0]?.status).toBe('attributed');
    } finally {
      await h.service.db.execute(sql`alter table pricing_promotions drop constraint test_owner_ck`);
    }
  });
});

describe('Ops (§4, G6)', () => {
  it('voids a referral before its reward and keeps the programme in versions', async () => {
    const mine = await codeOf(REFERRER);
    const used = await claim(CUSTOMER, mine.code);
    const ops = h.client('staff-admin');
    const listed = await ops.GET('/admin/growth/referrals', {
      params: { query: { status: 'attributed' } },
    });
    expect(listed.data?.referrals).toEqual([
      expect.objectContaining({ id: used.data!.id, referredUserId: userOf(CUSTOMER) }),
    ]);
    const voided = await ops.POST('/admin/growth/referrals/{id}/void', {
      params: { path: { id: used.data!.id } },
      body: { reason: 'Same household as the referrer' },
    });
    expect(voided.data).toMatchObject({
      status: 'void',
      voidReason: 'Same household as the referrer',
    });
    const again = await ops.POST('/admin/growth/referrals/{id}/void', {
      params: { path: { id: used.data!.id } },
      body: { reason: 'Again' },
    });
    expect(again.error).toMatchObject({ error: { code: 'INVALID_TRANSITION' } });

    const settings = await ops.GET('/admin/growth/settings');
    expect(settings.data).toMatchObject({ version: 0, customerRewardPaise: '25000' });
    const body = { ...settings.data!, customerRewardPaise: '30000' };
    const saved = await ops.PUT('/admin/growth/settings', { body });
    expect(saved.data).toMatchObject({ version: 1, customerRewardPaise: '30000' });
    expect((await ops.PUT('/admin/growth/settings', { body })).error).toMatchObject({
      error: { code: 'STALE' },
    });
    // The programme is on the settings register (configuration.md S3): one value changed, one row.
    const history = await h.deps.settings.history('growth.referrals.customer_reward_paise');
    expect(history.map((r) => [r.status, r.value])).toEqual([['active', 30_000]]);
    h.clock.advance(1000);
    const next = await ops.PUT('/admin/growth/settings', {
      body: { ...saved.data!, minRedeemPoints: 200 },
    });
    expect(next.data).toMatchObject({ version: 2, minRedeemPoints: 200 });
    // A reward past ₹1,00,000 is refused by the register (a mistyped amount, not a programme).
    const huge = await ops.PUT('/admin/growth/settings', {
      body: { ...next.data!, customerRewardPaise: '10000001' },
    });
    expect(huge.error).toMatchObject({ error: { code: 'SETTING_INVALID' } });
    expect((await h.client(CUSTOMER).GET('/admin/growth/settings')).response.status).toBe(403);
  });
});
