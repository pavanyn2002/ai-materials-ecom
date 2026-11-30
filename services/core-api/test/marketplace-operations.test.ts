// Ops' marketplace operations (docs/design/marketplace-operations.md §8): products found by title,
// SKU and id; a product taken down with its reason; a seller's offer taken down and restored (M2);
// collections placed on category pages (M3); sellers' proposals (M4); the exceptions board from
// orders driven through the mock carrier (M5) and Ops' notes. Every new route is refused without
// its permission and audited (M1).
import { auditLog } from '@platform/db-kit';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { logisticsShipments } from './schema';
import type { CarrierStatus, TrackingEvent } from '../src/modules/logistics';
import { SELLER } from './commerce-fixtures';
import { approveAsSecond, openedApproval, requireSecondApprover } from './approval-gates';
import { ORG_B, startHarness, type Harness } from './harness';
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

const support = () => h.client('staff-support');
const audits = (action: string, id?: string) =>
  h.service.db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.action, action), id ? eq(auditLog.aggregateId, id) : undefined));

describe('the catalogue (moderation)', () => {
  it('finds products by part of the title, an exact SKU or the id', async () => {
    const set = await m.f.setUp();
    const find = async (q: string) =>
      (await m.admin().GET('/admin/catalogue/products', { params: { query: { q } } })).data!
        .products;
    const tiles = await find('floor tile');
    expect(tiles.map((p) => p.slug)).toEqual(['grey-floor-tile']);
    expect(tiles[0]).toMatchObject({ skus: ['TILE-600-GRY'] });
    expect((await find('tile-600-gry')).map((p) => p.slug)).toEqual(['grey-floor-tile']);
    const product = tiles[0]!.id;
    expect((await find(product)).map((p) => p.id)).toEqual([product]);
    expect(await find('50%')).toEqual([]);
    // Support may read the catalogue; strangers may not.
    const read = await support().GET('/admin/catalogue/products', {
      params: { query: { q: 'ti' } },
    });
    expect(read.response.status).toBe(200);
    expect(set.tiles).toBeTruthy();
  });

  it('takes a product down with its reason in the audit, for catalogue managers only', async () => {
    await m.f.setUp();
    const [product] = (
      await m.admin().GET('/admin/catalogue/products', { params: { query: { q: 'adhesive' } } })
    ).data!.products;
    const path = { params: { path: { id: product!.id } } };
    const refused = await support().POST('/admin/catalogue/products/{id}/status', {
      ...path,
      body: { status: 'archived', reason: 'Counterfeit reported.' },
    });
    expect(refused.response.status).toBe(403);
    const done = await m.admin().POST('/admin/catalogue/products/{id}/status', {
      ...path,
      body: { status: 'archived', reason: 'Counterfeit reported by two customers.' },
    });
    expect(done.data!.product.status).toBe('archived');
    const audit = (await audits('catalogue.product.status_changed', product!.id)).find(
      (a) => (a.after as { status: string }).status === 'archived',
    );
    expect(audit!.after).toMatchObject({
      status: 'archived',
      from: 'active',
      reason: 'Counterfeit reported by two customers.',
    });
  });
});

