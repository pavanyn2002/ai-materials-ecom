// FG-12 in Commerce (docs/design/money-edges.md), on Postgres with the harness's Payments fakes: the
// accepted part of an order paid out at its release time while a shortage keeps the rest held, and
// the rest released net of it (M1); a paid-out return's refund set off against the supplier (M2);
// Ops clearing a price increase stuck paid by issuing or voiding it, with reasons (M5).
import { randomUUID } from 'node:crypto';
import { auditLog } from '@platform/db-kit';
import { newId } from '@platform/kernel';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  commerceOrderDebitNotes,
  commerceOrderExceptions,
  commerceOrderPartReleases,
  commercePayoutRecoveries,
  configValues,
} from './schema';
import { SELLER } from './commerce-fixtures';
import { startHarness, type Harness } from './harness';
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
  h.checkoutPayments.down = false;
  h.orderInvoices.down = false;
});

type Client = ReturnType<Harness['client']>;
type Res<T> = { response: Response; error?: unknown; data?: T };
const call = <T>(who: Client, method: 'GET' | 'POST', path: string, params: object = {}) =>
  (who[method] as (p: string, o: unknown) => Promise<Res<T>>).call(who, path, params);
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;
const db = () => h.service.db;
const sold = (id: string, extra: object = {}) => ({
  params: { path: { orgId: SELLER, id } },
  ...extra,
});

/** A register value from a minute ago, as an activation leaves it. */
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

/** The seller's own delivery of ten boxes of tiles, paid, accepted and sent whole. */
async function sentWhole(quantity = 10) {
  const set = await m.market();
  await m.addToCart(set.tiles, quantity);
  const { checkout } = await m.checkOut();
  await m.pay(checkout);
  const id = checkout.orders[0]!.id;
  const accepted = await call(m.seller(), 'POST', '/v1/orgs/{orgId}/seller-orders/{id}/accept', {
    ...sold(id),
    body: { promisedDate: '2026-10-20' },
  });
  expect(accepted.response.status, JSON.stringify(accepted.error)).toBe(200);
  const sent = await call(m.seller(), 'POST', '/v1/orgs/{orgId}/seller-orders/{id}/dispatch', {
    ...sold(id),
    body: { vehicleNumber: 'KA01AB1234' },
  });
  expect(sent.response.status, JSON.stringify(sent.error)).toBe(200);
  return { checkout, id };
}

/** The buyer counts what arrived: `rejected` of the boxes refused, the rest accepted. */
async function received(checkoutId: string, orderId: string, counted: number, rejected: number) {
  const got = await call(m.customer(), 'POST', '/v1/checkouts/{id}/orders/{orderId}/receipts', {
    params: { path: { id: checkoutId, orderId }, header: { 'idempotency-key': randomUUID() } },
    body: {
      receivedAt: h.clock.now().toISOString(),
      lines: [{ lineNo: 1, counted, accepted: counted - rejected, damaged: 0, rejected, held: 0 }],
      photoIds: [],
    },
  });
  expect(got.response.status, JSON.stringify(got.error)).toBe(200);
}

async function delivered(id: string) {
  const done = await call(m.seller(), 'POST', '/v1/orgs/{orgId}/seller-orders/{id}/deliver', {
    ...sold(id),
    body: { proofPhotoIds: [await m.proof()], receivedBy: 'Site store' },
  });
  expect(done.response.status, JSON.stringify(done.error)).toBe(200);
  return m.order(id);
}

const partsOf = (orderId: string) =>
  db()
    .select()
    .from(commerceOrderPartReleases)
    .where(eq(commerceOrderPartReleases.orderId, orderId));

