// Commerce's limits and windows as settings (docs/design/configuration.md §10 S3, R2-74): a limit
// changed in the console applies to the next request; a dated window applies to orders from its
// start and each order keeps the window in force at its payment or delivery (C3).
import type { Permission } from '@platform/authz';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ACCEPT_HOURS,
  CART_CONSIGNMENTS,
  CLAIM_HOURS,
  commerceStockReservations,
  LINE_QUANTITY,
  RELEASE_DAYS,
} from '../src/modules/commerce';
import { PAYMENT_WINDOW, type SettingDefinition } from '../src/modules/settings';
import { startHarness, type Harness } from './harness';
import { marketplaceFixtures } from './marketplace-fixtures';
import { previewDrafts } from './preview-helpers';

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

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const permissions: Permission[] = ['commerce:manage', 'config:manage', 'config:activate'];
const author = { id: 'usr_commerce_author', permissions };
const second = { id: 'usr_commerce_second', permissions };

/**
 * A value in force from now (one person) or from `from` (two people, after a preview: the
 * refunds policy's windows are policy changes, A6).
 */
async function set(setting: SettingDefinition, value: number, from?: Date) {
  const row = await h.deps.settings.create(
    setting.key,
    from ? { value, validFrom: from } : { value },
    author,
  );
  if (row.status !== 'draft') return;
  await previewDrafts(h, { settings: [row.id] });
  await h.deps.settings.activate(row.id, second);
}

describe('limits read at each request', () => {
  it('a cart takes the seller locations and quantities the settings allow now', async () => {
    const market = await m.market();
    await set(CART_CONSIGNMENTS, 1);
    await m.addToCart(market.tiles, 2, market.tileOffer);
    const other = await m.customer().PUT('/v1/cart/lines/{variantId}', {
      params: { path: { variantId: market.adhesive } },
      body: { quantity: 1, offerId: market.adhesiveOffer },
    });
    expect(other.response.status).toBe(422);
    expect(other.error).toMatchObject({ error: { code: 'CART_FULL' } });

    await set(LINE_QUANTITY, 5);
    const many = await m.customer().PUT('/v1/cart/lines/{variantId}', {
      params: { path: { variantId: market.tiles } },
      body: { quantity: 6, offerId: market.tileOffer },
    });
    expect(many.response.status).toBe(422);
    expect(many.error).toMatchObject({ error: { code: 'QUANTITY_INVALID' } });
  });
});

describe('windows an order keeps (C3)', () => {
  it('acceptance from the payment, release and claims from the delivery', async () => {
    const from = new Date(h.clock.now().getTime() + 10 * 60_000);
    await set(ACCEPT_HOURS, 12, from);
    await set(RELEASE_DAYS, 10, from);
    await set(CLAIM_HOURS, 24, from);
    h.clock.set(new Date(from.getTime() + 1));

    const { tileOrder } = await m.paidCheckout();
    const paid = await m.order(tileOrder);
    expect(paid.acceptBy!.getTime() - paid.updatedAt.getTime()).toBe(12 * HOUR_MS);

    await m.accept(tileOrder);
    await m.carry('2026-10-16T10:30:00.000Z');
    const delivered = await m.order(tileOrder);
    expect(delivered.status).toBe('delivered');
    expect(delivered.releaseAt!.getTime()).toBe(delivered.deliveredAt!.getTime() + 10 * DAY_MS);
    expect(delivered.claimWindowHours).toBe(24);

    // A later change does not move an order already delivered.
    await set(CLAIM_HOURS, 72, new Date(h.clock.now().getTime() + 10 * 60_000));
    h.clock.advance(DAY_MS);
    expect((await m.order(tileOrder)).claimWindowHours).toBe(24);
  });

  it('holds a checkout’s stock the time to pay and five minutes, read at one instant', async () => {
    const from = new Date(h.clock.now().getTime() + 10 * 60_000);
    await set(PAYMENT_WINDOW, 60, from);
    h.clock.set(new Date(from.getTime() + 1));
    const market = await m.market();
    await m.addToCart(market.tiles, 2, market.tileOffer);
    await m.checkOut();
    const [held] = await h.service.db.select().from(commerceStockReservations);
    expect(held!.expiresAt.getTime() - h.clock.now().getTime()).toBe(65 * 60_000);
  });
});
