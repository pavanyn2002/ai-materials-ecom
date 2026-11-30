// A material checkout paid by the buyer's bank transfer (docs/design/material-bank-transfer.md;
// plan TD-13), on Postgres with the harness's Payments fake: refused switched off, below its
// minimum or with an EMI plan, holding nothing; one account for a two-seller checkout, shown only
// to its buyer and only once Payments' intent is verified, with the parts it pays; the stock held
// for the whole window (or the card's, when told not to); one credit paying every part once; the
// window lapsing and the buyer cancelling while a transfer is on its way; Payments down; the
// buyer's payment view; and the check finding a returned payment whose refund failed.
import { randomUUID } from 'node:crypto';
import { auditLog } from '@platform/db-kit';
import { newId } from '@platform/kernel';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  commerceCheckouts,
  commerceOrderExceptions,
  commercePriceItems,
  commerceStockReservations,
  configValues,
} from './schema';
import { SELLER, SITE } from './commerce-fixtures';
import { ORG_T, startHarness, type Harness } from './harness';
import { CONTACT, marketplaceFixtures, SELLER_TWO } from './marketplace-fixtures';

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
  h.checkoutPayments.processing.clear();
  h.checkoutPayments.down = false;
});

type Client = ReturnType<Harness['client']>;
type Res<T> = { response: Response; error?: unknown; data?: T };
interface TransferView {
  checkoutId: string;
  status: string;
  payPaise: string;
  closesAt: string;
  holdsStock: boolean;
  account: { accountNumber: string; ifsc: string; beneficiaryName: string } | null;
  problem: string | null;
  parts: {
    kind: string;
    orderId: string | null;
    sellerOrgId: string | null;
    amountPaise: string;
  }[];
  credits: { id: string; outcome: string; amountPaise: string; refund: unknown }[];
}

const OUTSIDER = 'usr_01M4T0000000000000OUTSIDER';
const OUTSIDER_SITE = 'adr_01M4T000000000000000ADDR03';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const db = () => h.service.db;
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;
const call = <T>(who: Client, method: 'GET' | 'POST', path: string, params: object = {}) =>
  (who[method] as (p: string, o: unknown) => Promise<Res<T>>).call(who, path, params);

/** A value of the register from a minute ago, as an activation leaves it. */
async function setting(key: string, value: unknown, scope = 'default') {
  h.clock.advance(1_000);
  const from = new Date(h.clock.now().getTime() - 60_000);
  await db()
    .insert(configValues)
    .values({
      id: newId('cfv'),
      key,
      scope,
      value,
      validFrom: from,
      status: 'active',
      approval: 'one',
      createdBy: 'system',
      createdAt: from,
      activatedBy: 'system',
      activatedAt: from,
    });
  await h.deps.settings.reload();
}
const switchOn = () => setting('commerce.checkout.bank_transfer.enabled', true);

const checkOutBody = (extra: Record<string, unknown> = {}) => ({
  params: { header: { 'idempotency-key': randomUUID() } },
  body: { addressId: SITE, contact: CONTACT, payWith: 'bank_transfer', ...extra },
});
const tryCheckOut = (extra: Record<string, unknown> = {}) =>
  call<{ checkout: { id: string } }>(m.customer(), 'POST', '/v1/checkouts', checkOutBody(extra));
const transferOf = (checkoutId: string, who: Client = m.customer()) =>
  call<TransferView>(who, 'GET', '/v1/checkouts/{id}/bank-transfer', {
    params: { path: { id: checkoutId } },
  });
const cartTransfer = () =>
  call<{ status: string; minPaise: string; windowHours: number; holdsStock: boolean }>(
    m.customer(),
    'GET',
    '/v1/cart/bank-transfer',
  );
const stockOf = async (offerId: string) => {
  const [row] = await db()
    .select()
    .from(commercePriceItems)
    .where(eq(commercePriceItems.id, offerId));
  return { onHand: row!.stockOnHand, reserved: row!.stockReserved };
};
const heldReservations = () =>
  db().select().from(commerceStockReservations).where(eq(commerceStockReservations.status, 'held'));
const audits = (action: string) => db().select().from(auditLog).where(eq(auditLog.action, action));

