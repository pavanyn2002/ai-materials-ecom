// FG-13 in Commerce (docs/design/buyer-extras.md DL1–DL7): the buyer's returns across orders;
// an unpaid checkout edited (given up, priced again, its dropped line out of the cart, replayed
// once, refused when paid or not the buyer's); and the payment receipt (the buyer's own PDF with
// what each order took, reused within ten minutes, refused before payment).
import { randomUUID } from 'node:crypto';
import { auditLog } from '@platform/db-kit';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { commerceCartLines, commerceCheckouts, commercePriceItems, mediaObjects } from './schema';
import { SELLER } from './commerce-fixtures';
import { startHarness, type Harness } from './harness';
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

const checkoutRow = async (id: string) =>
  (await h.service.db.select().from(commerceCheckouts).where(eq(commerceCheckouts.id, id)))[0]!;
const reserved = async (offerId: string) =>
  (
    await h.service.db.select().from(commercePriceItems).where(eq(commercePriceItems.id, offerId))
  )[0]!.stockReserved;

/** The two-seller checkout, placed and waiting for payment. */
async function openCheckout() {
  const set = await m.market();
  await m.addToCart(set.tiles, 10, set.tileOffer);
  await m.addToCart(set.adhesive, 5, set.adhesiveOffer);
  const { checkout } = await m.checkOut();
  const rows = await Promise.all(checkout.orders.map((o) => m.order(o.id)));
  const tile = rows.find((o) => o.sellerOrgId === SELLER)!;
  const glue = rows.find((o) => o.sellerOrgId === SELLER_TWO)!;
  return { ...set, checkout, tile, glue };
}

const edit = (
  id: string,
  lines: { orderId: string; lineNo: number; quantity: number }[],
  key = randomUUID(),
) =>
  m.customer().POST('/v1/checkouts/{id}/edit', {
    params: { path: { id }, header: { 'idempotency-key': key } },
    body: { lines },
  });

describe('editing an unpaid order (DL2–DL5)', () => {
  it('gives the checkout up and prices the edited lines again as a new one', async () => {
    const { checkout, tile, glue, tileOffer, adhesiveOffer } = await openCheckout();
    const view = await m.customer().GET('/v1/checkouts/{id}/edit', {
      params: { path: { id: checkout.id } },
    });
    expect(view.data).toMatchObject({ editable: true, reason: null });
    expect(view.data!.lines).toHaveLength(2);

    const key = randomUUID();
    const res = await edit(
      checkout.id,
      [
        { orderId: tile.id, lineNo: 1, quantity: 6 },
        { orderId: glue.id, lineNo: 1, quantity: 0 },
      ],
      key,
    );
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    const next = res.data!.checkout;
    expect(next.id).not.toBe(checkout.id);
    expect(next.status).toBe('pending_payment');
    expect(next.orders).toHaveLength(1);
    // Priced again: six boxes at ₹1,000 before GST.
    expect(BigInt(next.totals.payPaise)).toBeLessThan(BigInt(checkout.totals.payPaise));
    expect((await checkoutRow(next.id)).replacesCheckoutId).toBe(checkout.id);
    // The old one lapsed, its orders cancelled as changed by the buyer; stock held only anew.
    expect((await checkoutRow(checkout.id)).status).toBe('lapsed');
    expect((await m.order(tile.id)).cancelReason).toBe('checkout_edited');
    expect(await reserved(tileOffer)).toBe(6);
    expect(await reserved(adhesiveOffer)).toBe(0);
    // The dropped adhesive left the cart; the tiles stay until paid.
    const cart = await h.service.db.select().from(commerceCartLines);
    expect(cart.map((l) => l.variantId)).toEqual([tile.lines[0]!.variantId]);

    // The same request again answers the first result, holding nothing more.
    const again = await edit(
      checkout.id,
      [
        { orderId: tile.id, lineNo: 1, quantity: 6 },
        { orderId: glue.id, lineNo: 1, quantity: 0 },
      ],
      key,
    );
    expect(again.data!.checkout.id).toBe(next.id);
    expect(await reserved(tileOffer)).toBe(6);
    // A new edit of the given-up checkout is refused.
    const late = await edit(checkout.id, [{ orderId: tile.id, lineNo: 1, quantity: 5 }]);
    expect(late.response.status).toBe(409);
    expect(late.error?.error.code).toBe('CHECKOUT_NOT_EDITABLE');
  });

  it('refuses bad edits, a paid checkout and another buyer’s', async () => {
    const { checkout, tile } = await openCheckout();
    const unchanged = await edit(checkout.id, [{ orderId: tile.id, lineNo: 1, quantity: 10 }]);
    expect(unchanged.response.status).toBe(422);
    expect(unchanged.error?.error.code).toBe('EDIT_INVALID');
    const unknown = await edit(checkout.id, [{ orderId: tile.id, lineNo: 9, quantity: 1 }]);
    expect(unknown.response.status).toBe(422);
    const outsider = await h.client('outsider').POST('/v1/checkouts/{id}/edit', {
      params: { path: { id: checkout.id }, header: { 'idempotency-key': randomUUID() } },
      body: { lines: [{ orderId: tile.id, lineNo: 1, quantity: 1 }] },
    });
    expect(outsider.response.status).toBe(404);
    await m.pay(checkout);
    const paid = await edit(checkout.id, [{ orderId: tile.id, lineNo: 1, quantity: 1 }]);
    expect(paid.response.status).toBe(409);
    const view = await m.customer().GET('/v1/checkouts/{id}/edit', {
      params: { path: { id: checkout.id } },
    });
    expect(view.data).toMatchObject({ editable: false, reason: 'paid' });
  });
});

