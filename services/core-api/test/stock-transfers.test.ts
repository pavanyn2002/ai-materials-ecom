// Branch stock transfers through the API (docs/design/branch-transfers.md; plan TD-21): off
// until switched on per supplier; units sent leave the source's on hand and reach the
// destination's only as received, so on the way they are sellable at neither address (T1); a
// checkout's hold is never sent (T2); a receipt accounts for every unit with its damage and
// shortfall (T3); cancelling and a single reversal put units back; each offer's movements still
// sum to its counts (T4); another seller's offers, addresses and transfers are absent (T5); each
// step happens once per key and never twice (T6), and concurrent sends never oversend.
import { randomUUID } from 'node:crypto';
import { auditLog } from '@platform/db-kit';
import { newId } from '@platform/kernel';
import { eq, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { coreModules } from '../src/app';
import {
  commercePriceItems,
  commerceStockMovements,
  commerceStockTransfers,
  configValues,
} from './schema';
import { commerceFixtures, SELLER } from './commerce-fixtures';
import { startHarness, type Harness } from './harness';

let h: Harness;
const f = commerceFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const SELLER_TWO = 'org_01M4T00000000000000000SEC2';
const DAY = 24 * 3_600_000;
const commerce = () => coreModules(h.deps).commerce;
const buyer = { type: 'user' as const, id: 'usr_checkout' };
const member = () => h.client('seller-member');
const rival = () => h.client('seller-two-owner');

async function setting(key: string, value: unknown, scope = 'default') {
  h.clock.advance(1_000);
  const from = new Date(h.clock.now().getTime() - 60_000);
  await h.service.db.insert(configValues).values({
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
const switchOn = (orgId = SELLER) => setting('commerce.transfers.enabled', true, `party:${orgId}`);

/** One of the seller's addresses, through its own route. */
async function address(code: string, stateCode = 'KA') {
  const res = await f.seller().POST('/v1/orgs/{orgId}/locations', {
    params: { path: { orgId: SELLER } },
    body: {
      code,
      name: `${code} store`,
      line1: '22 Hosur Road',
      city: stateCode === 'KA' ? 'Bengaluru' : 'Chennai',
      stateCode,
      pincode: stateCode === 'KA' ? '560068' : '600001',
    },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!.id;
}

async function offerAt(variantId: string, locationId: string, stock: number | null) {
  const res = await f.seller().PUT('/v1/orgs/{orgId}/offers', {
    params: { path: { orgId: SELLER } },
    body: { variantId, locationId, pricePaise: '100000', unit: 'BOX', stock } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!.offer.id;
}

/** The anchor seller with tiles at two Bengaluru addresses: 40 at the warehouse, 5 at the shop. */
async function twoStores() {
  const { tiles } = await f.setUp();
  const warehouse = await address('BLR-1');
  const shop = await address('BLR-2');
  const from = await offerAt(tiles, warehouse, 40);
  const to = await offerAt(tiles, shop, 5);
  return { tiles, warehouse, shop, from, to };
}

const send = (
  body: Record<string, unknown>,
  key: string | null = randomUUID(),
  client = f.seller(),
  orgId = SELLER,
) =>
  client.POST('/v1/orgs/{orgId}/stock-transfers', {
    params: { path: { orgId }, ...(key ? { header: { 'idempotency-key': key } } : {}) },
    body: body as never,
  });

type Step = 'receipt' | 'cancel' | 'reversal';
/** A step on a transfer, with its own key unless one is given. */
function act(
  step: Step,
  transferId: string,
  body: Record<string, unknown>,
  key: string = randomUUID(),
  client = f.seller(),
) {
  const params = { path: { orgId: SELLER, transferId }, header: { 'idempotency-key': key } };
  if (step === 'receipt') {
    return client.POST('/v1/orgs/{orgId}/stock-transfers/{transferId}/receipt', {
      params,
      body: body as never,
    });
  }
  if (step === 'cancel') {
    return client.POST('/v1/orgs/{orgId}/stock-transfers/{transferId}/cancel', {
      params,
      body: body as never,
    });
  }
  return client.POST('/v1/orgs/{orgId}/stock-transfers/{transferId}/reversal', {
    params,
    body: body as never,
  });
}

const list = (query: Record<string, string> = {}, client = f.seller()) =>
  client.GET('/v1/orgs/{orgId}/stock-transfers', {
    params: { path: { orgId: SELLER }, query: query as never },
  });

async function stockOf(offerId: string) {
  const [row] = await h.service.db
    .select()
    .from(commercePriceItems)
    .where(eq(commercePriceItems.id, offerId));
  return { onHand: row!.stockOnHand, reserved: row!.stockReserved };
}

/** T4 (offers.md O3): an offer's movements sum to its counts. */
async function expectLedgerBalanced(offerId: string) {
  const [sums] = await h.service.db
    .select({
      onHand: sql<number>`coalesce(sum(${commerceStockMovements.onHandDelta}), 0)::int`,
      reserved: sql<number>`coalesce(sum(${commerceStockMovements.reservedDelta}), 0)::int`,
    })
    .from(commerceStockMovements)
    .where(eq(commerceStockMovements.offerId, offerId));
  const counts = await stockOf(offerId);
  expect([sums!.onHand, sums!.reserved]).toEqual([counts.onHand, counts.reserved]);
}

const reserve = (offerId: string, quantity: number) =>
  commerce().stock.reserve({ offerId, quantity, ref: `chk_${randomUUID()}:1` }, buyer);

describe('the switch (B9)', () => {
  it('is off by default, and on for one supplier only', async () => {
    const { from, shop } = await twoStores();
    const off = await send({ fromOfferId: from, toLocationId: shop, quantity: 1 });
    expect(off.response.status).toBe(409);
    expect(off.error?.error.code).toBe('TRANSFERS_OFF');
    expect((await list()).data).toMatchObject({ enabled: false, transfers: [] });

    await switchOn();
    expect((await list()).data).toMatchObject({
      enabled: true,
      interState: false,
      overdueDays: 3,
      reverseDays: 7,
      receiverMustDiffer: false,
      reverseRestoresDiscrepancy: false,
      totals: { onTheWay: 0, units: 0, overdue: 0, discrepancies: 0 },
    });
    expect(commerce().transfers.terms(SELLER_TWO).enabled).toBe(false);
    const on = await send({ fromOfferId: from, toLocationId: shop, quantity: 1 });
    expect(on.response.status, JSON.stringify(on.error)).toBe(201);
  });

  it('still lets transfers on the way arrive, or be cancelled, once switched off', async () => {
    const { from, to, shop } = await twoStores();
    await switchOn();
    const a = (await send({ fromOfferId: from, toLocationId: shop, quantity: 4 })).data!;
    const b = (await send({ fromOfferId: from, toLocationId: shop, quantity: 6 })).data!;
    await setting('commerce.transfers.enabled', false, `party:${SELLER}`);
    expect((await act('receipt', a.id, { received: 4, damaged: 0 })).data?.status).toBe('received');
    expect((await act('cancel', b.id, { reason: 'Shop closed for the week' })).data?.status).toBe(
      'cancelled',
    );
    expect(await stockOf(to)).toEqual({ onHand: 9, reserved: 0 });
    expect(await stockOf(from)).toEqual({ onHand: 36, reserved: 0 });
  });
});

describe('sending and the units on the way (B4, T1, T2)', () => {
  it('takes them off the source only; neither address can sell them until received', async () => {
    const { from, to, shop } = await twoStores();
    await switchOn();
    // A checkout holds 30 at the warehouse: 10 are free to send.
    await reserve(from, 30);
    const sent = await send({
      fromOfferId: from,
      toLocationId: shop,
      quantity: 10,
      reference: 'DC-114',
      note: 'Morning van',
    });
    expect(sent.response.status, JSON.stringify(sent.error)).toBe(201);
    expect(sent.data).toMatchObject({
      status: 'in_transit',
      quantity: 10,
      fromOfferId: from,
      toOfferId: to,
      reference: 'DC-114',
      receipt: null,
      overdue: false,
      reversibleUntil: null,
    });
    expect(await stockOf(from)).toEqual({ onHand: 30, reserved: 30 });
    expect(await stockOf(to)).toEqual({ onHand: 5, reserved: 0 });
    // Neither address sells the 10 on the road, nor the hold.
    await expect(reserve(from, 1)).rejects.toMatchObject({ code: 'OUT_OF_STOCK' });
    await expect(reserve(to, 6)).rejects.toMatchObject({ code: 'OUT_OF_STOCK' });
    const more = await send({ fromOfferId: from, toLocationId: shop, quantity: 1 });
    expect(more.error?.error.code).toBe('OUT_OF_STOCK');

    // The source's movement names the transfer.
    const [moved] = await h.service.db
      .select()
      .from(commerceStockMovements)
      .where(eq(commerceStockMovements.ref, sent.data!.id));
    expect(moved).toMatchObject({
      offerId: from,
      kind: 'transfer_out',
      source: 'transfer',
      onHandDelta: -10,
      onHandAfter: 30,
    });

    // On the way first, then overdue past the supplier's days.
    h.clock.advance(3 * DAY + 1_000);
    const view = (await list()).data!;
    expect(view.transfers.map((t) => [t.id, t.overdue])).toEqual([[sent.data!.id, true]]);
    // The figures count every transfer of the seller, not only the latest listed.
    expect(view.totals).toEqual({ onTheWay: 1, units: 10, overdue: 1, discrepancies: 0 });
    expect((await list({ status: 'received' })).data!.transfers).toEqual([]);
    expect((await list({ locationId: shop })).data!.transfers).toHaveLength(1);
    await expectLedgerBalanced(from);
    await expectLedgerBalanced(to);
  });

  it('sends once per key; another body under it is refused; a key is required', async () => {
    const { from, shop } = await twoStores();
    await switchOn();
    const key = randomUUID();
    const body = { fromOfferId: from, toLocationId: shop, quantity: 3 };
    const first = await send(body, key);
    const again = await send(body, key);
    expect(again.response.status).toBe(201);
    expect(again.data!.id).toBe(first.data!.id);
    expect(await stockOf(from)).toEqual({ onHand: 37, reserved: 0 });
    const other = await send({ ...body, quantity: 4 }, key);
    expect(other.error?.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    const keyless = await send(body, null);
    expect(keyless.response.status).toBe(422);
    expect(keyless.error?.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect(await h.service.db.select().from(commerceStockTransfers)).toHaveLength(1);
  });

  it('never sends more than is available, however many sends race (O2)', async () => {
    const { tiles } = await f.setUp();
    const a = await address('BLR-1');
    const b = await address('BLR-2');
    const fromA = await offerAt(tiles, a, 10);
    await offerAt(tiles, b, 10);
    await switchOn();
    const sends = await Promise.all(
      [1, 2, 3, 4, 5].map(() => send({ fromOfferId: fromA, toLocationId: b, quantity: 3 })),
    );
    expect(sends.filter((s) => s.response.status === 201)).toHaveLength(3);
    expect(sends.filter((s) => s.error?.error.code === 'OUT_OF_STOCK')).toHaveLength(2);
    expect(await stockOf(fromA)).toEqual({ onHand: 1, reserved: 0 });
    await expectLedgerBalanced(fromA);
  });

  it('takes the two offers’ locks in one order, whichever way the units go (B8)', async () => {
    const { tiles } = await f.setUp();
    const a = await address('BLR-1');
    const b = await address('BLR-2');
    const fromA = await offerAt(tiles, a, 20);
    const fromB = await offerAt(tiles, b, 20);
    await switchOn();
    // Deterministic: while another transaction holds the lower id's row, a send the other way
    // waits for it without first taking the higher id's row (which it would hold while waiting,
    // the half of a deadlock this order rules out); once the row is free, it goes ahead.
    const [lower, higher] = [fromA, fromB].sort() as [string, string];
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const holding = new Promise<void>((resolve) => (locked = resolve));
    const blocker = h.service.db.transaction(async (tx) => {
      await tx.execute(sql`select id from commerce_price_items where id = ${lower} for update`);
      locked();
      await held;
    });
    await holding;
    const waiting = send({
      fromOfferId: higher,
      toLocationId: higher === fromA ? b : a,
      quantity: 2,
    });
    // Until the send waits on the held row (a lock wait in Postgres' own view).
    for (let tries = 0; tries < 200; tries += 1) {
      const waits = await h.service.db.execute(
        sql`select 1 from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()`,
      );
      if (waits.rows.length > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    await h.service.db.transaction(async (tx) => {
      await tx.execute(sql`set local lock_timeout = '2s'`);
      await tx.execute(sql`select id from commerce_price_items where id = ${higher} for update`);
    });
    release();
    await blocker;
    expect((await waiting).response.status).toBe(201);
    // Rounds of both directions at once: none is ever aborted.
    for (let round = 0; round < 5; round += 1) {
      const crossed = await Promise.all([
        send({ fromOfferId: fromA, toLocationId: b, quantity: 1 }),
        send({ fromOfferId: fromB, toLocationId: a, quantity: 1 }),
      ]);
      expect(crossed.map((s) => s.response.status)).toEqual([201, 201]);
    }
    await expectLedgerBalanced(fromA);
    await expectLedgerBalanced(fromB);
  });

  it('refuses another state unless allowed, a missing or untracked destination, the same address', async () => {
    const { tiles, from, warehouse, shop } = await twoStores();
    await switchOn();
    const chennai = await address('CHN-1', 'TN');
    await offerAt(tiles, chennai, 0);
    const away = await send({ fromOfferId: from, toLocationId: chennai, quantity: 1 });
    expect(away.error?.error.code).toBe('TRANSFER_INTER_STATE');
    await setting('commerce.transfers.inter_state', true, `party:${SELLER}`);
    expect(
      (await send({ fromOfferId: from, toLocationId: chennai, quantity: 1 })).data?.status,
    ).toBe('in_transit');

    const bare = await address('BLR-3');
    const missing = await send({ fromOfferId: from, toLocationId: bare, quantity: 1 });
    expect(missing.error?.error.code).toBe('TRANSFER_DESTINATION_MISSING');
    await offerAt(tiles, bare, null);
    const untracked = await send({ fromOfferId: from, toLocationId: bare, quantity: 1 });
    expect(untracked.error?.error.code).toBe('STOCK_UNTRACKED');
    const same = await send({ fromOfferId: from, toLocationId: warehouse, quantity: 1 });
    expect(same.error?.error.code).toBe('TRANSFER_INVALID');
    await f.seller().PUT('/v1/orgs/{orgId}/locations/{locationId}', {
      params: { path: { orgId: SELLER, locationId: shop } },
      body: { status: 'closed' },
    });
    const closed = await send({ fromOfferId: from, toLocationId: shop, quantity: 1 });
    expect(closed.error?.error.code).toBe('LOCATION_CLOSED');
    const zero = await send({ fromOfferId: from, toLocationId: bare, quantity: 0 });
    expect(zero.response.status).toBe(422);
  });
});

describe('receiving with discrepancies (B5, T3)', () => {
  it('puts only the whole units on the destination, and keeps the damage and shortfall', async () => {
    const { from, to, shop } = await twoStores();
    await switchOn();
    const sent = (await send({ fromOfferId: from, toLocationId: shop, quantity: 10 })).data!;
    const unexplained = await act('receipt', sent.id, { received: 7, damaged: 2 });
    expect(unexplained.error?.error.code).toBe('REASON_REQUIRED');
    const over = await act('receipt', sent.id, {
      received: 9,
      damaged: 2,
      reason: 'Counted twice',
    });
    expect(over.error?.error.code).toBe('RECEIPT_INVALID');

    const key = randomUUID();
    const body = { received: 7, damaged: 2, reason: 'Two boxes cracked; one never arrived' };
    const got = await act('receipt', sent.id, body, key);
    expect(got.response.status, JSON.stringify(got.error)).toBe(200);
    expect(got.data).toMatchObject({
      status: 'received',
      receipt: { received: 7, damaged: 2, short: 1, reason: body.reason },
    });
    expect(await stockOf(to)).toEqual({ onHand: 12, reserved: 0 });
    expect(await stockOf(from)).toEqual({ onHand: 30, reserved: 0 });

    // The same key answers the same; a new one finds it done; nothing moves twice.
    expect((await act('receipt', sent.id, body, key)).data?.receipt?.received).toBe(7);
    expect((await act('receipt', sent.id, body)).error?.error.code).toBe('TRANSFER_DONE');
    expect((await act('cancel', sent.id, { reason: 'Too late now' })).error?.error.code).toBe(
      'TRANSFER_DONE',
    );
    expect(await stockOf(to)).toEqual({ onHand: 12, reserved: 0 });

    // The audit keeps the units, never the words.
    const [audit] = await h.service.db
      .select()
      .from(auditLog)
      .where(like(auditLog.action, 'commerce.stock_transfer.received'));
    expect(JSON.stringify(audit!.after)).not.toContain('cracked');
    expect(audit!.after).toMatchObject({ received: 7, damaged: 2, short: 1 });
    await expectLedgerBalanced(from);
    await expectLedgerBalanced(to);
  });

  it('lets someone other than the sender receive when the supplier says so', async () => {
    const { from, shop } = await twoStores();
    await switchOn();
    await setting('commerce.transfers.receiver_must_differ', true, `party:${SELLER}`);
    const sent = (await send({ fromOfferId: from, toLocationId: shop, quantity: 2 })).data!;
    const self = await act('receipt', sent.id, { received: 2, damaged: 0 });
    expect(self.response.status).toBe(403);
    expect(self.error?.error.code).toBe('TRANSFER_SAME_PERSON');
    const other = { type: 'user' as const, id: 'usr_01M4T000000000000000SHOPMGR' };
    const row = await h.service.db.transaction((tx) =>
      commerce().transfers.receiveIn(tx, SELLER, sent.id, { received: 2, damaged: 0 }, other),
    );
    expect(row).toMatchObject({ status: 'received', receivedBy: other.id });
  });
});

describe('cancelling and reversing (B6, B7)', () => {
  it('cancels while on the way: the units are back at the source', async () => {
    const { from, to, shop } = await twoStores();
    await switchOn();
    const sent = (await send({ fromOfferId: from, toLocationId: shop, quantity: 10 })).data!;
    expect((await act('cancel', sent.id, { reason: 'no' })).error?.error.code).toBe(
      'REASON_REQUIRED',
    );
    const cancelled = await act('cancel', sent.id, { reason: 'Van broke down' });
    expect(cancelled.data?.status).toBe('cancelled');
    expect(await stockOf(from)).toEqual({ onHand: 40, reserved: 0 });
    expect(await stockOf(to)).toEqual({ onHand: 5, reserved: 0 });
    expect((await act('receipt', sent.id, { received: 10, damaged: 0 })).error?.error.code).toBe(
      'TRANSFER_DONE',
    );
    expect((await act('reversal', sent.id, { reason: 'Undo it' })).error?.error.code).toBe(
      'TRANSFER_DONE',
    );
    await expectLedgerBalanced(from);
  });

  it('reverses once, never below the destination’s holds, and only within its days', async () => {
    const { from, to, shop } = await twoStores();
    await switchOn();
    const sent = (await send({ fromOfferId: from, toLocationId: shop, quantity: 10 })).data!;
    await act('receipt', sent.id, { received: 8, damaged: 1, reason: 'One cracked, one lost' });
    expect(await stockOf(to)).toEqual({ onHand: 13, reserved: 0 });
    // A checkout holds 6 at the shop: only 7 could leave, not the 8 received.
    const hold = await reserve(to, 6);
    const short = await act('reversal', sent.id, { reason: 'Booked to the wrong shop' });
    expect(short.error?.error.code).toBe('STOCK_BELOW_RESERVED');
    await commerce().stock.release(hold.ref, buyer);

    const reversed = await act('reversal', sent.id, { reason: 'Booked to the wrong shop' });
    expect(reversed.data?.status).toBe('reversed');
    // The 8 received leave the shop and go back; the damaged and the missing one stay written
    // off, never sellable stock again.
    expect(await stockOf(to)).toEqual({ onHand: 5, reserved: 0 });
    expect(await stockOf(from)).toEqual({ onHand: 38, reserved: 0 });
    expect((await act('reversal', sent.id, { reason: 'Again' })).error?.error.code).toBe(
      'TRANSFER_DONE',
    );
    await expectLedgerBalanced(from);
    await expectLedgerBalanced(to);

    // Past the supplier's days, or with none, it stays.
    const late = (await send({ fromOfferId: from, toLocationId: shop, quantity: 1 })).data!;
    await act('receipt', late.id, { received: 1, damaged: 0 });
    h.clock.advance(7 * DAY + 1_000);
    expect((await act('reversal', late.id, { reason: 'Too late' })).error?.error.code).toBe(
      'TRANSFER_REVERSE_CLOSED',
    );
    await setting('commerce.transfers.reverse_days', 0, `party:${SELLER}`);
    const never = (await send({ fromOfferId: from, toLocationId: shop, quantity: 1 })).data!;
    const got = await act('receipt', never.id, { received: 1, damaged: 0 });
    expect(got.data).toMatchObject({ status: 'received' });
    expect((await list()).data!.transfers.find((t) => t.id === never.id)?.reversibleUntil).toBe(
      null,
    );
    expect((await act('reversal', never.id, { reason: 'Undo it' })).error?.error.code).toBe(
      'TRANSFER_REVERSE_CLOSED',
    );
  });

  it('puts damaged and missing units back too only when the supplier says so', async () => {
    const { from, to, shop } = await twoStores();
    await switchOn();
    await setting('commerce.transfers.reverse_restores_discrepancy', true, `party:${SELLER}`);
    expect((await list()).data!.reverseRestoresDiscrepancy).toBe(true);
    const sent = (await send({ fromOfferId: from, toLocationId: shop, quantity: 10 })).data!;
    await act('receipt', sent.id, { received: 7, damaged: 2, reason: 'Booked wrong: none moved' });
    expect((await list()).data!.totals.discrepancies).toBe(1);
    await act('reversal', sent.id, { reason: 'Nothing left the warehouse' });
    expect(await stockOf(to)).toEqual({ onHand: 5, reserved: 0 });
    expect(await stockOf(from)).toEqual({ onHand: 40, reserved: 0 });
    expect((await list()).data!.totals.discrepancies).toBe(0);
    await expectLedgerBalanced(from);
    await expectLedgerBalanced(to);
  });

  it('records one ending when a receipt and a cancellation race', async () => {
    const { from, to, shop } = await twoStores();
    await switchOn();
    const sent = (await send({ fromOfferId: from, toLocationId: shop, quantity: 10 })).data!;
    const [received, cancelled] = await Promise.all([
      act('receipt', sent.id, { received: 10, damaged: 0 }),
      act('cancel', sent.id, { reason: 'Van turned back' }),
    ]);
    const statuses = [received.response.status, cancelled.response.status].sort();
    expect(statuses).toEqual([200, 409]);
    const loser = received.response.status === 409 ? received : cancelled;
    expect(loser.error?.error.code).toBe('TRANSFER_DONE');
    // The 10 are at exactly one address.
    const expected = received.response.status === 200 ? [30, 15] : [40, 5];
    expect([(await stockOf(from)).onHand, (await stockOf(to)).onHand]).toEqual(expected);
    await expectLedgerBalanced(from);
    await expectLedgerBalanced(to);
  });
});

describe('the record is kept (B8)', () => {
  it('refuses a delete, a step backwards and a change to a step once recorded', async () => {
    const { from, shop } = await twoStores();
    await switchOn();
    const id = (await send({ fromOfferId: from, toLocationId: shop, quantity: 10 })).data!.id;
    const db = h.service.db;
    const run = (query: ReturnType<typeof sql>) => db.execute(query);
    await expect(run(sql`delete from commerce_stock_transfers where id = ${id}`)).rejects.toThrow();
    await expect(
      run(sql`update commerce_stock_transfers set quantity = 9 where id = ${id}`),
    ).rejects.toThrow();
    await act('receipt', id, { received: 8, damaged: 1, reason: 'One cracked, one lost' });
    // What arrived never changes once recorded, nor goes back on the road.
    await expect(
      run(
        sql`update commerce_stock_transfers set received_quantity = 9, short_quantity = 0 where id = ${id}`,
      ),
    ).rejects.toThrow();
    await expect(
      run(
        sql`update commerce_stock_transfers set status = 'in_transit', received_quantity = null, damaged_quantity = null, short_quantity = null, receipt_reason = null, received_by = null, received_at = null where id = ${id}`,
      ),
    ).rejects.toThrow();
    await act('reversal', id, { reason: 'Booked to the wrong shop' });
    // A reversal is never undone.
    await expect(
      run(
        sql`update commerce_stock_transfers set status = 'received', reverse_reason = null, reversed_by = null, reversed_at = null where id = ${id}`,
      ),
    ).rejects.toThrow();
    // Its own bookkeeping still moves.
    await run(sql`update commerce_stock_transfers set updated_at = now() where id = ${id}`);
    const [row] = await db
      .select()
      .from(commerceStockTransfers)
      .where(eq(commerceStockTransfers.id, id));
    expect(row).toMatchObject({ status: 'reversed', receivedQuantity: 8, shortQuantity: 1 });
  });
});

describe('each seller its own (B1, B11, T5)', () => {
  it('keeps another seller’s offers, addresses and transfers absent; members only read', async () => {
    const { from, shop } = await twoStores();
    await switchOn();
    await switchOn(SELLER_TWO);
    await f.sellerParty(SELLER_TWO, { legalName: 'Second Seller LLP' }, { approve: true });
    const theirs = await f.admin().POST('/admin/commerce/locations', {
      body: {
        sellerOrgId: SELLER_TWO,
        code: 'BLR-9',
        name: 'BLR-9',
        line1: '1 Industrial Area',
        city: 'Bengaluru',
        stateCode: 'KA',
        pincode: '560058',
      },
    });
    const theirPlace = theirs.data!.id;
    const sent = (await send({ fromOfferId: from, toLocationId: shop, quantity: 2 })).data!;

    // The rival names our offer, our address, our transfer: all absent.
    const ourOffer = await send(
      { fromOfferId: from, toLocationId: theirPlace, quantity: 1 },
      randomUUID(),
      rival(),
      SELLER_TWO,
    );
    expect(ourOffer.response.status).toBe(404);
    // Our offer to their address: absent too, never a sale by transfer.
    const toThem = await send({ fromOfferId: from, toLocationId: theirPlace, quantity: 1 });
    expect(toThem.response.status).toBe(404);
    const theirReceipt = await rival().POST(
      '/v1/orgs/{orgId}/stock-transfers/{transferId}/receipt',
      {
        params: {
          path: { orgId: SELLER_TWO, transferId: sent.id },
          header: { 'idempotency-key': randomUUID() },
        },
        body: { received: 2, damaged: 0 },
      },
    );
    expect(theirReceipt.response.status).toBe(404);
    // Our org's path is not theirs to use.
    const crossOrg = await rival().GET('/v1/orgs/{orgId}/stock-transfers', {
      params: { path: { orgId: SELLER } },
    });
    expect(crossOrg.response.status).toBe(403);
    const theirList = await rival().GET('/v1/orgs/{orgId}/stock-transfers', {
      params: { path: { orgId: SELLER_TWO } },
    });
    expect(theirList.data!.transfers).toEqual([]);

    // A member sees what is on the way and changes nothing.
    expect((await list({}, member())).data!.transfers.map((t) => t.id)).toEqual([sent.id]);
    const memberSend = await send(
      { fromOfferId: from, toLocationId: shop, quantity: 1 },
      randomUUID(),
      member(),
    );
    expect(memberSend.response.status).toBe(403);
    const memberCancel = await act(
      'cancel',
      sent.id,
      { reason: 'Not mine' },
      randomUUID(),
      member(),
    );
    expect(memberCancel.response.status).toBe(403);
  });
});