/** The two-seller cart: 10 boxes of tiles and 5 bags of adhesive. */
async function cart() {
  const set = await m.market();
  await m.addToCart(set.tiles, 10, set.tileOffer);
  await m.addToCart(set.adhesive, 5, set.adhesiveOffer);
  return set;
}

/** The cart checked out by bank transfer, switched on: its checkout, orders and offers. */
async function byTransfer() {
  const set = await cart();
  await switchOn();
  const placed = await m.checkOut({ payWith: 'bank_transfer' });
  const rows = await Promise.all(placed.checkout.orders.map((o) => m.order(o.id)));
  const tile = rows.find((o) => o.sellerOrgId === SELLER)!;
  const glue = rows.find((o) => o.sellerOrgId === SELLER_TWO)!;
  return { ...set, placed, checkout: placed.checkout, tile, glue };
}

describe('choosing a bank transfer (T2)', () => {
  it('is refused switched off, below the minimum, or with an EMI plan, holding nothing', async () => {
    const set = await cart();
    expect((await cartTransfer()).data).toMatchObject({ status: 'off', windowHours: 24 });
    const off = await tryCheckOut();
    expect(off.response.status).toBe(422);
    expect(code(off)).toBe('BANK_TRANSFER_UNAVAILABLE');

    await switchOn();
    expect((await cartTransfer()).data).toMatchObject({
      status: 'ready',
      minPaise: '1000000',
      holdsStock: true,
    });
    await setting('commerce.checkout.bank_transfer.min_paise', 100_000_000);
    const small = await tryCheckOut();
    expect(code(small)).toBe('BANK_TRANSFER_BELOW_MIN');
    const emi = await tryCheckOut({ emiPlan: { issuer: 'HDFC', tenureMonths: 3 } });
    expect(code(emi)).toBe('BANK_TRANSFER_EMI');
    // Batch 13: a shared trip's day is fixed at checkout, a transfer may arrive days later.
    const shared = await tryCheckOut({ sharedTrip: { tripFreightPaise: '100' } });
    expect(shared.response.status).toBe(409);
    expect(code(shared)).toBe('SHARED_TRIP_UNAVAILABLE');

    expect(await stockOf(set.tileOffer)).toEqual({ onHand: 60, reserved: 0 });
    expect(await heldReservations()).toHaveLength(0);
    expect(await db().select().from(commerceCheckouts)).toHaveLength(0);
    expect(h.checkoutPayments.opened.size).toBe(0);
  });

  it('reads each choice for the buying business before the default (§5)', async () => {
    const org = ORG_T;
    await setting('commerce.checkout.bank_transfer.enabled', true, `party:${org}`);
    await setting('commerce.checkout.bank_transfer.min_paise', 5_000_000, `party:${org}`);
    await setting('commerce.checkout.bank_transfer.window_hours', 48, `party:${org}`);
    await setting('commerce.checkout.bank_transfer.hold_stock', false, `party:${org}`);
    const transfers = m.commerce().checkoutTransfers;
    expect(transfers.availability(org)).toEqual({
      status: 'ready',
      minPaise: 5_000_000n,
      windowHours: 48,
      holdsStock: false,
    });
    // Anyone else keeps the defaults.
    expect(transfers.availability(null)).toEqual({
      status: 'off',
      minPaise: 1_000_000n,
      windowHours: 24,
      holdsStock: true,
    });
  });

  it('holds nothing when Payments cannot open the account (T10)', async () => {
    const set = await cart();
    await switchOn();
    h.checkoutPayments.down = true;
    const down = await tryCheckOut();
    expect(down.response.status).toBe(503);
    expect(await stockOf(set.tileOffer)).toEqual({ onHand: 60, reserved: 0 });
    expect(await db().select().from(commerceCheckouts)).toHaveLength(0);
  });
});