describe('an offer taken down (M2)', () => {
  it('leaves the buy box and the cart until Ops restore it, whatever the seller sets', async () => {
    const set = await m.market();
    await m.addToCart(set.tiles, 4, set.tileOffer);
    const path = { params: { path: { offerId: set.tileOffer } } };
    const refused = await support().POST('/admin/commerce/offers/{offerId}/block', {
      ...path,
      body: { reason: 'Price far above MRP.' },
    });
    expect(refused.response.status).toBe(403);
    const blocked = await m.admin().POST('/admin/commerce/offers/{offerId}/block', {
      ...path,
      body: { reason: 'Price far above MRP.' },
    });
    expect(blocked.data!.blocked).toMatchObject({ reason: 'Price far above MRP.' });
    expect(
      (
        await m.admin().POST('/admin/commerce/offers/{offerId}/block', {
          ...path,
          body: { reason: 'Again.' },
        })
      ).response.status,
    ).toBe(409);

    // Out of the cart and the buy box; the seller sees why, and setting it active changes nothing.
    const cart = (await m.customer().GET('/v1/cart', {})).data!;
    expect(cart.lines[0]!.problems).toEqual(['offer_withdrawn']);
    const box = await h.client('household-owner').GET('/v1/commerce/variants/{variantId}/buy-box', {
      params: { path: { variantId: set.tiles }, query: { city: 'Bengaluru' } },
    });
    expect(box.data?.winner?.offerId).not.toBe(set.tileOffer);
    const mine = await m.seller().GET('/v1/orgs/{orgId}/offers', {
      params: { path: { orgId: SELLER } },
    });
    const own = mine.data!.offers.find((o) => o.id === set.tileOffer)!;
    expect(own).toMatchObject({ status: 'active', blocked: { reason: 'Price far above MRP.' } });
    const byVariant = await support().GET('/admin/commerce/offers', {
      params: { query: { variantId: set.tiles } },
    });
    // Every seller's offers of the variant: the located one and R1-11's city-wide price.
    expect(byVariant.data!.offers.map((o) => o.id)).toContain(set.tileOffer);

    // Nor is the item listed again from another location around the take-down.
    const elsewhere = await m.location(SELLER, 'BLR-9', '560001');
    const relisted = await m.admin().PUT('/admin/commerce/offers', {
      body: {
        sellerOrgId: SELLER,
        variantId: set.tiles,
        locationId: elsewhere,
        unit: 'BOX',
        pricePaise: '99000',
      } as never,
    });
    expect(relisted.error).toMatchObject({ error: { code: 'OFFER_TAKEN_DOWN' } });

    const restored = await m.admin().POST('/admin/commerce/offers/{offerId}/unblock', path);
    expect(restored.data!.blocked).toBeNull();
    expect((await m.customer().GET('/v1/cart', {})).data!.lines[0]!.problems).toEqual([]);
    expect((await audits('commerce.offer.blocked', set.tileOffer)).map((a) => a.after)).toEqual([
      { sellerOrgId: SELLER, variantId: set.tiles, reason: 'Price far above MRP.' },
    ]);
    expect(await audits('commerce.offer.unblocked', set.tileOffer)).toHaveLength(1);
  });
});

describe('collections on category pages (M3)', () => {
  it('shows a published collection placed on a category, with only its active products', async () => {
    const set = await m.f.setUp();
    const products = (await m.admin().GET('/admin/catalogue/products', {})).data!.products;
    const tile = products.find((p) => p.slug === 'grey-floor-tile')!;
    const glue = products.find((p) => p.slug === 'tile-adhesive-20kg')!;
    const unknown = await m.admin().POST('/admin/catalogue/collections', {
      body: {
        slug: 'bathroom-refresh',
        title: 'Bathroom refresh',
        productIds: [tile.id],
        categoryIds: ['cat_00000000000000000000000000'],
      },
    });
    expect(unknown.error).toMatchObject({ error: { code: 'CATEGORY_UNKNOWN' } });
    const created = await m.admin().POST('/admin/catalogue/collections', {
      body: {
        slug: 'bathroom-refresh',
        title: 'Bathroom refresh',
        description: 'Tiles and what fixes them.',
        productIds: [tile.id, glue.id],
        categoryIds: [set.tilesId],
      },
    });
    expect(created.data!.categoryIds).toEqual([set.tilesId]);
    const one = await support().GET('/admin/catalogue/collections/{id}', {
      params: { path: { id: created.data!.id } },
    });
    expect(one.data).toMatchObject({ slug: 'bathroom-refresh', productIds: [tile.id, glue.id] });
    // Ops' editor reads a collection's products by id in one go.
    const byIds = await support().GET('/admin/catalogue/products', {
      params: { query: { id: [glue.id, tile.id] } },
    });
    expect(byIds.data!.products.map((p) => p.id).sort()).toEqual([glue.id, tile.id].sort());
    const placed = () =>
      h.client('outsider').GET('/v1/catalogue/collections', {
        params: { query: { category: 'tiles' } },
      });
    // A draft shows nowhere.
    expect((await placed()).data!.collections).toEqual([]);
    await m.admin().POST('/admin/catalogue/collections/{id}/status', {
      params: { path: { id: created.data!.id } },
      body: { status: 'published' },
    });
    const shown = (await placed()).data!.collections;
    expect(shown.map((c) => [c.slug, c.products.map((p) => p.slug)])).toEqual([
      ['bathroom-refresh', ['grey-floor-tile', 'tile-adhesive-20kg']],
    ]);
    // Placed on tiles only; a product archived later leaves it.
    expect(
      (
        await h.client('outsider').GET('/v1/catalogue/collections', {
          params: { query: { category: 'adhesives' } },
        })
      ).data!.collections,
    ).toEqual([]);
    await m.admin().POST('/admin/catalogue/products/{id}/status', {
      params: { path: { id: glue.id } },
      body: { status: 'archived' },
    });
    expect((await placed()).data!.collections[0]!.products.map((p) => p.slug)).toEqual([
      'grey-floor-tile',
    ]);
  });
});