describe('the payment receipt (DL6, DL7)', () => {
  it('is the buyer’s own PDF of what each order took, reused within ten minutes', async () => {
    const { checkout } = await openCheckout();
    const ask = () =>
      m.customer().POST('/v1/checkouts/{id}/receipt', { params: { path: { id: checkout.id } } });
    const early = await ask();
    expect(early.response.status).toBe(409);
    expect(early.error?.error.code).toBe('NOTHING_PAID');
    await m.pay(checkout);
    const pdf = await ask();
    expect(pdf.response.status, JSON.stringify(pdf.error)).toBe(201);
    const [media] = await h.service.db
      .select()
      .from(mediaObjects)
      .where(eq(mediaObjects.id, pdf.data!.mediaId));
    expect(media).toMatchObject({ purpose: 'generated_pdf', ownerKind: 'user' });
    const html = new TextDecoder().decode(
      h.mediaStore.objects.get(`${media!.storageKey}.html`)!.body,
    );
    expect(html).toContain('Payment receipt');
    expect(html).toContain('not a tax invoice');
    expect(html).toContain('Second Seller LLP');
    expect((await ask()).data!.mediaId).toBe(pdf.data!.mediaId);
    h.clock.advance(11 * 60_000);
    expect((await ask()).data!.mediaId).not.toBe(pdf.data!.mediaId);
    const audits = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'commerce.receipt.requested'));
    expect(audits).toHaveLength(2);
    // Another buyer's checkout looks absent.
    const outsider = await h.client('outsider').POST('/v1/checkouts/{id}/receipt', {
      params: { path: { id: checkout.id } },
    });
    expect(outsider.response.status).toBe(404);
  });
});

describe('the buyer’s returns in one list (DL1)', () => {
  it('lists their own returns across orders, newest first, and nobody else’s', async () => {
    const set = await m.paidCheckout();
    await m.accept(set.tileOrder);
    await m.accept(set.adhesiveOrder);
    await m.carry('2026-10-16T10:30:00.000Z');
    for (const orderId of [set.tileOrder, set.adhesiveOrder]) {
      const res = await m.customer().POST('/v1/checkouts/{id}/orders/{orderId}/return', {
        params: { path: { id: set.placed.checkout.id, orderId } },
        body: {
          reason: 'wrong_item',
          description: 'Two of these are the wrong shade of grey.',
          photoIds: [await m.sitePhoto()],
          lines: [{ lineNo: 1, quantity: 2 }],
          outcome: 'refund',
        } as never,
      });
      expect(res.response.status, JSON.stringify(res.error)).toBe(200);
      h.clock.advance(60_000);
    }
    const list = await m.customer().GET('/v1/returns');
    expect(list.response.status).toBe(200);
    expect(list.data!.returns.map((r) => [r.orderId, r.units, r.checkoutId])).toEqual([
      [set.adhesiveOrder, 2, set.placed.checkout.id],
      [set.tileOrder, 2, set.placed.checkout.id],
    ]);
    expect(list.data!.returns[0]!.sellerName).toBe('Second Seller LLP');
    const other = await h.client('outsider').GET('/v1/returns');
    expect(other.data!.returns).toEqual([]);
  });
});