describe('the account, verified and bound to the checkout (T1, T5, T6)', () => {
  it('opens one account for the checkout and shows it to its buyer with the parts it pays', async () => {
    const opened = h.clock.now().getTime();
    const { placed, checkout, tile, glue } = await byTransfer();
    expect(checkout.payWith).toBe('bank_transfer');
    expect(placed.payment).toMatchObject({ kind: 'bank_transfer' });
    // One intent, opened as a transfer, closing a day after checkout.
    expect(h.checkoutPayments.opened.size).toBe(1);
    expect([...h.checkoutPayments.transfers.keys()]).toHaveLength(1);
    const row = (
      await db().select().from(commerceCheckouts).where(eq(commerceCheckouts.id, checkout.id))
    )[0]!;
    expect(row.payWith).toBe('bank_transfer');
    expect(row.expiresAt.getTime() - opened).toBeGreaterThanOrEqual(24 * HOUR);
    expect(row.expiresAt.getTime() - opened).toBeLessThan(24 * HOUR + MINUTE);

    const view = await transferOf(checkout.id);
    expect(view.response.status, JSON.stringify(view.error)).toBe(200);
    const parts = view.data!.parts;
    const partOf = (id: string) => parts.find((p) => p.orderId === id)!;
    expect(partOf(tile.id)).toMatchObject({
      kind: 'order',
      sellerOrgId: SELLER,
      amountPaise: String(tile.amountPaise + tile.freightPaise + tile.freightGstPaise),
    });
    expect(partOf(glue.id).sellerOrgId).toBe(SELLER_TWO);
    expect(view.data).toMatchObject({
      checkoutId: checkout.id,
      status: 'waiting',
      closesAt: row.expiresAt.toISOString(),
      holdsStock: true,
      problem: null,
      account: { accountNumber: '22233300000000009', ifsc: 'MOCK0000001' },
      credits: [],
    });
    expect(BigInt(view.data!.payPaise)).toBe(
      parts.reduce((sum, p) => sum + BigInt(p.amountPaise), 0n),
    );
    // Paying again replays the same account.
    const again = await call<{ intentId: string; payment: { kind: string } }>(
      m.customer(),
      'POST',
      '/v1/checkouts/{id}/pay',
      { params: { path: { id: checkout.id } } },
    );
    expect(again.data).toMatchObject({
      intentId: tile.intentId,
      payment: { kind: 'bank_transfer' },
    });
    expect(h.checkoutPayments.opened.size).toBe(1);
  });

  it('answers another customer 404 and a card checkout 404', async () => {
    const { checkout } = await byTransfer();
    expect((await transferOf(checkout.id, h.client('outsider'))).response.status).toBe(404);
    const card = await m.checkOut();
    expect((await transferOf(card.checkout.id)).response.status).toBe(404);
  });

  it('shows no account when Payments’ intent fails a check, and none while Payments is down', async () => {
    const { checkout, tile } = await byTransfer();
    h.checkoutPayments.tampered.set(tile.intentId, { amountPaise: 1n });
    const wrong = await transferOf(checkout.id);
    expect(wrong.response.status).toBe(200);
    expect(wrong.data).toMatchObject({ account: null, problem: 'unverified' });
    const [audit] = await audits('commerce.checkout.transfer_unverified');
    expect(audit?.after).toMatchObject({ failed: 'amount' });
    h.checkoutPayments.tampered.clear();

    // Payments has just taken the money (or closed the account) and Commerce has not heard yet:
    // no account is shown, and it is not a failed check (nothing to audit, no "do not send").
    for (const status of ['captured', 'expired']) {
      h.checkoutPayments.tampered.set(tile.intentId, { status });
      const closed = await transferOf(checkout.id);
      expect(closed.data).toMatchObject({ status: 'waiting', account: null, problem: null });
    }
    expect(await audits('commerce.checkout.transfer_unverified')).toHaveLength(1);
    // A state Commerce does not know is a failed check.
    h.checkoutPayments.tampered.set(tile.intentId, { status: 'frozen' });
    expect((await transferOf(checkout.id)).data).toMatchObject({ problem: 'unverified' });
    h.checkoutPayments.tampered.clear();

    h.checkoutPayments.down = true;
    const down = await transferOf(checkout.id);
    expect(down.response.status).toBe(503);
    expect(code(down)).toBe('PAYMENTS_UNAVAILABLE');
  });
});