describe('sellers’ proposals (M4)', () => {
  const at = { params: { path: { orgId: ORG_B } } };
  const propose = (model: string, brand = 'Kajaria') =>
    m.seller().POST('/v1/orgs/{orgId}/proposals', {
      ...at,
      body: { title: `${brand} ${model} floor tile`, brand, model, hsn: '69072100' },
    });

  it('become one draft product each, or are rejected or withdrawn, all audited', async () => {
    const set = await m.f.setUp();
    const first = await propose('K-600-GRY');
    expect(first.response.status, JSON.stringify(first.error)).toBe(201);
    expect((await propose('k-600-gry', 'KAJARIA')).error).toMatchObject({
      error: { code: 'PROPOSAL_EXISTS' },
    });
    const second = (await propose('K-800-WHT')).data!;
    const third = (await propose('K-1200-BLK')).data!;
    // A household proposes nothing; Support reads but does not decide.
    const household = await h.client('household-owner').POST('/v1/orgs/{orgId}/proposals', {
      params: { path: { orgId: 'org_01M4T00000000000000000000C' } },
      body: { title: 'A tile', brand: 'X', model: 'Y' },
    });
    expect(household.response.status).toBe(403);
    expect(
      (await support().GET('/admin/catalogue/proposals', {})).data!.proposals.map((p) => p.model),
    ).toEqual(['K-600-GRY', 'K-800-WHT', 'K-1200-BLK']);
    const id = first.data!.id;
    const acceptBody = { categoryId: set.tilesId, slug: 'kajaria-k-600-gry', hsn: '69072100' };
    const supportAccept = await support().POST('/admin/catalogue/proposals/{id}/accept', {
      params: { path: { id } },
      body: acceptBody,
    });
    expect(supportAccept.response.status).toBe(403);

    const accepted = await m.admin().POST('/admin/catalogue/proposals/{id}/accept', {
      params: { path: { id } },
      body: acceptBody,
    });
    expect(accepted.data).toMatchObject({ status: 'accepted' });
    const product = await m.admin().GET('/admin/catalogue/products/{id}', {
      params: { path: { id: accepted.data!.productId! } },
    });
    expect(product.data!.product).toMatchObject({
      status: 'draft',
      brand: 'Kajaria',
      title: 'Kajaria K-600-GRY floor tile',
      slug: 'kajaria-k-600-gry',
    });
    const again = await m.admin().POST('/admin/catalogue/proposals/{id}/accept', {
      params: { path: { id } },
      body: { ...acceptBody, slug: 'kajaria-k-600-gry-2' },
    });
    expect(again.response.status).toBe(409);

    const rejected = await m.admin().POST('/admin/catalogue/proposals/{id}/reject', {
      params: { path: { id: second.id } },
      body: { note: 'We already list this as Kajaria Eternity White.' },
    });
    expect(rejected.data).toMatchObject({ status: 'rejected' });
    const withdrawn = await m.seller().POST('/v1/orgs/{orgId}/proposals/{id}/withdraw', {
      params: { path: { orgId: ORG_B, id: third.id } },
    });
    expect(withdrawn.data!.status).toBe('withdrawn');
    // Now the seller may propose the first model again: it is no longer open.
    expect((await propose('K-1200-BLK')).response.status).toBe(201);

    const mine = (await m.seller().GET('/v1/orgs/{orgId}/proposals', at)).data!.proposals;
    expect(mine.map((p) => [p.model, p.status])).toEqual([
      ['K-1200-BLK', 'open'],
      ['K-1200-BLK', 'withdrawn'],
      ['K-800-WHT', 'rejected'],
      ['K-600-GRY', 'accepted'],
    ]);
    // A brand longer than a product takes is respelled by Ops on acceptance.
    const long = (await propose('K-2000', 'B'.repeat(110))).data!;
    const tooLong = await m.admin().POST('/admin/catalogue/proposals/{id}/accept', {
      params: { path: { id: long.id } },
      body: { ...acceptBody, slug: 'long-brand-k-2000' },
    });
    expect(tooLong.error).toMatchObject({ error: { code: 'PROPOSAL_FIELDS_INVALID' } });
    const respelled = await m.admin().POST('/admin/catalogue/proposals/{id}/accept', {
      params: { path: { id: long.id } },
      body: { ...acceptBody, slug: 'long-brand-k-2000', brand: 'Bharat Tiles' },
    });
    expect(respelled.data).toMatchObject({ status: 'accepted' });
    const draft = await m.admin().GET('/admin/catalogue/products/{id}', {
      params: { path: { id: respelled.data!.productId! } },
    });
    expect(draft.data!.product.brand).toBe('Bharat Tiles');

    for (const action of ['submitted', 'accepted', 'rejected', 'withdrawn']) {
      expect((await audits(`catalogue.proposal.${action}`)).length).toBeGreaterThan(0);
    }
  });

  it('wait for an approval policy’s second approver before becoming a product (§6.2)', async () => {
    await requireSecondApprover(h, 'catalogue.proposal.accept');
    const set = await m.f.setUp();
    const id = (await propose('K-600-GRY')).data!.id;
    const asked = await m.admin().POST('/admin/catalogue/proposals/{id}/accept', {
      params: { path: { id } },
      body: { categoryId: set.tilesId, slug: 'kajaria-k-600-gry', hsn: '69072100' },
    });
    expect(asked.response.status).toBe(409);
    const approvalId = openedApproval(asked.error);
    const statusOf = async () =>
      (await m.seller().GET('/v1/orgs/{orgId}/proposals', at)).data!.proposals[0]!.status;
    expect(await statusOf()).toBe('open');
    expect((await approveAsSecond(h, approvalId)).status).toBe('done');
    expect(await statusOf()).toBe('accepted');
  });
});

