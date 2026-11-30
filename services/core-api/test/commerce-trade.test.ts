// Trade accounts at checkout (docs/design/trade-accounts.md §4, §8): the plan's verify (a verified
// trade buyer sees its tier's prices; a business invoice carries its GSTIN), the cart priced for
// the business chosen and at list for oneself, a business the customer left or Ops suspended
// refused, the checkout freezing whom it was bought for, and the business's 90-day spend.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SELLER, SITE } from './commerce-fixtures';
import { ORG_B, ORG_T, startHarness, type Harness } from './harness';
import { CONTACT, marketplaceFixtures, SELLER_TWO } from './marketplace-fixtures';
import { DESIGN_FIRM, DESIGN_FIRM_ADDRESS } from './trade-fixtures';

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

const FRIDAY_AFTER_DELIVERY = '2026-10-16T10:30:00.000Z';
const at = (orgId: string) => ({ params: { path: { orgId } } });
/** The designer, buying as a member of its firm; `household-owner` is the same person outside it. */
const designer = () => h.client('trade-owner');

/** The firm verified by Ops with the gold tier: 10% off by default, 15% off tiles. */
async function tradeAccount(tilesCategory: string) {
  for (const [scope, discountBps] of [
    ['default', 1000],
    [`category:${tilesCategory}`, 1500],
  ] as const) {
    const res = await m.admin().POST('/admin/pricing/trade-tiers', {
      body: { tier: 'gold', scope, discountBps, effectiveFrom: h.clock.now().toISOString() },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  }
  const saved = await designer().PUT('/v1/orgs/{orgId}/network', {
    ...at(ORG_T),
    body: DESIGN_FIRM as never,
  });
  expect(saved.response.status, JSON.stringify(saved.error)).toBe(200);
  await designer().POST('/v1/orgs/{orgId}/network/submit', at(ORG_T));
  const approved = await h.client('staff-ops').POST('/admin/network/parties/{orgId}/decision', {
    ...at(ORG_T),
    body: { decision: 'approve', note: 'GST and PAN checked.', tradeTier: 'gold' },
  });
  expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
}

/** The market, the firm's account, and 10 boxes of tiles with 5 bags of adhesive in the cart. */
async function cartForFirm() {
  const set = await m.market();
  await tradeAccount(set.tilesId);
  await m.addToCart(set.tiles, 10, set.tileOffer);
  await m.addToCart(set.adhesive, 5, set.adhesiveOffer);
  return set;
}

const chooseBuyer = (orgId: string | null, client = designer()) =>
  client.PUT('/v1/cart/buyer', { body: { orgId } });

const checkOut = (client = designer()) =>
  client.POST('/v1/checkouts', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: { addressId: SITE, contact: CONTACT },
  });

describe('the plan’s verify', () => {
  it('a verified trade buyer sees tier prices; its invoices carry its GSTIN', async () => {
    const set = await cartForFirm();
    const options = await designer().GET('/v1/cart/buyer', {});
    expect(options.data).toEqual({
      orgId: null,
      notice: null,
      options: [
        {
          orgId: ORG_T,
          kind: 'trade_buyer',
          legalName: DESIGN_FIRM.legalName,
          gstin: DESIGN_FIRM.gstin,
          tier: 'gold',
        },
      ],
    });
    // For themselves the designer pays list prices.
    const personal = (await designer().GET('/v1/cart', {})).data!;
    expect(personal.buyer).toBeNull();
    expect(personal.lines.map((l) => [l.tierDiscountBps, l.discountPaise])).toEqual([
      [0, '0'],
      [0, '0'],
    ]);

    const chosen = await chooseBuyer(ORG_T);
    expect(chosen.response.status, JSON.stringify(chosen.error)).toBe(200);
    expect(chosen.data!.orgId).toBe(ORG_T);
    const cart = (await designer().GET('/v1/cart', { params: { query: { addressId: SITE } } }))
      .data!;
    expect(cart.buyer).toMatchObject({ orgId: ORG_T, tier: 'gold' });
    const tile = cart.lines.find((l) => l.variantId === set.tiles)!;
    const glue = cart.lines.find((l) => l.variantId === set.adhesive)!;
    // T4: the tiles' category's discount beats the default; each is on its line.
    expect(tile).toMatchObject({
      tierDiscountBps: 1500,
      discountPaise: '150000',
      taxablePaise: '850000',
    });
    expect(glue).toMatchObject({ tierDiscountBps: 1000, discountPaise: '20000' });
    expect(cart.totals?.taxablePaise).toBe('1030000');

    const placed = await checkOut();
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    const { checkout } = placed.data!;
    expect(checkout.buyer).toEqual({
      orgId: ORG_T,
      legalName: DESIGN_FIRM.legalName,
      gstin: DESIGN_FIRM.gstin,
      address: DESIGN_FIRM_ADDRESS,
      tier: 'gold',
    });
    expect(checkout.totals.taxablePaise).toBe('1030000');
    await m.pay(checkout);
    for (const o of checkout.orders) await m.accept(o.id);
    await m.carry(FRIDAY_AFTER_DELIVERY);

    // T3: every goods invoice of the checkout names the business.
    const supplies = h.orderInvoices.issued.filter((i) => i.kind === 'supply');
    expect(supplies).toHaveLength(2);
    for (const invoice of supplies) {
      expect((invoice.input as { buyer: unknown }).buyer).toEqual({
        name: DESIGN_FIRM.legalName,
        gstin: DESIGN_FIRM.gstin,
        address: DESIGN_FIRM_ADDRESS,
      });
    }
    // T4: the frozen lines carry the discount the seller funds.
    const tileOrder = checkout.orders.find((o) => o.seller.orgId === SELLER)!;
    const row = await m.order(tileOrder.id);
    expect(row.lines[0]).toMatchObject({ tierDiscountBps: 1500, taxablePaise: '850000' });
    // Q2: Ops see what the firm bought in the last 90 days (goods with GST).
    const ops = await h.client('staff-ops').GET('/admin/network/parties/{orgId}', at(ORG_T));
    expect(ops.data!.tradeSpend90dPaise).toBe(checkout.totals.goodsPaise);
    // The checkout's buyer is frozen with its terms.
    const tampered = await h.service.db
      .execute(
        sql`update core_api.commerce_checkouts set buyer = null, buyer_org_id = null where id = ${checkout.id}`,
      )
      .catch((error: unknown) => error);
    expect(String((tampered as { cause?: unknown }).cause)).toMatch(/frozen/);
  });
});

describe('who may buy for a business (T1)', () => {
  it('refuses a business the customer does not belong to, or one not verified', async () => {
    await cartForFirm();
    // `household-owner` is the designer without the firm's membership in this session.
    const outsider = h.client('household-owner');
    expect((await chooseBuyer(ORG_T, outsider)).error).toMatchObject({
      error: { code: 'NOT_A_MEMBER' },
    });
    expect((await chooseBuyer(ORG_B)).response.status).toBe(403);
    expect((await outsider.GET('/v1/cart/buyer', {})).data!.options).toEqual([]);

    // Chosen, then the session no longer belongs: list prices, said why, checkout refused.
    expect((await chooseBuyer(ORG_T)).response.status).toBe(200);
    const left = (await outsider.GET('/v1/cart', {})).data!;
    expect(left).toMatchObject({ buyer: null, buyerNotice: 'not_a_member' });
    expect(left.lines.every((l) => l.tierDiscountBps === 0)).toBe(true);
    const refused = await checkOut(outsider);
    expect(refused.response.status).toBe(403);
    expect(refused.error).toMatchObject({ error: { code: 'NOT_A_MEMBER' } });

    // Ops suspend the firm: the same, as not verified.
    const suspended = await h.client('staff-ops').POST('/admin/network/parties/{orgId}/decision', {
      ...at(ORG_T),
      body: { decision: 'suspend', note: 'GSTIN cancelled at the portal.' },
    });
    expect(suspended.response.status, JSON.stringify(suspended.error)).toBe(200);
    const cart = (await designer().GET('/v1/cart', {})).data!;
    expect(cart).toMatchObject({ buyer: null, buyerNotice: 'not_verified' });
    const notVerified = await checkOut();
    expect(notVerified.response.status).toBe(422);
    expect(notVerified.error).toMatchObject({ error: { code: 'BUYER_NOT_VERIFIED' } });
    expect((await chooseBuyer(ORG_T)).error).toMatchObject({
      error: { code: 'BUYER_NOT_VERIFIED' },
    });

    // Buying for themselves again prices at list and checks out without a business.
    expect((await chooseBuyer(null)).data).toMatchObject({ orgId: null, notice: null });
    const own = await checkOut();
    expect(own.response.status, JSON.stringify(own.error)).toBe(201);
    expect(own.data!.checkout.buyer).toBeNull();
    expect(own.data!.checkout.orders.map((o) => o.seller.orgId).sort()).toEqual(
      [SELLER, SELLER_TWO].sort(),
    );
  });

  it('offers a verified business without a tier, which buys at list prices (T2)', async () => {
    const saved = await designer().PUT('/v1/orgs/{orgId}/network', {
      ...at(ORG_T),
      body: DESIGN_FIRM as never,
    });
    expect(saved.response.status).toBe(200);
    await designer().POST('/v1/orgs/{orgId}/network/submit', at(ORG_T));
    await h.client('staff-ops').POST('/admin/network/parties/{orgId}/decision', {
      ...at(ORG_T),
      body: { decision: 'approve', note: 'GST and PAN checked.' },
    });
    expect((await chooseBuyer(ORG_T)).data!.options[0]).toMatchObject({ tier: null });
  });
});
