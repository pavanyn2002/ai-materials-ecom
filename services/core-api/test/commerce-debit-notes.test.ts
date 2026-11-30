// A price increase on an invoiced seller order (docs/design/gst-documents.md §3; FG-05), on
// Postgres with the harness's Payments fakes: the seller proposes on a dispatched order, the buyer
// pays it into the hold by a top-up (or declines), the event marks it paid once, the sweep issues
// the debit note, and the release adds it; nothing is released while it is being paid; an order
// that ends first lapses it; another party's order looks absent.
import { randomUUID } from 'node:crypto';
import { auditLog } from '@platform/db-kit';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { commerceOrderDebitNotes } from './schema';
import { SELLER, SITE } from './commerce-fixtures';
import { startHarness, type Harness } from './harness';
import { CONTACT, marketplaceFixtures } from './marketplace-fixtures';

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
});

type Client = ReturnType<Harness['client']>;
type Res<T> = { response: Response; error?: unknown; data?: T };
interface Note {
  id: string;
  status: string;
  amountPaise: string;
  lines: { lineNo: number; description: string; taxablePaise: string; gstPaise: string }[];
  payBy: string | null;
  debitNote: { invoiceId: string; number: string } | null;
}
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;
const call = <T>(who: Client, method: 'GET' | 'POST', path: string, params: object = {}) =>
  (who[method] as (p: string, o: unknown) => Promise<Res<T>>).call(who, path, params);
const db = () => h.service.db;

/** ₹500 more on the tiles (line 1): ₹590 with GST at 18%. */
const RISE = {
  reason: 'Maker’s price list revised',
  lines: [{ lineNo: 1, taxablePaise: '50000' }],
};

const sold = (id: string, extra: object = {}) => ({
  params: { path: { orgId: SELLER, id } },
  ...extra,
});
const propose = (id: string, body: object = RISE) =>
  call<{ debitNote: Note }>(
    m.seller(),
    'POST',
    '/v1/orgs/{orgId}/seller-orders/{id}/debit-notes',
    sold(id, { body }),
  );
const buyer = (checkoutId: string, orderId: string, noteId?: string) => ({
  params: {
    path: { id: checkoutId, orderId, ...(noteId ? { noteId } : {}) },
    header: { 'idempotency-key': randomUUID() },
  },
});
const buyerNotes = (checkoutId: string, orderId: string, who: Client = m.customer()) =>
  call<{ debitNotes: Note[] }>(
    who,
    'GET',
    '/v1/checkouts/{id}/orders/{orderId}/debit-notes',
    buyer(checkoutId, orderId),
  );
const pay = (checkoutId: string, orderId: string, noteId: string) =>
  call<{ intentId: string; amountPaise: string }>(
    m.customer(),
    'POST',
    '/v1/checkouts/{id}/orders/{orderId}/debit-notes/{noteId}/pay',
    buyer(checkoutId, orderId, noteId),
  );

/** Four boxes delivered by the seller itself, paid whole, accepted and dispatched (invoiced). */
async function dispatched() {
  const set = await m.market();
  await m.addToCart(set.tiles, 4);
  const placed = await call<{ checkout: { id: string; orders: { id: string }[] } }>(
    m.customer(),
    'POST',
    '/v1/checkouts',
    {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: { addressId: SITE, contact: CONTACT },
    },
  );
  expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
  const checkout = placed.data!.checkout;
  const id = checkout.orders[0]!.id;
  await m.pay(checkout);
  const accepted = await call(m.seller(), 'POST', '/v1/orgs/{orgId}/seller-orders/{id}/accept', {
    ...sold(id),
    body: { promisedDate: '2026-10-14' },
  });
  expect(accepted.response.status, JSON.stringify(accepted.error)).toBe(200);
  const sent = await call(m.seller(), 'POST', '/v1/orgs/{orgId}/seller-orders/{id}/dispatch', {
    ...sold(id),
    body: { vehicleNumber: 'KA01AB1234' },
  });
  expect(sent.response.status, JSON.stringify(sent.error)).toBe(200);
  return { checkout, id };
}

/** Payments captured the note's payment and says so, as the consumer hears it. */
async function captured(orderId: string, intentId: string, heard = true) {
  h.checkoutPayments.settleTopUp(intentId, 'captured');
  if (!heard) return;
  const row = await m.order(orderId);
  await m.paymentEvent('payments.hold.topped_up.v1', {
    holdId: row.holdId,
    purposeRef: orderId,
    intentId,
    amountPaise: '59000',
    heldPaise: '531000',
  });
}