describe('order exceptions (M5) and notes', () => {
  const event = (ref: string, status: CarrierStatus, at: string): TrackingEvent => ({
    eventId: `${ref}:${status}:${at}`,
    providerRef: ref,
    status,
    at: new Date(at),
    location: 'Bengaluru',
    note: status === 'failed' ? 'Site locked' : null,
  });
  async function carrier(
    orderId: string,
    events: [CarrierStatus, string][],
    shipmentId?: string,
    options: { handOver?: boolean } = {},
  ) {
    // The driver's code at the seller's door comes first (pickup-otp.md P1).
    if (options.handOver !== false) await m.handOver();
    const order = await m.order(orderId);
    const [shipment] = await h.service.db
      .select()
      .from(logisticsShipments)
      .where(eq(logisticsShipments.id, shipmentId ?? order.shipmentId!));
    const { body, headers } = h.logistics.webhook(
      events.map(([status, at]) => event(shipment!.providerRef!, status, at)),
      h.clock.now(),
    );
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/webhooks/logistics/mock',
      payload: body,
      headers,
    });
    expect(res.statusCode, res.body).toBe(200);
    await m.relay();
    return shipment!.id;
  }
  const board = async () => {
    const res = await support().GET('/admin/seller-orders/exceptions', {});
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    return res.data!;
  };
  const kindsOf = async () =>
    Object.fromEntries((await board()).exceptions.map((e) => [e.orderId, e.kinds]));

  it('lists what needs a person, from the orders and their shipments as they stand', async () => {
    const { tileOrder, adhesiveOrder } = await m.paidCheckout();
    expect(await kindsOf()).toEqual({});
    // 21 hours after payment, 3 hours before the acceptance deadline.
    h.clock.set(new Date('2026-10-14T03:00:00.000Z'));
    expect(await kindsOf()).toEqual({
      [tileOrder]: ['acceptance_due'],
      [adhesiveOrder]: ['acceptance_due'],
    });
    await m.accept(tileOrder);
    await m.accept(adhesiveOrder);
    // The tile's delivery fails at the site; the adhesive's proof cannot be fetched yet.
    const failed = await carrier(tileOrder, [
      ['picked_up', '2026-10-15T05:00:00.000Z'],
      ['failed', '2026-10-16T06:30:00.000Z'],
    ]);
    h.logistics.failNext('proofOfDelivery');
    await carrier(adhesiveOrder, [
      ['picked_up', '2026-10-15T05:00:00.000Z'],
      ['delivered', '2026-10-16T07:00:00.000Z'],
    ]);
    // Accepted on Wednesday, both were promised for Saturday; it is Tuesday the 20th.
    expect((await m.order(tileOrder)).promisedDate).toBe('2026-10-17');
    h.clock.set(new Date('2026-10-20T06:00:00.000Z'));
    const seen = await board();
    expect(seen.partial).toBe(false);
    expect(Object.fromEntries(seen.exceptions.map((e) => [e.orderId, e.kinds]))).toEqual({
      [tileOrder]: ['late', 'delivery_failed'],
      [adhesiveOrder]: ['late', 'proof_pending'],
    });
    expect(seen.exceptions.find((e) => e.orderId === tileOrder)).toMatchObject({
      shipmentId: failed,
      note: 'Site locked',
      sellerName: 'Kaveri Building Supplies Pvt Ltd',
    });
    // The carrier returns the tile to the seller: the order is cancelled and refunded.
    await carrier(tileOrder, [['returned', '2026-10-20T05:00:00.000Z']]);
    expect((await kindsOf())[tileOrder]).toEqual(['returned_to_seller']);
  });

  it("lists a pickup the carrier reports collected while the seller's code waits", async () => {
    const { tileOrder } = await m.paidCheckout();
    await m.accept(tileOrder);
    h.clock.set(new Date('2026-10-15T06:00:00.000Z'));
    const shipmentId = await carrier(
      tileOrder,
      [['picked_up', '2026-10-15T05:30:00.000Z']],
      undefined,
      { handOver: false },
    );
    expect((await m.order(tileOrder)).status).toBe('confirmed');
    const seen = await board();
    expect(seen.exceptions.find((e) => e.orderId === tileOrder)).toMatchObject({
      kinds: ['pickup_unconfirmed'],
      shipmentId,
    });
    // The seller's staff enter the code: dispatched, and off the board.
    await m.handOver();
    await m.relay();
    expect((await m.order(tileOrder)).status).toBe('dispatched');
    expect((await kindsOf())[tileOrder]).toBeUndefined();
  });

  it('lists damage from claims and returns, and a return stuck on its way back', async () => {
    const { placed, tileOrder, adhesiveOrder } = await m.paidCheckout();
    await m.accept(tileOrder);
    await m.accept(adhesiveOrder);
    await m.carry('2026-10-16T10:30:00.000Z');
    const at = (orderId: string) => ({ params: { path: { id: placed.checkout.id, orderId } } });
    const claimed = await m.customer().POST('/v1/checkouts/{id}/orders/{orderId}/claim', {
      ...at(adhesiveOrder),
      body: {
        description: 'Two bags were split open at the door.',
        photoIds: [await m.sitePhoto()],
        lines: [{ lineNo: 1, quantity: 2 }],
      },
    });
    expect(claimed.response.status, JSON.stringify(claimed.error)).toBe(200);
    const returned = await m.customer().POST('/v1/checkouts/{id}/orders/{orderId}/return', {
      ...at(tileOrder),
      body: {
        reason: 'damaged',
        description: 'Two boxes arrived with cracked tiles.',
        photoIds: [await m.sitePhoto()],
        lines: [{ lineNo: 1, quantity: 2 }],
        outcome: 'refund',
      },
    });
    expect(returned.response.status, JSON.stringify(returned.error)).toBe(200);
    expect(await kindsOf()).toEqual({ [tileOrder]: ['damage'], [adhesiveOrder]: ['damage'] });
    // The pickup collects the boxes on Saturday; ten days later the seller has not received them.
    const pickup = returned.data!.orders.find((o) => o.id === tileOrder)!.return!.pickup!.id;
    await carrier(tileOrder, [['picked_up', '2026-10-17T05:00:00.000Z']], pickup);
    h.clock.set(new Date('2026-10-27T06:00:00.000Z'));
    expect((await kindsOf())[tileOrder]).toEqual(['damage', 'return_stuck']);
  });

  it('flags a return pickup that failed or waits for its proof, until the goods are received', async () => {
    const { placed, tileOrder, adhesiveOrder } = await m.paidCheckout();
    await m.accept(tileOrder);
    await m.accept(adhesiveOrder);
    await m.carry('2026-10-16T10:30:00.000Z');
    const ask = async (orderId: string, reason: string) => {
      const res = await m.customer().POST('/v1/checkouts/{id}/orders/{orderId}/return', {
        params: { path: { id: placed.checkout.id, orderId } },
        body: {
          reason: reason as never,
          description: 'Not what the site needed after all.',
          photoIds: [await m.sitePhoto()],
          lines: [{ lineNo: 1, quantity: 2 }],
          outcome: 'refund',
        },
      });
      expect(res.response.status, JSON.stringify(res.error)).toBe(200);
      return res.data!.orders.find((o) => o.id === orderId)!.return!.pickup!.id;
    };
    const tilePickup = await ask(tileOrder, 'wrong_item');
    const gluePickup = await ask(adhesiveOrder, 'not_needed');
    // The tiles' pickup arrives at the seller but its proof cannot be stored yet; the adhesive's
    // pickup is taken back to the customer.
    await carrier(tileOrder, [['picked_up', '2026-10-17T05:00:00.000Z']], tilePickup);
    h.logistics.failNext('proofOfDelivery');
    await carrier(tileOrder, [['delivered', '2026-10-17T09:00:00.000Z']], tilePickup);
    await carrier(adhesiveOrder, [['picked_up', '2026-10-17T05:00:00.000Z']], gluePickup);
    await carrier(adhesiveOrder, [['returned', '2026-10-17T11:00:00.000Z']], gluePickup);
    expect(await kindsOf()).toEqual({
      [tileOrder]: ['return_stuck'],
      [adhesiveOrder]: ['return_stuck'],
    });
    // Ops record the tiles received without the carrier's proof: off the board.
    const received = await m.admin().POST('/admin/seller-orders/{id}/return/received', {
      params: { path: { id: tileOrder } },
    });
    expect(received.response.status, JSON.stringify(received.error)).toBe(200);
    expect((await kindsOf())[tileOrder]).toBeUndefined();
  });

  it('keeps Ops’ notes, for commerce managers to write and readers to see', async () => {
    const { tileOrder } = await m.paidCheckout();
    const path = { params: { path: { id: tileOrder } } };
    const refused = await support().POST('/admin/seller-orders/{id}/notes', {
      ...path,
      body: { note: 'Called the seller.' },
    });
    expect(refused.response.status).toBe(403);
    const noted = await m.admin().POST('/admin/seller-orders/{id}/notes', {
      ...path,
      body: { note: 'Called the seller: packing today.' },
    });
    expect(noted.response.status, JSON.stringify(noted.error)).toBe(201);
    const notes = (await support().GET('/admin/seller-orders/{id}/notes', path)).data!.notes;
    expect(notes.map((n) => n.note)).toEqual(['Called the seller: packing today.']);
    expect((await audits('commerce.seller_order.noted', tileOrder)).map((a) => a.after)).toEqual([
      { noteId: noted.data!.id, noteLength: 33 },
    ]);
  });
});
