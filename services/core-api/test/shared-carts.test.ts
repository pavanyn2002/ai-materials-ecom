// Shared carts (docs/design/shared-carts.md H1–H4): a contractor shares a cart as a link; anyone
// with it sees it priced now; a customer copies it into their own cart and pays for it themselves.
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { commerceCartLines, commerceSharedCarts } from './schema';
import { startHarness, type Harness } from './harness';
import { marketplaceFixtures } from './marketplace-fixtures';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const m = marketplaceFixtures(() => h);
/** The contractor who shares (a different person from the paying customer). */
const sharer = () => h.client('org-owner');
const SHARER_ID = 'usr_01M4T0000000000000000OWNER';

async function sharedLink() {
  const set = await m.market();
  for (const [variantId, quantity, offerId] of [
    [set.tiles, 10, set.tileOffer],
    [set.adhesive, 5, set.adhesiveOffer],
  ] as const) {
    const res = await sharer().PUT('/v1/cart/lines/{variantId}', {
      params: { path: { variantId } },
      body: { quantity, offerId },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  }
  const shared = await sharer().POST('/v1/cart/shares', {
    body: { note: 'Materials for the kitchen floor.' },
  });
  expect(shared.response.status, JSON.stringify(shared.error)).toBe(201);
  return { set, share: shared.data!.share, token: shared.data!.token };
}

const open = (token: string) =>
  h.client().POST('/v1/shared-carts/open', {
    body: { token, city: 'Bengaluru', pincode: '560038' },
  });
const take = (token: string, client = m.customer()) =>
  client.POST('/v1/shared-carts/take', {
    body: { token, city: 'Bengaluru', pincode: '560038' },
  });

describe('a shared cart (H1–H3)', () => {
  it('keeps only the token hash, prices the lines now, and records the opening', async () => {
    const { share, token } = await sharedLink();
    const [row] = await h.service.db
      .select()
      .from(commerceSharedCarts)
      .where(eq(commerceSharedCarts.id, share.id));
    expect(row?.tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(row?.lines).toEqual([
      expect.objectContaining({ quantity: 10 }),
      expect.objectContaining({ quantity: 5 }),
    ]);
    const seen = await open(token);
    expect(seen.data, JSON.stringify(seen.error)).toMatchObject({
      note: 'Materials for the kitchen floor.',
      lines: [
        { quantity: 10, offer: { pricePaise: '100000' } },
        { quantity: 5, offer: { pricePaise: '40000' } },
      ],
    });
    // Openings at the same moment are each counted (H4).
    await Promise.all([open(token), open(token)]);
    const mine = await sharer().GET('/v1/cart/shares');
    expect(mine.data?.shares[0]).toMatchObject({ openedCount: 3, takenCount: 0, boughtAt: null });
  });

  it('copies into the taker’s own cart, and a paid checkout marks it bought', async () => {
    const { share, token } = await sharedLink();
    const taken = await take(token);
    expect(taken.data, JSON.stringify(taken.error)).toEqual({ skipped: [] });
    const lines = await h.service.db
      .select()
      .from(commerceCartLines)
      .where(eq(commerceCartLines.customerId, 'usr_01M4T0000000000000000HOUSE'));
    expect(lines.map((l) => l.quantity).sort((a, b) => a - b)).toEqual([5, 10]);
    // Taking again counts the taker once.
    await take(token);
    const placed = await m.checkOut();
    await m.pay(placed.checkout);
    const [row] = await h.service.db
      .select()
      .from(commerceSharedCarts)
      .where(eq(commerceSharedCarts.id, share.id));
    expect(row).toMatchObject({ takenCount: 1 });
    expect(row?.boughtAt).not.toBeNull();
    // The sharer's own cart is untouched; they pay and are paid nothing (D12).
    const sharerLines = await h.service.db
      .select()
      .from(commerceCartLines)
      .where(eq(commerceCartLines.customerId, SHARER_ID));
    expect(sharerLines).toHaveLength(2);
  });

  it('shows nothing once revoked or expired, and refuses sharing an empty cart', async () => {
    const { share, token } = await sharedLink();
    const revoked = await sharer().POST('/v1/cart/shares/{id}/revoke', {
      params: { path: { id: share.id } },
    });
    expect(revoked.data?.revokedAt).not.toBeNull();
    expect((await open(token)).response.status).toBe(404);
    expect((await take(token)).response.status).toBe(404);

    const again = await sharer().POST('/v1/cart/shares', { body: { note: null } });
    h.clock.advance(15 * 86_400_000);
    expect((await open(again.data!.token)).response.status).toBe(404);
    // An unknown token answers the same.
    expect((await open('A'.repeat(43))).response.status).toBe(404);

    const empty = await m.customer().POST('/v1/cart/shares', { body: { note: null } });
    expect(empty.error?.error.code).toBe('CART_EMPTY');
  });

  it('counts its sharer’s own take without marking it bought, and only its sharer revokes it', async () => {
    const { share, token } = await sharedLink();
    expect((await take(token, sharer())).data).toEqual({ skipped: [] });
    const stranger = await m.customer().POST('/v1/cart/shares/{id}/revoke', {
      params: { path: { id: share.id } },
    });
    expect(stranger.response.status).toBe(404);
    const [row] = await h.service.db
      .select()
      .from(commerceSharedCarts)
      .where(eq(commerceSharedCarts.id, share.id));
    expect(row).toMatchObject({ revokedAt: null, takenCount: 1, boughtAt: null });
  });
});