describe('a price increase on an invoiced order (FG-05)', () => {
  it('is proposed by the seller, paid by the buyer, issued once, and released with the order', async () => {
    const { checkout, id } = await dispatched();
    const proposed = await propose(id);
    expect(proposed.response.status, JSON.stringify(proposed.error)).toBe(201);
    const note = proposed.data!.debitNote;
    expect(note).toMatchObject({
      status: 'proposed',
      amountPaise: '59000',
      lines: [{ lineNo: 1, taxablePaise: '50000', gstPaise: '9000' }],
      debitNote: null,
    });
    // One open at a time.
    expect(code(await propose(id))).toBe('DEBIT_NOTE_OPEN');

    // The buyer sees it; another person does not.
    expect((await buyerNotes(checkout.id, id)).data?.debitNotes.map((n) => n.id)).toEqual([
      note.id,
    ]);
    expect((await buyerNotes(checkout.id, id, m.seller())).response.status).toBe(404);

    const opened = await pay(checkout.id, id, note.id);
    expect(opened.response.status, JSON.stringify(opened.error)).toBe(200);
    expect(opened.data?.amountPaise).toBe('59000');
    // Replayed while open.
    expect((await pay(checkout.id, id, note.id)).data?.intentId).toBe(opened.data?.intentId);
    // Being paid: nothing is released.
    const order = await m.order(id);
    await expect(m.commerce().work.breakdownFor(order)).rejects.toMatchObject({
      code: 'DEBIT_NOTE_PENDING',
    });

    await captured(id, opened.data!.intentId);
    // The same event again changes nothing.
    await m.paymentEvent('payments.hold.topped_up.v1', {
      holdId: order.holdId,
      purposeRef: id,
      intentId: opened.data!.intentId,
      amountPaise: '59000',
      heldPaise: '531000',
    });
    const [paid] = await db()
      .select()
      .from(commerceOrderDebitNotes)
      .where(eq(commerceOrderDebitNotes.id, note.id));
    expect(paid?.status).toBe('paid');
    expect(
      await db().select().from(auditLog).where(eq(auditLog.action, 'commerce.debit_note.paid')),
    ).toHaveLength(1);

    // The sweep issues it at Payments, once.
    await m.commerce().debitNotes.sweep();
    await m.commerce().debitNotes.sweep();
    const issued = (await buyerNotes(checkout.id, id)).data!.debitNotes[0]!;
    expect(issued).toMatchObject({
      status: 'issued',
      debitNote: { number: 'DN/2627/000001' },
    });
    expect(h.orderInvoices.issued.filter((i) => i.kind === 'debit_note')).toHaveLength(1);

    // The release adds it: the tiles' value and GST with the increase.
    const breakdown = await m.commerce().work.breakdownFor(await m.order(id));
    expect(breakdown.supplyTaxablePaise).toBe(400_000n + 50_000n);
    expect(breakdown.supplyPaise).toBe(472_000n + 59_000n);

    // Ops read it; the seller's list shows the same.
    const ops = await call<{ debitNotes: Note[] }>(
      m.admin(),
      'GET',
      '/admin/seller-orders/{id}/debit-notes',
      { params: { path: { id } } },
    );
    expect(ops.data?.debitNotes[0]?.status).toBe('issued');
    const seller = await call<{ debitNotes: Note[] }>(
      m.seller(),
      'GET',
      '/v1/orgs/{orgId}/seller-orders/{id}/debit-notes',
      sold(id),
    );
    expect(seller.data?.debitNotes[0]?.debitNote?.number).toBe('DN/2627/000001');
  });

  it('is recovered when the payment’s event is lost, and goes back to the buyer when it lapses', async () => {
    const { checkout, id } = await dispatched();
    const note = (await propose(id)).data!.debitNote;
    const first = (await pay(checkout.id, id, note.id)).data!;
    h.checkoutPayments.settleTopUp(first.intentId, 'expired');
    await m.commerce().debitNotes.sweep();
    const [back] = await db()
      .select()
      .from(commerceOrderDebitNotes)
      .where(eq(commerceOrderDebitNotes.id, note.id));
    expect(back).toMatchObject({ status: 'proposed', intentId: null });

    const second = (await pay(checkout.id, id, note.id)).data!;
    expect(second.intentId).not.toBe(first.intentId);
    await captured(id, second.intentId, false);
    await m.commerce().debitNotes.sweep();
    await m.commerce().debitNotes.sweep();
    const [done] = await db()
      .select()
      .from(commerceOrderDebitNotes)
      .where(eq(commerceOrderDebitNotes.id, note.id));
    expect(done?.status).toBe('issued');
  });

  it('is not marked paid by a payment of another amount, and is credited when the order is cancelled', async () => {
    const { checkout, id } = await dispatched();
    const note = (await propose(id)).data!.debitNote;
    const opened = (await pay(checkout.id, id, note.id)).data!;
    const order = await m.order(id);
    // Another hold's event, or another amount, changes nothing (review 5, 6).
    await m.paymentEvent('payments.hold.topped_up.v1', {
      holdId: 'hld_01M4T000000000000000000X01',
      purposeRef: id,
      intentId: opened.intentId,
      amountPaise: '59000',
      heldPaise: '531000',
    });
    await m.paymentEvent('payments.hold.topped_up.v1', {
      holdId: order.holdId,
      purposeRef: id,
      intentId: opened.intentId,
      amountPaise: '100',
      heldPaise: '472100',
    });
    const [waiting] = await db()
      .select()
      .from(commerceOrderDebitNotes)
      .where(eq(commerceOrderDebitNotes.id, note.id));
    expect(waiting?.status).toBe('accepted');
    expect(
      await db()
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, 'commerce.debit_note.amount_mismatch')),
    ).toHaveLength(1);

    await captured(id, opened.intentId);
    await m.commerce().debitNotes.sweep();
    const cancelled = await m.admin().POST('/admin/seller-orders/{id}/cancel', {
      params: { path: { id } },
      body: { reason: 'The buyer called it off' },
    });
    expect(cancelled.response.status, JSON.stringify(cancelled.error)).toBe(200);
    // The credit note credits the order's lines and what the debit note added (D5).
    const credit = h.orderInvoices.issued.find((i) => i.kind === 'credit_note');
    expect((credit?.input as { lines: { lineNo: number; taxablePaise: bigint }[] }).lines).toEqual(
      expect.arrayContaining([expect.objectContaining({ lineNo: 1, taxablePaise: 50_000n })]),
    );
  });

  it('is declined by the buyer or withdrawn by the seller, and refused on the wrong order or lines', async () => {
    const { checkout, id } = await dispatched();
    expect(code(await propose(id, { reason: 'x', lines: [] }))).toBeDefined();
    expect(
      code(await propose(id, { reason: 'More', lines: [{ lineNo: 7, taxablePaise: '100' }] })),
    ).toBe('DEBIT_NOTE_INVALID');

    const first = (await propose(id)).data!.debitNote;
    const declined = await call<{ debitNote: Note }>(
      m.customer(),
      'POST',
      '/v1/checkouts/{id}/orders/{orderId}/debit-notes/{noteId}/decline',
      buyer(checkout.id, id, first.id),
    );
    expect(declined.data?.debitNote.status).toBe('declined');
    expect(code(await pay(checkout.id, id, first.id))).toBe('DEBIT_NOTE_INVALID_STATE');

    const second = (await propose(id)).data!.debitNote;
    const withdrawn = await call<{ debitNote: Note }>(
      m.seller(),
      'POST',
      '/v1/orgs/{orgId}/seller-orders/{id}/debit-notes/{noteId}/withdraw',
      { params: { path: { orgId: SELLER, id, noteId: second.id } } },
    );
    expect(withdrawn.data?.debitNote.status).toBe('withdrawn');
    // Nothing waits: the release prices the order as invoiced.
    const breakdown = await m.commerce().work.breakdownFor(await m.order(id));
    expect(breakdown.supplyPaise).toBe(472_000n);
  });

  it('is refused before the order is invoiced', async () => {
    const set = await m.market();
    await m.addToCart(set.tiles, 4);
    const placed = await call<{ checkout: { id: string; orders: { id: string }[] } }>(
      m.customer(),
      'POST',
      '/v1/checkouts',
      {
        params: { header: { 'idempotency-key': randomUUID() } },
        body: { addressId: SITE, contact: CONTACT },
      },
    );
    const checkout = placed.data!.checkout;
    await m.pay(checkout);
    expect(code(await propose(checkout.orders[0]!.id))).toBe('ORDER_INVALID_STATE');
  });
});