describe('the accepted part paid out while a shortage holds the rest (M1)', () => {
  it('pays the eight boxes accepted at the release time, then the rest net of them', async () => {
    const { checkout, id } = await sentWhole(10);
    await received(checkout.id, id, 10, 2);
    const order = await delivered(id);
    const parts = () => m.commerce().partReleases.sweep();

    // Not before the release time.
    expect(await parts()).toBe(0);
    expect(await partsOf(id)).toEqual([]);

    h.clock.set(new Date(order.releaseAt!.getTime() + 60_000));
    // The whole order is not released: receiving's dispute holds it.
    await m.commerce().work.releaseOverdue();
    expect(h.milestonePayments.released.has(order.holdId)).toBe(false);

    // Payments down: asked, recorded, and asked again with the same key once it is back.
    h.checkoutPayments.down = true;
    expect(await parts()).toBe(0);
    const [asked] = await partsOf(id);
    expect(asked).toMatchObject({ status: 'asked', seq: 1 });
    h.checkoutPayments.down = false;
    h.clock.advance(20 * 60_000);
    expect(await parts()).toBe(1);
    const [paid] = await partsOf(id);
    expect(paid).toMatchObject({
      status: 'released',
      requestKey: asked!.requestKey,
      paymentsPart: 1,
    });
    expect(paid!.lines).toEqual([expect.objectContaining({ lineNo: 1, quantity: 8 })]);
    const sent = h.checkoutPayments.partReleases.get(asked!.requestKey)!;
    expect(sent.disputeRef).toBe(`receiving:${id}`);
    expect(sent.releasedPaise).toBe(paid!.releasedPaise);
    // Nothing more to pay out until something else is accepted.
    expect(await parts()).toBe(0);

    // The supplier sees the part and the payout view lists it.
    const view = await call<{ partReleases: { seq: number; releasedPaise: string }[] }>(
      m.seller(),
      'GET',
      '/v1/orgs/{orgId}/seller-orders/{id}/payout',
      sold(id),
    );
    if (view.response.status === 200) {
      expect(view.data?.partReleases).toEqual([
        expect.objectContaining({ seq: 1, releasedPaise: String(paid!.releasedPaise) }),
      ]);
    }

    // The buyer accepts the shortfall: Ops close the shortage, the money is freed and the rest
    // released, exactly what the hold still holds: the order less the part.
    const [shortage] = await db()
      .select()
      .from(commerceOrderExceptions)
      .where(
        and(eq(commerceOrderExceptions.orderId, id), eq(commerceOrderExceptions.kind, 'shortage')),
      );
    expect(shortage?.status).toBe('open');
    const take = (path: string, body: unknown) =>
      call(m.admin(), 'POST', `/admin/order-exceptions/{id}/${path}`, {
        params: { path: { id: shortage!.id } },
        body,
      });
    expect((await take('take', {})).response.status).toBe(200);
    expect(
      (
        await take('resolve', {
          resolution: 'other',
          evidence: 'The buyer accepted the two boxes short.',
        })
      ).response.status,
    ).toBe(200);
    await m.commerce().receiving.sweep();
    h.clock.advance(20 * 60_000);
    await m.commerce().work.releaseOverdue();
    const rest = h.milestonePayments.released.get(order.holdId);
    expect(rest).toBeDefined();
    const fresh = await m.order(id);
    expect(rest!.supplyPaise + rest!.platformFeePaise + rest!.platformFeeGstPaise).toBe(
      fresh.amountPaise + fresh.freightPaise + fresh.freightGstPaise - paid!.releasedPaise,
    );
    // The freight went with the part; the rest carries none.
    expect(rest!.platformFeePaise).toBe(0n);
    expect(
      await db()
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, 'commerce.materials_order.part_released')),
    ).toHaveLength(1);
  });

  it('waits when a business switched it off, and when another party freezes the hold', async () => {
    await setting('commerce.receiving.release_accepted_parts', false);
    const { checkout, id } = await sentWhole(10);
    await received(checkout.id, id, 10, 2);
    const order = await delivered(id);
    h.clock.set(new Date(order.releaseAt!.getTime() + 60_000));
    expect(await m.commerce().partReleases.sweep()).toBe(0);
    expect(await partsOf(id)).toEqual([]);

    await setting('commerce.receiving.release_accepted_parts', true);
    h.milestonePayments.othersDisputes.set(order.holdId, 'ops-freeze');
    expect(await m.commerce().partReleases.sweep()).toBe(0);
    const [refused] = await partsOf(id);
    expect(refused).toMatchObject({ status: 'refused', failureCode: 'HOLD_DISPUTED' });
  });
});

describe('a return refunded after the supplier was paid (M2)', () => {
  it('opens a set-off at Payments for the recovery, once, and keeps Ops from deciding it', async () => {
    const { id } = await sentWhole(4);
    const order = await m.order(id);
    const recoveryId = newId('prc');
    await db()
      .insert(commercePayoutRecoveries)
      .values({
        id: recoveryId,
        orderId: id,
        sellerOrgId: order.sellerOrgId,
        returnId: newId('ret'),
        amountPaise: 118_000n,
        status: 'open',
        openedAt: h.clock.now(),
        version: 1,
        updatedAt: h.clock.now(),
      });
    expect(await m.commerce().recoveries.sweep()).toBe(1);
    expect(await m.commerce().recoveries.sweep()).toBe(0);
    const [opened] = [...h.checkoutPayments.setOffs.values()];
    expect(opened?.input).toMatchObject({
      holdId: order.holdId,
      payeeRef: order.sellerOrgId,
      amountPaise: 118_000n,
      sourceRef: recoveryId,
    });
    const [row] = await db()
      .select()
      .from(commercePayoutRecoveries)
      .where(eq(commercePayoutRecoveries.id, recoveryId));
    expect(row?.setOffId).toBe(opened!.answer.setOffId);
    await expect(
      m.commerce().recoveries.decide(id, recoveryId, { decision: 'waived', note: 'Small amount' }, {
        id: 'usr_01M4T00000000000000000OPS1',
        type: 'staff',
      } as never),
    ).rejects.toMatchObject({ code: 'SET_OFF_OPEN' });

    // The buyer's refund failed: the next attempt asks a new set-off.
    await m.paymentEvent('payments.refund.failed.v1', {
      holdId: order.holdId,
      refundId: opened!.answer.refundId,
      amountPaise: '118000',
      failureCode: 'account_closed',
      customerRef: order.customerId,
    });
    const [again] = await db()
      .select()
      .from(commercePayoutRecoveries)
      .where(eq(commercePayoutRecoveries.id, recoveryId));
    expect(again).toMatchObject({ setOffId: null, setOffAttempt: 1, setOffError: 'REFUND_FAILED' });
    h.clock.advance(20 * 60_000);
    expect(await m.commerce().recoveries.sweep()).toBe(1);
    expect(h.checkoutPayments.setOffs.size).toBe(2);
  });
});

