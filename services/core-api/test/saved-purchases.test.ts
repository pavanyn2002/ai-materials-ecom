// A business's saved purchases (docs/design/purchasing.md §7, P5 to P9; plan TD-04): a
// purchaser saves the firm's cart and hands it on without being able to place it; an owner takes
// it with its BOQ rows into their own cart and checks out for the firm; a handoff stands for one
// revision; edits, changed prices and rows that cannot come are shown; an order is bought again
// for another site at that site's offers now; nothing crosses businesses.
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLog,
  commerceCartBuyers,
  commerceCartLines,
  commerceCartSources,
  commerceCheckouts,
} from './schema';
import { SELLER, SITE } from './commerce-fixtures';
import { ORG_T, PRINCIPALS, STALE_SESSIONS, startHarness, type Harness } from './harness';
import { CONTACT, marketplaceFixtures } from './marketplace-fixtures';
import { DESIGN_FIRM } from './trade-fixtures';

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
  // The harness keeps whom a cart is bought for across tests, and the owner is one person in two
  // sessions here: each test starts with everyone buying for themselves.
  await h.service.db.delete(commerceCartBuyers);
  m.reset();
  STALE_SESSIONS.clear();
});

type Client = ReturnType<Harness['client']>;
const owner = () => h.client('trade-owner');
const partner = () => h.client('trade-partner');
const purchaser = () => h.client('trade-purchaser');
const member = () => h.client('trade-member');
const idOf = (name: keyof typeof PRINCIPALS) => (PRINCIPALS[name] as { userId: string }).userId;
const PURCHASER_ID = idOf('trade-purchaser');
const OWNER_ID = idOf('trade-owner');
/**
 * The firm's own addresses in Identity: a site in Bengaluru, and one where nothing is sold. Ids as
 * the routes take them (no I, L, O or U).
 */
const FIRM_SITE = 'adr_01M4T0000000000000000S1TE1';
const FAR_SITE = 'adr_01M4T0000000000000000S1TE2';
const at = { params: { path: { orgId: ORG_T } } };
const of = (purchaseId: string) => ({ params: { path: { orgId: ORG_T, purchaseId } } });
const keyed = () => ({ header: { 'idempotency-key': randomUUID() } });
const TILE_ROW = { item: 'Grey floor tile TILE-600-GRY', quantity: '12', unit: 'boxes' };