describe('the stock while the money travels (T4)', () => {
  it('holds it for the whole window: another buyer cannot take it meanwhile', async () => {
    const { tileOffer, tiles } = await byTransfer();
    const [reservation] = await heldReservations();
    const opened = reservation!.createdAt.getTime();
    expect(reservation!.expiresAt.getTime() - opened).toBe((24 * 60 + 5) * MINUTE);
    h.clock.advance(36 * MINUTE);
    await m.commerce().stock.releaseExpired();
    expect(await stockOf(tileOffer)).toEqual({ onHand: 60, reserved: 10 });
    // The other buyer wants 55 of the 50 left.
    await m
      .commerce()
      .cart.set(OUTSIDER, { variantId: tiles, quantity: 55, offerId: tileOffer }, null);
    h.addresses.set(OUTSIDER_SITE, {
      id: OUTSIDER_SITE,
      ownerId: OUTSIDER,
      line1: '9 MG Road',
      line2: null,
      landmark: null,
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560001',
      contactName: null,
    });
    const theirs = await h.client('outsider').POST('/v1/checkouts', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: { addressId: OUTSIDER_SITE, contact: CONTACT },
    });
    expect(theirs.response.status).toBeGreaterThanOrEqual(409);
    expect(await stockOf(tileOffer)).toEqual({ onHand: 60, reserved: 10 });
  });

  it('holds it only for the card’s time to pay when told not to', async () => {
    const set = await cart();
    await switchOn();
    await setting('commerce.checkout.bank_transfer.hold_stock', false);
    await m.checkOut({ payWith: 'bank_transfer' });
    const [reservation] = await heldReservations();
    expect(reservation!.expiresAt.getTime() - reservation!.createdAt.getTime()).toBe(35 * MINUTE);
    h.clock.advance(36 * MINUTE);
    await m.commerce().stock.releaseExpired();
    expect(await stockOf(set.tileOffer)).toEqual({ onHand: 60, reserved: 0 });
    expect((await cartTransfer()).data?.holdsStock).toBe(false);
  });
});

describe('the credit and the window (T7 to T9)', () => {
  it('pays every part from one credit, once, and shows what arrived', async () => {
    const { checkout, tile, glue, tileOffer } = await byTransfer();
    await m.pay(checkout);
    await m.pay(checkout);
    expect((await m.order(tile.id)).status).toBe('paid');
    expect((await m.order(glue.id)).status).toBe('paid');
    expect(await stockOf(tileOffer)).toEqual({ onHand: 50, reserved: 0 });
    expect(await m.events('commerce.seller_order.paid.v1')).toHaveLength(2);
    h.checkoutPayments.settle(tile.intentId, 'captured');
    h.checkoutPayments.credits.set(tile.intentId, [
      {
        id: 'btc_1',
        utr: null,
        amountPaise: 99n,
        appliedPaise: 0n,
        outcome: 'short',
        receivedAt: h.clock.now(),
        refund: {
          id: 'rf_short',
          status: 'completed',
          amountPaise: 99n,
          failureCode: null,
          completedAt: h.clock.now(),
        },
      },
    ]);
    const view = await transferOf(checkout.id);
    expect(view.data).toMatchObject({ status: 'paid', account: null, problem: null });
    expect(view.data!.credits).toEqual([
      expect.objectContaining({ id: 'btc_1', outcome: 'short', amountPaise: '99' }),
    ]);
  });

  it('lapses when the window closes unpaid: the orders cancelled and the stock back', async () => {
    const { checkout, tile, glue, tileOffer } = await byTransfer();
    for (const order of [tile, glue]) {
      await m.paymentEvent('payments.intent.expired.v1', {
        intentId: order.intentId,
        holdId: order.holdId,
        purposeRef: order.id,
      });
    }
    expect((await m.order(tile.id)).status).toBe('cancelled');
    expect(await stockOf(tileOffer)).toEqual({ onHand: 60, reserved: 0 });
    h.checkoutPayments.settle(tile.intentId, 'expired');
    const view = await transferOf(checkout.id);
    expect(view.data).toMatchObject({ status: 'lapsed', account: null });
  });

  it('refuses a cancel while a transfer is being processed, and cancels once it is not', async () => {
    const { checkout, tile, tileOffer } = await byTransfer();
    h.checkoutPayments.processing.add(tile.intentId);
    const busy = await call(m.customer(), 'POST', '/v1/checkouts/{id}/cancel', {
      params: { path: { id: checkout.id } },
    });
    expect(code(busy)).toBe('PAYMENT_PROCESSING');
    expect(await stockOf(tileOffer)).toEqual({ onHand: 60, reserved: 10 });
    h.checkoutPayments.processing.clear();
    const done = await call<{ status: string }>(m.customer(), 'POST', '/v1/checkouts/{id}/cancel', {
      params: { path: { id: checkout.id } },
    });
    expect(done.data?.status).toBe('lapsed');
    expect(await stockOf(tileOffer)).toEqual({ onHand: 60, reserved: 0 });
  });
});