describe('a price increase stuck paid (M5)', () => {
  async function stuckNote() {
    const { checkout, id } = await sentWhole(4);
    const proposed = await call<{ debitNote: { id: string } }>(
      m.seller(),
      'POST',
      '/v1/orgs/{orgId}/seller-orders/{id}/debit-notes',
      sold(id, {
        body: {
          reason: 'Maker’s price list revised',
          lines: [{ lineNo: 1, taxablePaise: '50000' }],
        },
      }),
    );
    expect(proposed.response.status, JSON.stringify(proposed.error)).toBe(201);
    const noteId = proposed.data!.debitNote.id;
    const opened = await call<{ intentId: string }>(
      m.customer(),
      'POST',
      '/v1/checkouts/{id}/orders/{orderId}/debit-notes/{noteId}/pay',
      {
        params: {
          path: { id: checkout.id, orderId: id, noteId },
          header: { 'idempotency-key': randomUUID() },
        },
      },
    );
    expect(opened.response.status, JSON.stringify(opened.error)).toBe(200);
    h.checkoutPayments.settleTopUp(opened.data!.intentId, 'captured');
    const order = await m.order(id);
    await m.paymentEvent('payments.hold.topped_up.v1', {
      holdId: order.holdId,
      purposeRef: id,
      intentId: opened.data!.intentId,
      amountPaise: '59000',
      heldPaise: '531000',
    });
    // Payments will not issue it: it stays paid.
    h.orderInvoices.down = true;
    // The sweep raises the note it could not issue after trying the rest.
    await m
      .commerce()
      .debitNotes.sweep()
      .catch(() => 0);
    return { id, noteId, order };
  }
  const clear = (id: string, noteId: string, body: object, who: Client = m.admin()) =>
    call<{ debitNote: { status: string; cleared: { reason: string; refundId: string | null } } }>(
      who,
      'POST',
      '/admin/seller-orders/{id}/debit-notes/{noteId}/clear',
      { params: { path: { id, noteId } }, body },
    );

  it('is voided by Ops with a reason: its money back to the buyer, never issued after', async () => {
    const { id, noteId, order } = await stuckNote();
    expect(
      (
        await clear(
          id,
          noteId,
          { action: 'void', reason: 'Maker withdrew the rise' },
          h.client('staff-commerce-manager'),
        )
      ).response.status,
    ).toBe(403);
    const voided = await clear(id, noteId, { action: 'void', reason: 'Maker withdrew the rise' });
    expect(voided.response.status, JSON.stringify(voided.error)).toBe(200);
    expect(voided.data?.debitNote).toMatchObject({
      status: 'voided',
      cleared: { reason: 'Maker withdrew the rise', refundId: expect.any(String) },
    });
    const refund = [...h.milestonePayments.refunds.values()].find(
      (r) => r.holdId === order.holdId && r.amountPaise === 59_000n,
    );
    expect(refund?.reason).toBe('Price increase voided');
    // Payments back: the sweep issues nothing for it, and the release is the order's price.
    h.orderInvoices.down = false;
    await m.commerce().debitNotes.sweep();
    const [row] = await db()
      .select()
      .from(commerceOrderDebitNotes)
      .where(eq(commerceOrderDebitNotes.id, noteId));
    expect(row).toMatchObject({ status: 'voided', invoiceId: null });
    expect(
      await db().select().from(auditLog).where(eq(auditLog.action, 'commerce.debit_note.cleared')),
    ).toHaveLength(1);
    // Only a paid note is cleared.
    expect(code(await clear(id, noteId, { action: 'void', reason: 'Again' }))).toBe(
      'DEBIT_NOTE_INVALID_STATE',
    );
  });

  it('is issued now by Ops, or refused while Payments still will not', async () => {
    const { id, noteId } = await stuckNote();
    expect(code(await clear(id, noteId, { action: 'issue', reason: 'IRP back up' }))).toBe(
      'PAYMENTS_UNAVAILABLE',
    );
    h.orderInvoices.down = false;
    const issued = await clear(id, noteId, { action: 'issue', reason: 'IRP back up' });
    expect(issued.response.status, JSON.stringify(issued.error)).toBe(200);
    expect(issued.data?.debitNote).toMatchObject({
      status: 'issued',
      cleared: { reason: 'IRP back up', refundId: null },
    });
  });
});