/** The firm verified by Network with a trade tier, so its members may buy for it (T1). */
async function verifiedFirm() {
  for (const [tier, discountBps] of [
    ['silver', 300],
    ['gold', 1000],
    ['platinum', 1500],
  ] as const) {
    const res = await m.admin().POST('/admin/pricing/trade-tiers', {
      body: { tier, scope: 'default', discountBps, effectiveFrom: h.clock.now().toISOString() },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  }
  await owner().PUT('/v1/orgs/{orgId}/network', { ...at, body: DESIGN_FIRM as never });
  await owner().POST('/v1/orgs/{orgId}/network/submit', at);
  const approved = await h.client('staff-ops').POST('/admin/network/parties/{orgId}/decision', {
    ...at,
    body: { decision: 'approve', note: 'GST and PAN checked.', tradeTier: 'gold' },
  });
  expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
}

function firmAddress(id: string, city: string, pincode: string, stateCode = 'KA') {
  h.addresses.set(id, {
    id,
    ownerId: ORG_T,
    line1: '4 Site Road',
    line2: null,
    landmark: null,
    city,
    stateCode,
    pincode,
    contactName: null,
  });
}

async function site(name: string, siteAddressId?: string) {
  const res = await purchaser().POST('/v1/orgs/{orgId}/procurement-contexts', {
    ...at,
    body: { name, ...(siteAddressId ? { siteAddressId } : {}) } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!;
}

async function firmBoq(who: Client = purchaser()) {
  const res = await who.POST('/v1/boqs', {
    params: keyed(),
    body: { name: 'Villa C', rows: [TILE_ROW], orgId: ORG_T } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  const carted = await who.POST('/v1/boqs/{id}/cart', {
    params: { path: { id: res.data!.id } },
    body: { city: 'Bengaluru' },
  });
  expect(carted.data?.added.map((a) => a.rowNo)).toEqual([1]);
  return res.data!;
}

async function addLine(who: Client, variantId: string, quantity: number) {
  const res = await who.PUT('/v1/cart/lines/{variantId}', {
    params: { path: { variantId } },
    body: { quantity, city: 'Bengaluru' },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
}

const save = (who: Client, body: Record<string, unknown> = {}) =>
  who.POST('/v1/orgs/{orgId}/saved-purchases', {
    params: { ...at.params, ...keyed() },
    body: { name: 'Villa C tiles', city: 'Bengaluru', ...body } as never,
  });

async function saved(body: Record<string, unknown> = {}) {
  const res = await save(purchaser(), body);
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!;
}

const handOn = (who: Client, purchaseId: string, revision: number) =>
  who.POST('/v1/orgs/{orgId}/saved-purchases/{purchaseId}/handoff', {
    ...of(purchaseId),
    body: { revision },
  });
const take = (who: Client, purchaseId: string, revision: number) =>
  who.POST('/v1/orgs/{orgId}/saved-purchases/{purchaseId}/take', {
    params: { ...of(purchaseId).params, ...keyed() },
    body: { revision },
  });
const detail = (who: Client, purchaseId: string) =>
  who.GET('/v1/orgs/{orgId}/saved-purchases/{purchaseId}', of(purchaseId));
const checkOut = (who: Client, body: Record<string, unknown>) =>
  who.POST('/v1/checkouts', {
    params: keyed(),
    body: { contact: CONTACT, ...body } as never,
  });
const lineOf = async (customerId: string, variantId: string) =>
  (
    await h.service.db
      .select()
      .from(commerceCartLines)
      .where(
        and(
          eq(commerceCartLines.customerId, customerId),
          eq(commerceCartLines.variantId, variantId),
        ),
      )
  )[0];
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;

/**
 * The seller's tiles at another price, wherever it sells them: its city-wide price (the offer a
 * cart priced by city takes) and its offer at BLR-1, each saved again.
 */
async function tilePrice(set: { tiles: string; blr1: string }, pricePaise: string) {
  const listed = await m.admin().PUT('/admin/commerce/price-list', {
    body: {
      sellerOrgId: SELLER,
      city: 'Bengaluru',
      items: [{ variantId: set.tiles, pricePaise, unit: 'BOX' }],
    },
  });
  expect(listed.response.status, JSON.stringify(listed.error)).toBe(200);
  const res = await m.admin().PUT('/admin/commerce/offers', {
    body: {
      sellerOrgId: SELLER,
      variantId: set.tiles,
      locationId: set.blr1,
      unit: 'BOX',
      pricePaise,
      stock: 60,
    } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
}

describe('a purchaser hands a purchase to one who places it (P5, P7, P9)', () => {
  it('saves the cart with its BOQ rows, hands it on, and an owner takes and places it', async () => {
    const set = await m.market();
    await verifiedFirm();
    const boq = await firmBoq();
    // The seller has two offers of the tiles; the line keeps the one the cart chose.
    const carted = await lineOf(PURCHASER_ID, set.tiles);
    expect(carted?.offerId).toMatch(/^cpi_/);

    // P5: the purchaser's cart carries the firm's BOQ rows: not theirs to buy, as themselves or
    // for the firm.
    const asSelf = await checkOut(purchaser(), { addressId: SITE });
    expect(asSelf.response.status).toBe(422);
    expect(code(asSelf)).toBe('BUYER_ORG_REQUIRED');
    const chosen = await purchaser().PUT('/v1/cart/buyer', { body: { orgId: ORG_T } });
    expect(chosen.response.status, JSON.stringify(chosen.error)).toBe(200);
    const forFirm = await checkOut(purchaser(), { addressId: SITE });
    expect(forFirm.response.status).toBe(403);
    expect(code(forFirm)).toBe('PLACE_NOT_ALLOWED');

    const purchase = await saved({ note: 'For the ground floor.' });
    expect(purchase).toMatchObject({
      status: 'saved',
      revision: 1,
      origin: 'cart',
      preparedBy: PURCHASER_ID,
      city: 'Bengaluru',
    });

    // Members read it; only those who prepare save; another business reaches nothing.
    const list = await member().GET('/v1/orgs/{orgId}/saved-purchases', at);
    expect(list.data?.purchases.map((p) => p.id)).toEqual([purchase.id]);
    expect((await save(member())).response.status).toBe(403);
    const stranger = h.client('org-owner');
    expect((await stranger.GET('/v1/orgs/{orgId}/saved-purchases', at)).response.status).toBe(403);
    expect((await detail(stranger, purchase.id)).response.status).toBe(403);

    // Not handed on yet: no one takes it. Handed on: its preparer still cannot.
    const early = await take(owner(), purchase.id, 1);
    expect(early.response.status).toBe(409);
    expect(code(early)).toBe('PURCHASE_NOT_HANDED');
    const handed = await handOn(purchaser(), purchase.id, 1);
    expect(handed.data).toMatchObject({ status: 'handed', revision: 1 });
    expect((await take(purchaser(), purchase.id, 1)).response.status).toBe(403);
    expect((await take(member(), purchase.id, 1)).response.status).toBe(403);

    const seen = await detail(owner(), purchase.id);
    expect(seen.response.status, JSON.stringify(seen.error)).toBe(200);
    expect(seen.data).toMatchObject({ note: 'For the ground floor.', changes: [] });
    expect(seen.data?.lines).toMatchObject([
      {
        variantId: set.tiles,
        quantity: 12,
        savedUnitPaise: '100000',
        sellerChanged: false,
        problem: null,
        priceChange: 'same',
        offer: { offerId: carted!.offerId, pricePaise: '100000' },
        rows: [{ boqId: boq.id, rowNo: 1, quantity: 12, problem: null }],
      },
    ]);

    const taken = await take(owner(), purchase.id, 1);
    expect(taken.response.status, JSON.stringify(taken.error)).toBe(200);
    expect(taken.data).toMatchObject({
      purchase: { status: 'taken', decidedBy: OWNER_ID },
      added: [{ variantId: set.tiles, quantity: 12, sellerChanged: false }],
      skipped: [],
      rows: [],
    });
    // P9: the row left the purchaser's cart with its units and is on the owner's line now.
    expect(await lineOf(PURCHASER_ID, set.tiles)).toBeUndefined();
    const mine = await lineOf(OWNER_ID, set.tiles);
    expect(mine?.quantity).toBe(12);
    const sources = await h.service.db
      .select()
      .from(commerceCartSources)
      .where(eq(commerceCartSources.boqId, boq.id));
    expect(sources.map((s) => [s.rowNo, s.cartLineId, s.quantity])).toEqual([[1, mine!.id, 12]]);
    // Taken once.
    expect(code(await take(owner(), purchase.id, 1))).toBe('PURCHASE_NOT_HANDED');

    // The owner's cart is the firm's now, and the order carries the row.
    const placed = await checkOut(owner(), { addressId: SITE });
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    expect(placed.data?.checkout.buyer).toMatchObject({ orgId: ORG_T });
    await m.pay(placed.data!.checkout);
    const read = await member().GET('/v1/boqs/{id}', { params: { path: { id: boq.id } } });
    expect(read.data?.rows[0]?.progress).toBe('ordered');

    const audited = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'commerce.saved_purchase.taken'));
    expect(audited[0]?.after).toMatchObject({ from: 'handed', revision: 1, added: 1 });
  });

  it('holds a handoff to its revision, and shows the edits and the price that moved', async () => {
    const set = await m.market();
    await verifiedFirm();
    await addLine(purchaser(), set.tiles, 12);
    const purchase = await saved();
    expect((await handOn(purchaser(), purchase.id, 1)).data?.status).toBe('handed');

    // Only its preparer saves it again; the new revision undoes the handoff.
    await addLine(purchaser(), set.tiles, 20);
    await addLine(purchaser(), set.adhesive, 5);
    const revise = (who: Client, revision: number) =>
      who.POST('/v1/orgs/{orgId}/saved-purchases/{purchaseId}/revisions', {
        params: { ...of(purchase.id).params, ...keyed() },
        body: { revision, note: 'More tiles, and adhesive.' },
      });
    const notTheirs = await revise(partner(), 1);
    expect(notTheirs.response.status).toBe(403);
    expect(code(notTheirs)).toBe('NOT_PREPARER');
    const revised = await revise(purchaser(), 1);
    expect(revised.response.status, JSON.stringify(revised.error)).toBe(201);
    expect(revised.data).toMatchObject({ status: 'saved', revision: 2, handedAt: null });

    // The owner still has revision 1 open: stale, refused; so is handing on the old one.
    const stale = await take(owner(), purchase.id, 1);
    expect(stale.response.status).toBe(409);
    expect(code(stale)).toBe('PURCHASE_CHANGED');
    expect(code(await handOn(purchaser(), purchase.id, 1))).toBe('PURCHASE_CHANGED');
    expect(code(await handOn(partner(), purchase.id, 2))).toBe('NOT_PREPARER');
    expect((await handOn(purchaser(), purchase.id, 2)).data?.status).toBe('handed');

    await tilePrice(set, '110000');
    const seen = await detail(owner(), purchase.id);
    expect(seen.data?.changes).toMatchObject([
      { variantId: set.tiles, change: 'quantity', from: 12, to: 20 },
      { variantId: set.adhesive, change: 'added', from: null, to: 5 },
    ]);
    expect(seen.data?.changes.every((c) => typeof c.title === 'string')).toBe(true);
    expect(seen.data?.lines.map((l) => [l.variantId, l.savedUnitPaise, l.priceChange])).toEqual([
      [set.tiles, '100000', 'up'],
      [set.adhesive, '40000', 'same'],
    ]);
    expect(seen.data?.lines[0]?.offer?.pricePaise).toBe('110000');

    // Returned with why; the purchaser reads it and withdraws; nothing more happens to it.
    const back = await owner().POST('/v1/orgs/{orgId}/saved-purchases/{purchaseId}/return', {
      ...of(purchase.id),
      body: { revision: 2, note: 'Fewer tiles: the hall is done.' },
    });
    expect(back.data).toMatchObject({ status: 'returned', decidedBy: OWNER_ID });
    expect((await detail(purchaser(), purchase.id)).data?.returnNote).toBe(
      'Fewer tiles: the hall is done.',
    );
    expect(code(await take(owner(), purchase.id, 2))).toBe('PURCHASE_NOT_HANDED');
    const withdraw = (who: Client) =>
      who.POST('/v1/orgs/{orgId}/saved-purchases/{purchaseId}/withdraw', of(purchase.id));
    expect((await withdraw(member())).response.status).toBe(403);
    expect((await withdraw(purchaser())).data?.status).toBe('withdrawn');
    expect((await handOn(purchaser(), purchase.id, 2)).response.status).toBe(409);
    // The purchaser's cart was never touched by any of it.
    expect((await lineOf(PURCHASER_ID, set.tiles))?.quantity).toBe(20);
  });

  it('leaves out a row that changed since it was saved, and takes nothing when none is left', async () => {
    const set = await m.market();
    await verifiedFirm();
    const boq = await firmBoq();
    const purchase = await saved();
    await handOn(purchaser(), purchase.id, 1);
    // The row is left out of the BOQ after the save.
    const fixed = await owner().PUT('/v1/boqs/{id}/rows/{rowNo}', {
      params: { path: { id: boq.id, rowNo: 1 } },
      body: { leftOut: true },
    });
    expect(fixed.response.status, JSON.stringify(fixed.error)).toBe(200);
    const seen = await detail(owner(), purchase.id);
    expect(seen.data?.lines[0]?.rows).toEqual([
      { boqId: boq.id, rowNo: 1, quantity: 12, problem: 'row_changed' },
    ]);
    const refused = await take(owner(), purchase.id, 1);
    expect(refused.response.status).toBe(409);
    expect(code(refused)).toBe('NOTHING_TO_TAKE');
    // Nothing moved: it is still handed on, and the owner's cart is empty.
    expect((await detail(owner(), purchase.id)).data?.status).toBe('handed');
    expect(await lineOf(OWNER_ID, set.tiles)).toBeUndefined();
  });

  it('leaves a row where it is while a checkout that froze it waits for payment', async () => {
    const set = await m.market();
    await verifiedFirm();
    // An owner prepares the purchase, hands it on, and then starts to buy the cart themselves.
    const boq = await firmBoq(owner());
    const res = await save(owner());
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    const purchase = res.data!;
    expect((await handOn(owner(), purchase.id, 1)).data?.status).toBe('handed');
    const chosen = await owner().PUT('/v1/cart/buyer', { body: { orgId: ORG_T } });
    expect(chosen.response.status, JSON.stringify(chosen.error)).toBe(200);
    const waiting = await checkOut(owner(), { addressId: SITE });
    expect(waiting.response.status, JSON.stringify(waiting.error)).toBe(201);

    // P9: the row is being paid for: moved to the partner's cart it would be bought twice.
    const seen = await detail(partner(), purchase.id);
    expect(seen.data?.lines[0]?.rows).toEqual([
      { boqId: boq.id, rowNo: 1, quantity: 12, problem: 'in_other_cart' },
    ]);
    const refused = await take(partner(), purchase.id, 1);
    expect(refused.response.status).toBe(409);
    expect(code(refused)).toBe('NOTHING_TO_TAKE');
    expect(await lineOf(idOf('trade-partner'), set.tiles)).toBeUndefined();
    const mine = await lineOf(OWNER_ID, set.tiles);
    const sources = await h.service.db
      .select()
      .from(commerceCartSources)
      .where(eq(commerceCartSources.boqId, boq.id));
    expect(sources.map((s) => [s.rowNo, s.cartLineId, s.quantity])).toEqual([[1, mine!.id, 12]]);
  });
});

describe('a site’s address and a checkout for it (P6)', () => {
  it('takes only the firm’s own address for a site', async () => {
    await m.market();
    firmAddress(FIRM_SITE, 'Bengaluru', '560038');
    // SITE is a person's own address, not the firm's.
    const notFirms = await purchaser().POST('/v1/orgs/{orgId}/procurement-contexts', {
      ...at,
      body: { name: 'Villa C', siteAddressId: SITE } as never,
    });
    expect(notFirms.response.status).toBe(422);
    expect(code(notFirms)).toBe('CONTEXT_INVALID');
    const villa = await site('Villa C');
    expect(villa).toMatchObject({ siteAddressId: null });
    const set = await purchaser().PATCH('/v1/orgs/{orgId}/procurement-contexts/{contextId}', {
      params: { path: { orgId: ORG_T, contextId: villa.id } },
      body: { siteAddressId: FIRM_SITE } as never,
    });
    expect(set.response.status, JSON.stringify(set.error)).toBe(200);
    expect(set.data).toMatchObject({ siteAddressId: FIRM_SITE });
  });
});

describe('an order bought again for another site (P8)', () => {
  /** The owner's paid order of ten boxes of tiles for the firm, to their own address. */
  async function paidOrder(set: { tiles: string }) {
    const chosen = await owner().PUT('/v1/cart/buyer', { body: { orgId: ORG_T } });
    expect(chosen.response.status, JSON.stringify(chosen.error)).toBe(200);
    await addLine(owner(), set.tiles, 10);
    const placed = await checkOut(owner(), { addressId: SITE });
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    await m.pay(placed.data!.checkout);
    return placed.data!.checkout;
  }

  it('prices it at the new site’s offers now and delivers it to the site’s address', async () => {
    const set = await m.market();
    await verifiedFirm();
    const order = await paidOrder(set);
    firmAddress(FIRM_SITE, 'Bengaluru', '560038');
    const bare = await site('Villa D');
    const villa = await site('Villa E', FIRM_SITE);

    // A site without an address cannot be bought for again; nor can another's order.
    const noAddress = await save(purchaser(), { contextId: bare.id, fromCheckoutId: order.id });
    expect(noAddress.response.status).toBe(422);
    expect(code(noAddress)).toBe('SITE_ADDRESS_REQUIRED');
    const unknown = await save(purchaser(), {
      contextId: villa.id,
      fromCheckoutId: 'chk_01M4T000000000000000000X01',
    });
    expect(unknown.response.status).toBe(404);

    // The price moved since the order: the reorder reads today's, never the order's.
    await tilePrice(set, '110000');
    const again = await saved({
      name: 'Villa E tiles',
      contextId: villa.id,
      fromCheckoutId: order.id,
    });
    expect(again).toMatchObject({
      origin: 'reorder',
      originCheckoutId: order.id,
      procurementContextId: villa.id,
      city: 'Bengaluru',
      pincode: '560038',
    });
    const seen = await detail(purchaser(), again.id);
    expect(seen.data?.lines).toMatchObject([
      {
        variantId: set.tiles,
        quantity: 10,
        savedUnitPaise: '110000',
        priceChange: 'same',
        problem: null,
        rows: [],
      },
    ]);
    expect(seen.data?.lines[0]?.offer?.freightPaise).not.toBeUndefined();

    await handOn(purchaser(), again.id, 1);
    const taken = await take(owner(), again.id, 1);
    expect(taken.response.status, JSON.stringify(taken.error)).toBe(200);
    expect(taken.data?.added).toEqual([
      { variantId: set.tiles, quantity: 10, sellerChanged: false },
    ]);

    // P6: the cart priced for the site, then checked out to it: freight and tax are the site's.
    const cart = await owner().GET('/v1/cart', {
      params: { query: { contextId: villa.id } as never },
    });
    expect(cart.response.status, JSON.stringify(cart.error)).toBe(200);
    const both = await checkOut(owner(), { addressId: SITE, procurementContextId: villa.id });
    expect(both.response.status).toBe(422);
    expect(code(both)).toBe('SITE_NOT_FOUND');
    const placed = await checkOut(owner(), { procurementContextId: villa.id });
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    const [row] = await h.service.db
      .select()
      .from(commerceCheckouts)
      .where(eq(commerceCheckouts.id, placed.data!.checkout.id));
    expect(row).toMatchObject({
      buyerOrgId: ORG_T,
      procurementContextId: villa.id,
      addressId: FIRM_SITE,
      pincode: '560038',
    });
  });

  it('explains a line the new site cannot be served, and takes nothing then', async () => {
    const set = await m.market();
    await verifiedFirm();
    const order = await paidOrder(set);
    // The firm's site where no offer of the tiles delivers: the seller's city-wide price is
    // Bengaluru's, and the carrier does not serve a PIN code that ends in 99 from BLR-1.
    firmAddress(FAR_SITE, 'Pune', '411099', 'MH');
    const far = await site('Pune flat', FAR_SITE);
    const again = await saved({ name: 'Pune tiles', contextId: far.id, fromCheckoutId: order.id });
    const seen = await detail(owner(), again.id);
    const line = seen.data?.lines[0];
    expect(line).toMatchObject({ variantId: set.tiles, offer: null, savedUnitPaise: null });
    expect(line).toMatchObject({ problem: 'not_serviceable', priceChange: null });
    await handOn(purchaser(), again.id, 1);
    const refused = await take(owner(), again.id, 1);
    expect(refused.response.status).toBe(409);
    expect(code(refused)).toBe('NOTHING_TO_TAKE');
    expect(await lineOf(OWNER_ID, set.tiles)).toBeUndefined();
  });

  it('refuses a site’s checkout to one who is not buying for that business', async () => {
    const set = await m.market();
    await verifiedFirm();
    firmAddress(FIRM_SITE, 'Bengaluru', '560038');
    const villa = await site('Villa E', FIRM_SITE);
    // The owner as a person, buying for themselves (no business chosen for the cart), names the
    // firm's site.
    const person = h.client('household-owner');
    await addLine(person, set.tiles, 2);
    const res = await checkOut(person, { procurementContextId: villa.id });
    expect(res.response.status).toBe(422);
    expect(code(res)).toBe('BUYER_ORG_REQUIRED');
  });
});