describe('the buyer’s view and the check (T12)', () => {
  it('says the order waits for a bank transfer until the account closes', async () => {
    const { checkout, tile } = await byTransfer();
    const row = (
      await db().select().from(commerceCheckouts).where(eq(commerceCheckouts.id, checkout.id))
    )[0]!;
    const view = await call<{ state: string; method: string; payBy: string | null }>(
      m.customer(),
      'GET',
      '/v1/checkouts/{id}/orders/{orderId}/payment',
      { params: { path: { id: checkout.id, orderId: tile.id } } },
    );
    expect(view.response.status, JSON.stringify(view.error)).toBe(200);
    expect(view.data).toMatchObject({
      state: 'initiated',
      method: 'bank_transfer',
      payBy: row.expiresAt.toISOString(),
    });
  });

  it('opens Ops’ exception for a returned payment whose refund failed on a cancelled order', async () => {
    const { checkout, tile, glue } = await byTransfer();
    await call(m.customer(), 'POST', '/v1/checkouts/{id}/cancel', {
      params: { path: { id: checkout.id } },
    });
    expect((await m.order(tile.id)).status).toBe('cancelled');
    h.milestonePayments.viewsOn = true;
    // A transfer after the cancel was returned by Payments, and the aggregator failed the return.
    const returned = {
      id: 'rf_late_1',
      kind: 'excess_payment' as const,
      amountPaise: 2_000_000n,
      contributionPaise: 0n,
      status: 'failed',
      reason: 'late_payment',
      failureCode: 'BANK_ACCOUNT_CLOSED',
      createdAt: h.clock.now(),
      completedAt: null,
    };
    for (const order of [tile, glue]) {
      h.milestonePayments.holdOverrides.set(order.holdId, {
        status: 'void',
        refunds: order === tile ? [returned] : [],
      });
    }
    try {
      await m.commerce().orderMoney.sweep();
      h.clock.advance(61 * MINUTE);
      await m.commerce().orderMoney.sweep();
      h.clock.advance(16 * MINUTE);
      await m.commerce().orderMoney.sweep();
      const opened = await db()
        .select()
        .from(commerceOrderExceptions)
        .where(
          and(
            eq(commerceOrderExceptions.orderId, tile.id),
            eq(commerceOrderExceptions.kind, 'payment_mismatch'),
          ),
        );
      expect(opened).toHaveLength(1);
      expect(opened[0]!.note).toContain('payment_return_failed (rf_late_1)');
      h.checkoutPayments.credits.set(tile.intentId, [
        {
          id: 'btc_late',
          utr: null,
          amountPaise: 2_000_000n,
          appliedPaise: 0n,
          outcome: 'late',
          receivedAt: h.clock.now(),
          refund: {
            id: 'rf_late_1',
            status: 'failed',
            amountPaise: 2_000_000n,
            failureCode: 'BANK_ACCOUNT_CLOSED',
            completedAt: null,
          },
        },
      ]);
      const ops = await call<{ transfer: { credits: { outcome: string }[] } | null }>(
        m.admin(),
        'GET',
        '/admin/seller-orders/{id}/payments',
        { params: { path: { id: tile.id } } },
      );
      expect(ops.response.status, JSON.stringify(ops.error)).toBe(200);
      expect(ops.data!.transfer!.credits.map((c) => c.outcome)).toEqual(['late']);
      // A lapsed checkout's order reads nothing from Payments: its transfer page shows the
      // returned payment instead (above), never the order's own refunds.
      const buyer = await call<{ refunds: { source: string; returnedAs: string | null }[] }>(
        m.customer(),
        'GET',
        '/v1/checkouts/{id}/orders/{orderId}/payment',
        { params: { path: { id: checkout.id, orderId: tile.id } } },
      );
      expect(buyer.data?.refunds ?? []).toEqual([]);
    } finally {
      h.milestonePayments.viewsOn = false;
      h.milestonePayments.holdOverrides.clear();
    }
  });
});
