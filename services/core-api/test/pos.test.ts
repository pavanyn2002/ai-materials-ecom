// The seller's counter through the API (docs/design/seller-pos.md §8): the plan's verify (20 bills
// made offline sync once with no gap or duplicate, stock falling once per bill line, and the
// marketplace dropping what the counter sold out), number blocks (P1, P2), refusals, short
// stock (P4), returns with credit notes (P8), the credit book, day-end, GST rows and authz (P9).
// TD-08a (offers.md §3.1): a stock feed seen before a counter sale is recorded and not applied.
import { randomUUID } from 'node:crypto';
import { auditLog } from '@platform/db-kit';
import { newId } from '@platform/kernel';
import { eq, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { coreModules } from '../src/app';
import { commerceLocations, commercePriceItems, commerceStockMovements, posBills } from './schema';
import { priceLine, totalsOf } from '../src/modules/pos';
import { commerceFixtures, SELLER } from './commerce-fixtures';
import { API_KEYS, startHarness, type Harness } from './harness';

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
const owner = () => h.client('seller-owner');
const member = () => h.client('seller-member');
const org = { orgId: SELLER };

interface Item {
  offerId: string;
  variantId: string;
  sku: string;
  pricePaise: string;
  mrpPaise: string | null;
  gstRateBps: number | null;
  available: number | null;
}

/** The anchor seller's shop: a location, tracked tiles and adhesive there, and a tablet. */
async function shop(options: { tiles?: number; adhesive?: number; blockSize?: number } = {}) {
  const { tiles, adhesive } = await f.setUp();
  const loc = await owner().POST('/v1/orgs/{orgId}/locations', {
    params: { path: org },
    body: {
      code: 'SHOP-1',
      name: 'Hosur Road counter',
      line1: '22 Hosur Road',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560068',
    },
  });
  expect(loc.response.status, JSON.stringify(loc.error)).toBe(201);
  const locationId = loc.data!.id;
  for (const [variantId, pricePaise, unit, stock, mrpPaise] of [
    [tiles, '100000', 'BOX', options.tiles ?? 100, '130000'],
    [adhesive, '40000', 'BAG', options.adhesive ?? 50, null],
  ] as const) {
    const saved = await owner().PUT('/v1/orgs/{orgId}/offers', {
      params: { path: org },
      body: { variantId, locationId, pricePaise, unit, stock, mrpPaise } as never,
    });
    expect(saved.response.status, JSON.stringify(saved.error)).toBe(200);
  }
  const settings = await owner().PUT('/v1/orgs/{orgId}/pos/settings', {
    params: { path: org },
    body: {
      prefix: 'KBS',
      upiId: 'kaveri@okaxis',
      upiName: 'Kaveri',
      blockSize: options.blockSize ?? 10,
    },
  });
  expect(settings.response.status, JSON.stringify(settings.error)).toBe(200);
  const device = await register(locationId, 'Counter 1');
  const catalogue = await owner().GET('/v1/orgs/{orgId}/pos/catalogue', {
    params: { path: org, query: { locationId } },
  });
  expect(catalogue.response.status, JSON.stringify(catalogue.error)).toBe(200);
  const items = catalogue.data!.items as Item[];
  const tile = items.find((i) => i.variantId === tiles)!;
  const glue = items.find((i) => i.variantId === adhesive)!;
  return { tiles, adhesive, locationId, device, tile, glue };
}

async function register(locationId: string, name: string, client = owner(), orgId = SELLER) {
  const res = await client.POST('/v1/orgs/{orgId}/pos/devices', {
    params: { path: { orgId } },
    body: { locationId, name },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!.id;
}

async function draw(deviceId: string, client = owner()) {
  const res = await client.POST('/v1/orgs/{orgId}/pos/devices/{deviceId}/blocks', {
    params: { path: { ...org, deviceId } },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!;
}

type Tender = {
  method: 'cash' | 'upi' | 'card' | 'credit';
  amountPaise?: string;
  reference?: string;
};

/** A bill as the tablet makes it: priced by the same formula, paid in full by the tenders. */
function billOf(
  number: string,
  lines: { item: Item; quantity: number; unitPricePaise?: string }[],
  extra: {
    tenders?: Tender[];
    customer?: Record<string, string>;
    billedAt?: string;
    clientId?: string;
    totalPaise?: string;
  } = {},
) {
  const input = lines.map((l) => ({
    offerId: l.item.offerId,
    quantity: l.quantity,
    unitPricePaise: BigInt(l.unitPricePaise ?? l.item.pricePaise),
    gstRateBps: l.item.gstRateBps!,
    mrpPaise: l.item.mrpPaise === null ? null : BigInt(l.item.mrpPaise),
  }));
  // Priced as the tablet prices it, MRP aside: core-api's own check is under test.
  const totals = totalsOf(input.map(priceLine));
  const total = String(totals.totalPaise);
  const tenders = (extra.tenders ?? [{ method: 'cash' }]).map((t, i, all) => ({
    method: t.method,
    // The last tender takes what the others leave.
    amountPaise:
      t.amountPaise ??
      String(
        totals.totalPaise -
          all.slice(0, i).reduce((acc, o) => acc + BigInt(o.amountPaise ?? 0), 0n),
      ),
    ...(t.reference ? { reference: t.reference } : {}),
  }));
  return {
    clientId: extra.clientId ?? randomUUID(),
    number,
    billedAt: extra.billedAt ?? h.clock.now().toISOString(),
    lines: input.map((l) => ({
      offerId: l.offerId,
      quantity: l.quantity,
      unitPricePaise: String(l.unitPricePaise),
      gstRateBps: l.gstRateBps,
      mrpPaise: l.mrpPaise === null ? null : String(l.mrpPaise),
    })),
    customer: extra.customer ?? {},
    tenders,
    totals: {
      taxablePaise: String(totals.taxablePaise),
      cgstPaise: String(totals.cgstPaise),
      sgstPaise: String(totals.sgstPaise),
      totalPaise: extra.totalPaise ?? total,
    },
  };
}

async function sync(deviceId: string, bills: ReturnType<typeof billOf>[], client = owner()) {
  const res = await client.POST('/v1/orgs/{orgId}/pos/devices/{deviceId}/sync', {
    params: { path: { ...org, deviceId } },
    body: { bills } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!;
}

const num = (seq: number) => `KBS/2627/${String(seq).padStart(6, '0')}`;

async function offer(id: string) {
  return (
    await h.service.db.select().from(commercePriceItems).where(eq(commercePriceItems.id, id))
  )[0]!;
}

/** O3: an offer's movements sum to its on hand and held counts. */
async function expectBalanced(offerId: string) {
  const [sums] = await h.service.db
    .select({
      onHand: sql<number>`coalesce(sum(${commerceStockMovements.onHandDelta}), 0)::int`,
      reserved: sql<number>`coalesce(sum(${commerceStockMovements.reservedDelta}), 0)::int`,
    })
    .from(commerceStockMovements)
    .where(eq(commerceStockMovements.offerId, offerId));
  const row = await offer(offerId);
  expect([sums!.onHand, sums!.reserved]).toEqual([row.stockOnHand, row.stockReserved]);
}

const audits = (prefix: string) =>
  h.service.db
    .select()
    .from(auditLog)
    .where(like(auditLog.action, `${prefix}%`));

describe('the plan’s verify: offline bills', () => {
  it('syncs 20 bills made with no signal once: no duplicate, no gap, stock down once per bill', async () => {
    const { device, tile, glue, locationId } = await shop();
    const first = await draw(device);
    const second = await draw(device);
    expect([first.first, first.last, second.first, second.last]).toEqual([
      num(1),
      num(10),
      num(11),
      num(20),
    ]);
    // The tablet bills 20 times offline, using its blocks in order.
    const bills = Array.from({ length: 20 }, (_, i) =>
      billOf(num(i + 1), [
        { item: tile, quantity: 1 + (i % 3) },
        ...(i % 2 === 0 ? [{ item: glue, quantity: 2 }] : []),
      ]),
    );
    const sold = { tile: bills.reduce((acc, b) => acc + b.lines[0]!.quantity, 0), glue: 10 * 2 };
    // The signal comes back: sent in a shuffled order, in two batches, then everything again.
    const shuffled = [...bills].sort((a, b) => a.clientId.localeCompare(b.clientId));
    const one = await sync(device, shuffled.slice(0, 12));
    const two = await sync(device, shuffled.slice(12));
    expect([...one.results, ...two.results].every((r) => r.outcome === 'recorded')).toBe(true);
    const again = await sync(device, bills);
    expect(again.results.map((r) => r.outcome)).toEqual(Array(20).fill('replayed'));
    expect(again.results.map((r) => r.billId)).toEqual(
      bills.map(
        (b) => [...one.results, ...two.results].find((r) => r.clientId === b.clientId)!.billId,
      ),
    );

    const rows = await h.service.db.select().from(posBills).where(eq(posBills.sellerOrgId, SELLER));
    expect(rows).toHaveLength(20);
    expect(rows.map((r) => r.seq).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 1),
    );
    expect(new Set(rows.map((r) => r.number)).size).toBe(20);
    // Stock fell once per bill line, and the log sums to the counts.
    expect((await offer(tile.offerId)).stockOnHand).toBe(100 - sold.tile);
    expect((await offer(glue.offerId)).stockOnHand).toBe(50 - sold.glue);
    const movements = await h.service.db
      .select()
      .from(commerceStockMovements)
      .where(eq(commerceStockMovements.source, 'pos'));
    expect(movements).toHaveLength(30);
    expect(new Set(movements.map((m) => m.ref)).size).toBe(30);
    await expectBalanced(tile.offerId);
    await expectBalanced(glue.offerId);
    // Both blocks were used to their end and closed as used; none voided.
    expect(again.device.blocks).toEqual([]);
    const day = await owner().GET('/v1/orgs/{orgId}/pos/day-end', {
      params: { path: org, query: { date: '2026-10-13' } },
    });
    expect(day.data?.bills).toEqual({ count: 20, first: num(1), last: num(20) });
    expect(day.data?.unsynced).toEqual([]);
    expect((await audits('pos.bill.issued')).length).toBe(20);
    // POS adoption (kpis.md §1.1): an event per bill, none for the replays, no customer data.
    const recorded = await f.events('pos.bill.recorded.v1');
    expect(recorded).toHaveLength(20);
    expect(new Set(recorded.map((e) => e['billId'])).size).toBe(20);
    expect(recorded[0]).toEqual({
      billId: expect.stringMatching(/^pbl_/),
      sellerOrgId: SELLER,
      locationId,
      deviceId: device,
      billedAt: shuffled[0]!.billedAt,
      totalPaise: expect.stringMatching(/^\d+$/),
      lines: expect.any(Number),
    });
  });

  it('records a bill sent twice at once only once', async () => {
    const { device, tile } = await shop();
    await draw(device);
    const bill = billOf(num(1), [{ item: tile, quantity: 4 }]);
    const [a, b] = await Promise.all([sync(device, [bill]), sync(device, [bill])]);
    expect([a.results[0]!.outcome, b.results[0]!.outcome].sort()).toEqual(['recorded', 'replayed']);
    expect((await offer(tile.offerId)).stockOnHand).toBe(96);
    expect(await f.events('pos.bill.recorded.v1')).toHaveLength(1);
    await expectBalanced(tile.offerId);
  });

  it('takes a sold-out variant off the marketplace at once', async () => {
    const { device, tile, tiles } = await shop({ tiles: 5 });
    await draw(device);
    const ask = () =>
      f.admin().GET('/admin/commerce/buy-box', {
        params: { query: { variantId: tiles, city: 'Bengaluru', quantity: 1 } },
      });
    expect(
      (await ask()).data!.winner?.offerId === tile.offerId ||
        (await ask()).data!.others.some((o) => o.offerId === tile.offerId),
    ).toBe(true);
    const done = await sync(device, [billOf(num(1), [{ item: tile, quantity: 5 }])]);
    expect(done.results[0]!.outcome).toBe('recorded');
    const after = await ask();
    expect(after.data!.excluded.find((e) => e.offerId === tile.offerId)?.reasons).toEqual([
      'out_of_stock',
    ]);
    const shop2 = await h.client().GET('/v1/commerce/variants/{variantId}/buy-box', {
      params: { path: { variantId: tiles }, query: { city: 'Bengaluru', quantity: 1 } },
    });
    expect(shop2.data?.winner?.offerId).not.toBe(tile.offerId);
    expect(shop2.data?.others.map((o) => o.offerId)).not.toContain(tile.offerId);
  });
});

describe('number blocks (P1, P2)', () => {
  it('are drawn from one series per seller without overlap, at most two open per tablet', async () => {
    const { device, locationId } = await shop();
    const other = await register(locationId, 'Counter 2');
    const [a, b] = await Promise.all([draw(device), draw(other)]);
    const ranges = [a, b].map((x) => [x.firstNumber, x.lastNumber]).sort((p, q) => p[0]! - q[0]!);
    expect(ranges).toEqual([
      [1, 10],
      [11, 20],
    ]);
    await draw(device);
    const third = await owner().POST('/v1/orgs/{orgId}/pos/devices/{deviceId}/blocks', {
      params: { path: { ...org, deviceId: device } },
    });
    expect(third.error?.error.code).toBe('BLOCKS_ENOUGH');
    expect((await audits('pos.block.drawn')).length).toBe(3);
  });

  it('void what a closed block or a retired tablet never used, and refuse those numbers', async () => {
    const { device, tile, locationId } = await shop();
    const block = await draw(device);
    await sync(device, [
      billOf(num(1), [{ item: tile, quantity: 1 }]),
      billOf(num(3), [{ item: tile, quantity: 1 }]),
    ]);
    const closed = await owner().POST('/v1/orgs/{orgId}/pos/blocks/{blockId}/close', {
      params: { path: { ...org, blockId: block.id } },
    });
    expect(closed.data).toMatchObject({ status: 'closed', voidedFrom: 4, highestSynced: 3 });
    // A late bill below the highest synced still lands; one in the voided tail is refused.
    const late = await sync(device, [
      billOf(num(2), [{ item: tile, quantity: 1 }]),
      billOf(num(4), [{ item: tile, quantity: 1 }]),
    ]);
    expect(late.results.map((r) => r.code ?? r.outcome)).toEqual(['recorded', 'NUMBER_VOIDED']);

    const second = await register(locationId, 'Counter 2');
    const next = await draw(second);
    expect(next.firstNumber).toBe(11);
    const retired = await owner().POST('/v1/orgs/{orgId}/pos/devices/{deviceId}/retire', {
      params: { path: { ...org, deviceId: second } },
    });
    expect(retired.data).toMatchObject({ status: 'retired', blocks: [] });
    const refused = await sync(second, [billOf(num(11), [{ item: tile, quantity: 1 }])]);
    expect(refused.results[0]!.code).toBe('DEVICE_RETIRED');
    const drawn = await owner().POST('/v1/orgs/{orgId}/pos/devices/{deviceId}/blocks', {
      params: { path: { ...org, deviceId: second } },
    });
    expect(drawn.error?.error.code).toBe('DEVICE_RETIRED');

    // Table 13: the used span with nothing missing, the voided tails as cancelled.
    const gst = await owner().GET('/v1/orgs/{orgId}/pos/gst-report', {
      params: { path: org, query: { month: '2026-10' } },
    });
    expect(gst.data?.documents).toEqual([
      { kind: 'bill', from: num(1), to: num(3), total: 3, cancelled: 0, missing: 0 },
      { kind: 'bill', from: num(4), to: num(10), total: 7, cancelled: 7, missing: 0 },
      { kind: 'bill', from: num(11), to: num(20), total: 10, cancelled: 10, missing: 0 },
    ]);
    expect((await audits('pos.block.closed')).length).toBe(2);
    expect((await audits('pos.device.retired')).length).toBe(1);
  });
});

describe('refusals', () => {
  it('keep each refused bill out and record the rest', async () => {
    const { device, tile, glue, locationId } = await shop();
    await draw(device);
    const other = await register(locationId, 'Counter 2');
    await draw(other);
    const good = billOf(num(1), [{ item: tile, quantity: 1 }]);
    const results = await sync(device, [
      good,
      { ...billOf(num(1), [{ item: tile, quantity: 2 }]) },
      billOf(num(11), [{ item: tile, quantity: 1 }]),
      billOf('KBS/2627/000099', [{ item: tile, quantity: 1 }]),
      billOf('NOPE', [{ item: tile, quantity: 1 }]),
      billOf(num(2), [{ item: tile, quantity: 1 }], { totalPaise: '1' }),
      billOf(num(3), [{ item: tile, quantity: 1 }], {
        tenders: [{ method: 'cash', amountPaise: '100' }],
      }),
      billOf(num(4), [{ item: tile, quantity: 1, unitPricePaise: '120000' }]),
      billOf(num(5), [{ item: glue, quantity: 1 }], {
        billedAt: new Date(h.clock.now().getTime() + 2 * 86_400_000).toISOString(),
      }),
      billOf(num(6), [{ item: glue, quantity: 1 }], { tenders: [{ method: 'credit' }] }),
      billOf(num(7), [{ item: glue, quantity: 1 }], { customer: { gstin: '29AAECK1234M1Z2' } }),
      { ...good, number: num(8) },
    ]);
    expect(results.results.map((r) => r.code ?? r.outcome)).toEqual([
      'recorded',
      'NUMBER_TAKEN',
      'NUMBER_NOT_ISSUED',
      'NUMBER_NOT_ISSUED',
      'NUMBER_NOT_ISSUED',
      'BILL_TOTALS_MISMATCH',
      'TENDERS_INVALID',
      'PRICE_ABOVE_MRP',
      'BILLED_AT_INVALID',
      'CUSTOMER_INVALID',
      'CUSTOMER_INVALID',
      'CLIENT_ID_TAKEN',
    ]);
    expect(await h.service.db.select().from(posBills)).toHaveLength(1);
    expect((await offer(tile.offerId)).stockOnHand).toBe(99);
  });

  it('refuses an offer of another shop and a number from a block of another year', async () => {
    const { device, tiles, tile } = await shop();
    await draw(device);
    const far = await owner().POST('/v1/orgs/{orgId}/locations', {
      params: { path: org },
      body: {
        code: 'SHOP-2',
        name: 'Whitefield',
        line1: '1 ITPL Road',
        city: 'Bengaluru',
        stateCode: 'KA',
        pincode: '560066',
      },
    });
    const saved = await owner().PUT('/v1/orgs/{orgId}/offers', {
      params: { path: org },
      body: {
        variantId: tiles,
        locationId: far.data!.id,
        pricePaise: '100000',
        unit: 'BOX',
        stock: 5,
      } as never,
    });
    const elsewhere: Item = {
      offerId: saved.data!.offer.id,
      variantId: tiles,
      sku: 'TILE-600-GRY',
      pricePaise: '100000',
      mrpPaise: null,
      gstRateBps: 1800,
      available: 5,
    };
    const res = await sync(device, [
      billOf(num(1), [{ item: elsewhere, quantity: 1 }]),
      billOf('KBS/2526/000001', [{ item: tile, quantity: 1 }]),
    ]);
    expect(res.results.map((r) => r.code)).toEqual(['OFFER_NOT_AT_LOCATION', 'NUMBER_NOT_ISSUED']);
  });
});

describe('stock at the counter (P4)', () => {
  it('never takes on hand below what checkouts hold, and flags the line short', async () => {
    const { device, tile } = await shop({ tiles: 5 });
    await draw(device);
    await coreModules(h.deps).commerce.stock.reserve(
      { offerId: tile.offerId, quantity: 2, ref: 'chk_test:1' },
      { type: 'user', id: 'usr_checkout' },
    );
    const res = await sync(device, [billOf(num(1), [{ item: tile, quantity: 4 }])]);
    expect(res.results[0]!.outcome).toBe('recorded');
    const row = await offer(tile.offerId);
    expect([row.stockOnHand, row.stockReserved]).toEqual([2, 2]);
    const bill = await owner().GET('/v1/orgs/{orgId}/pos/bills/{billId}', {
      params: { path: { ...org, billId: res.results[0]!.billId! } },
    });
    expect(bill.data?.flags).toEqual(['stock_short']);
    expect(bill.data?.lines[0]).toMatchObject({ quantity: 4, short: 1 });
    await expectBalanced(tile.offerId);
    const day = await owner().GET('/v1/orgs/{orgId}/pos/day-end', {
      params: { path: org, query: { date: '2026-10-13' } },
    });
    expect(day.data?.flagged).toEqual([
      { billId: bill.data!.id, number: num(1), flags: ['stock_short'] },
    ]);
  });
});

describe('returns, credit and reports (P8)', () => {
  it('credit in part and in full, restock what is resaleable, and never more than sold', async () => {
    const { device, tile, glue } = await shop();
    await draw(device);
    const sold = await sync(device, [
      billOf(num(1), [
        { item: tile, quantity: 3 },
        { item: glue, quantity: 2 },
      ]),
    ]);
    const billId = sold.results[0]!.billId!;
    const back = (
      lines: { lineNo: number; quantity: number; restock: boolean }[],
      clientId = randomUUID(),
    ) =>
      member().POST('/v1/orgs/{orgId}/pos/bills/{billId}/returns', {
        params: { path: { ...org, billId } },
        body: { clientId, lines, refundMethod: 'cash', reason: 'Wrong shade' },
      });
    const first = await back([{ lineNo: 1, quantity: 1, restock: true }]);
    expect(first.response.status, JSON.stringify(first.error)).toBe(201);
    expect(first.data).toMatchObject({
      bill: { returnStatus: 'part' },
      return: { number: 'KBSR/2627/000001', totalPaise: '118000' },
    });
    const second = await back([{ lineNo: 1, quantity: 1, restock: true }]);
    expect(second.data?.return.number).toBe('KBSR/2627/000002');
    const tooMany = await back([{ lineNo: 1, quantity: 2, restock: false }]);
    expect(tooMany.error?.error.code).toBe('RETURN_INVALID');
    const clientId = randomUUID();
    const rest = await back(
      [
        { lineNo: 1, quantity: 1, restock: false },
        { lineNo: 2, quantity: 2, restock: true },
      ],
      clientId,
    );
    expect(rest.data).toMatchObject({
      bill: { returnStatus: 'full' },
      return: { number: 'KBSR/2627/000003' },
    });
    const again = await back([{ lineNo: 1, quantity: 1, restock: false }], clientId);
    expect(again.data?.return.id).toBe(rest.data!.return.id);
    // Two tiles back on the shelf, one damaged; both bags back.
    expect((await offer(tile.offerId)).stockOnHand).toBe(100 - 3 + 2);
    expect((await offer(glue.offerId)).stockOnHand).toBe(50);
    await expectBalanced(tile.offerId);
    const detail = await owner().GET('/v1/orgs/{orgId}/pos/bills/{billId}', {
      params: { path: { ...org, billId } },
    });
    expect(detail.data?.returns.map((r) => r.number)).toEqual([
      'KBSR/2627/000001',
      'KBSR/2627/000002',
      'KBSR/2627/000003',
    ]);
    const total = detail.data!.returns.reduce((acc, r) => acc + BigInt(r.totalPaise), 0n);
    expect(total).toBe(BigInt(detail.data!.totalPaise));
    expect((await audits('pos.bill.returned')).length).toBe(3);
  });

  it('keeps credit on the seller’s book until settled, or a return takes it off', async () => {
    const { device, tile } = await shop();
    await draw(device);
    const customer = { name: 'Ravi Kumar', phone: '9876543210' };
    const res = await sync(device, [
      billOf(num(1), [{ item: tile, quantity: 1 }], { tenders: [{ method: 'credit' }], customer }),
      billOf(num(2), [{ item: tile, quantity: 2 }], {
        tenders: [{ method: 'upi', amountPaise: '36000' }, { method: 'credit' }],
        customer,
      }),
    ]);
    const [one, two] = res.results.map((r) => r.billId!);
    const book = await member().GET('/v1/orgs/{orgId}/pos/credit', { params: { path: org } });
    expect(
      book.data?.bills.map((b) => [b.number, b.credit.outstandingPaise, b.customer.name]),
    ).toEqual([
      [num(1), '118000', 'Ravi Kumar'],
      [num(2), '200000', 'Ravi Kumar'],
    ]);
    const settle = () =>
      member().POST('/v1/orgs/{orgId}/pos/bills/{billId}/credit/settle', {
        params: { path: { ...org, billId: one! } },
        body: { method: 'cash' },
      });
    expect((await settle()).data?.credit).toMatchObject({
      status: 'settled',
      outstandingPaise: '0',
      settledMethod: 'cash',
    });
    expect((await settle()).error?.error.code).toBe('INVALID_TRANSITION');
    // A tile of the second bill back, taken off what is owed: ₹1,180 of ₹2,000.
    const off = await member().POST('/v1/orgs/{orgId}/pos/bills/{billId}/returns', {
      params: { path: { ...org, billId: two! } },
      body: {
        clientId: randomUUID(),
        lines: [{ lineNo: 1, quantity: 1, restock: true }],
        refundMethod: 'credit',
        reason: 'Not needed',
      },
    });
    expect(off.data?.bill.credit).toMatchObject({ status: 'open', outstandingPaise: '82000' });
    const tooMuch = await member().POST('/v1/orgs/{orgId}/pos/bills/{billId}/returns', {
      params: { path: { ...org, billId: one! } },
      body: {
        clientId: randomUUID(),
        lines: [{ lineNo: 1, quantity: 1, restock: true }],
        refundMethod: 'credit',
        reason: 'Not needed',
      },
    });
    expect(tooMuch.error?.error.code).toBe('RETURN_INVALID');
    // Money back only up to money in: of the second bill only ₹360 was paid (by UPI).
    const cashBack = await member().POST('/v1/orgs/{orgId}/pos/bills/{billId}/returns', {
      params: { path: { ...org, billId: two! } },
      body: {
        clientId: randomUUID(),
        lines: [{ lineNo: 1, quantity: 1, restock: true }],
        refundMethod: 'cash',
        reason: 'Not needed',
      },
    });
    expect(cashBack.error?.error.code).toBe('RETURN_INVALID');
    const day = await owner().GET('/v1/orgs/{orgId}/pos/day-end', {
      params: { path: org, query: { date: '2026-10-13' } },
    });
    expect(day.data).toMatchObject({
      creditGivenPaise: '318000',
      creditSettled: [
        { method: 'cash', amountPaise: '118000' },
        { method: 'upi', amountPaise: '0' },
        { method: 'card', amountPaise: '0' },
      ],
      cashInDrawerPaise: '118000',
    });
    // Audit rows never carry the customer's name or phone (Q8).
    const rows = await h.service.db.select().from(auditLog).where(like(auditLog.action, 'pos.%'));
    expect(JSON.stringify(rows)).not.toContain('9876543210');
    expect(JSON.stringify(rows)).not.toContain('Ravi');
  });

  it('reports the month’s B2B, B2CS, credit notes, HSN and documents', async () => {
    const { device, tile, glue } = await shop();
    await draw(device);
    const res = await sync(device, [
      billOf(num(1), [{ item: tile, quantity: 2 }]),
      billOf(num(2), [{ item: glue, quantity: 1 }], {
        customer: { gstin: '29AABCB1234C1Z5', legalName: 'Bhoomi Builders LLP' },
      }),
    ]);
    await owner().POST('/v1/orgs/{orgId}/pos/bills/{billId}/returns', {
      params: { path: { ...org, billId: res.results[1]!.billId! } },
      body: {
        clientId: randomUUID(),
        lines: [{ lineNo: 1, quantity: 1, restock: true }],
        refundMethod: 'card',
        reason: 'Not needed',
      },
    });
    const gst = await owner().GET('/v1/orgs/{orgId}/pos/gst-report', {
      params: { path: org, query: { month: '2026-10' } },
    });
    expect(gst.response.status, JSON.stringify(gst.error)).toBe(200);
    expect(gst.data?.b2b).toEqual([
      expect.objectContaining({
        gstin: '29AABCB1234C1Z5',
        number: num(2),
        placeOfSupply: '29',
        taxablePaise: '40000',
      }),
    ]);
    expect(gst.data?.b2cs).toEqual([
      {
        placeOfSupply: '29',
        rateBps: 1800,
        taxablePaise: '200000',
        cgstPaise: '18000',
        sgstPaise: '18000',
      },
    ]);
    expect(gst.data?.creditNotes).toEqual([
      expect.objectContaining({
        number: 'KBSR/2627/000001',
        billNumber: num(2),
        taxablePaise: '40000',
      }),
    ]);
    expect(gst.data?.taxablePaise).toBe('200000');
    expect(gst.data?.documents).toEqual([
      { kind: 'bill', from: num(1), to: num(2), total: 2, cancelled: 0, missing: 0 },
      {
        kind: 'credit_note',
        from: 'KBSR/2627/000001',
        to: 'KBSR/2627/000001',
        total: 1,
        cancelled: 0,
        missing: 0,
      },
    ]);
    const list = await member().GET('/v1/orgs/{orgId}/pos/bills', {
      params: { path: org, query: { date: '2026-10-13' } },
    });
    expect(list.data?.bills.map((b) => b.number)).toEqual([num(2), num(1)]);
    const byNumber = await member().GET('/v1/orgs/{orgId}/pos/bills', {
      params: { path: org, query: { number: num(1) } },
    });
    expect(byNumber.data?.bills).toHaveLength(1);
    const neither = await member().GET('/v1/orgs/{orgId}/pos/bills', {
      params: { path: org, query: {} },
    });
    expect(neither.response.status).toBe(400);
  });
});

describe('setting up and who may (P9)', () => {
  it('checks settings and tablets, and audits them', async () => {
    const { locationId } = await shop();
    const put = (body: object) =>
      owner().PUT('/v1/orgs/{orgId}/pos/settings', { params: { path: org }, body: body as never });
    for (const body of [
      { prefix: 'K-1', upiId: null, upiName: null, blockSize: 50 },
      { prefix: 'KB', upiId: 'no-at-sign', upiName: 'Kaveri', blockSize: 50 },
      { prefix: 'KB', upiId: 'kaveri@okaxis', upiName: null, blockSize: 50 },
      { prefix: 'KB', upiId: null, upiName: null, blockSize: 5 },
    ]) {
      expect((await put(body)).error?.error.code).toBe('SETTINGS_INVALID');
    }
    expect((await put({ prefix: 'kb', upiId: null, upiName: null, blockSize: 20 })).data).toEqual({
      prefix: 'KB',
      upiId: null,
      upiName: null,
      blockSize: 20,
    });
    const view = await member().GET('/v1/orgs/{orgId}/pos', { params: { path: org } });
    expect(view.data).toMatchObject({
      settings: { prefix: 'KB' },
      heading: { gstin: '29AAECK1234M1Z2', gstStateCode: '29' },
    });
    expect(view.data?.devices).toHaveLength(1);
    const blank = await owner().POST('/v1/orgs/{orgId}/pos/devices', {
      params: { path: org },
      body: { locationId, name: '  ' },
    });
    expect(blank.error?.error.code).toBe('DEVICE_INVALID');
    await owner().PUT('/v1/orgs/{orgId}/locations/{locationId}', {
      params: { path: { ...org, locationId } },
      body: { status: 'closed' } as never,
    });
    const closed = await owner().POST('/v1/orgs/{orgId}/pos/devices', {
      params: { path: org },
      body: { locationId, name: 'Counter 3' },
    });
    expect(closed.error?.error.code).toBe('LOCATION_CLOSED');
    expect((await audits('pos.settings.updated')).length).toBe(2);
    expect((await audits('pos.device.registered')).length).toBe(1);
  });

  it('keeps each seller to its own counter, and members to billing', async () => {
    const { device, tile, locationId } = await shop();
    await draw(device, member());
    const billed = await sync(device, [billOf(num(1), [{ item: tile, quantity: 1 }])], member());
    expect(billed.results[0]!.outcome).toBe('recorded');
    // Members bill; they do not set the counter up or read the GST rows.
    const asMember = [
      await member().PUT('/v1/orgs/{orgId}/pos/settings', {
        params: { path: org },
        body: { prefix: 'X', upiId: null, upiName: null, blockSize: 10 },
      }),
      await member().POST('/v1/orgs/{orgId}/pos/devices', {
        params: { path: org },
        body: { locationId, name: 'X' },
      }),
      await member().GET('/v1/orgs/{orgId}/pos/gst-report', {
        params: { path: org, query: { month: '2026-10' } },
      }),
    ];
    expect(asMember.map((r) => r.response.status)).toEqual([403, 403, 403]);
    // Another seller: refused on this seller's organisation, and blind to its rows on its own.
    const two = h.client('seller-two-owner');
    const theirs = await two.GET('/v1/orgs/{orgId}/pos/devices/{deviceId}', {
      params: { path: { orgId: SELLER, deviceId: device } },
    });
    expect(theirs.response.status).toBe(403);
    const own = { orgId: SELLER_TWO };
    expect(
      (
        await two.GET('/v1/orgs/{orgId}/pos/devices/{deviceId}', {
          params: { path: { ...own, deviceId: device } },
        })
      ).response.status,
    ).toBe(404);
    expect(
      (
        await two.GET('/v1/orgs/{orgId}/pos/bills/{billId}', {
          params: { path: { ...own, billId: billed.results[0]!.billId! } },
        })
      ).response.status,
    ).toBe(404);
    expect(
      (
        await two.GET('/v1/orgs/{orgId}/pos/catalogue', {
          params: { path: own, query: { locationId } },
        })
      ).response.status,
    ).toBe(404);
    const notRegistered = await two.POST('/v1/orgs/{orgId}/pos/devices', {
      params: { path: own },
      body: { locationId, name: 'X' },
    });
    expect(notRegistered.response.status).toBe(404);
    expect(
      (await two.GET('/v1/orgs/{orgId}/pos/credit', { params: { path: own } })).data?.bills,
    ).toEqual([]);
  });

  it('refuses a tablet for a seller without a GST party', async () => {
    // A location left behind for a business Network no longer holds as a seller.
    const now = h.clock.now();
    const locationId = newId('slo');
    await h.service.db.insert(commerceLocations).values({
      id: locationId,
      sellerOrgId: SELLER_TWO,
      code: 'S2',
      name: 'S2',
      line1: '1 Road',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560001',
      status: 'active',
      updatedBy: 'usr_ops',
      createdAt: now,
      updatedAt: now,
    });
    const res = await h.client('seller-two-owner').POST('/v1/orgs/{orgId}/pos/devices', {
      params: { path: { orgId: SELLER_TWO } },
      body: { locationId, name: 'Counter' },
    });
    expect(res.error?.error.code).toBe('SELLER_NOT_REGISTERED');
  });

  it('keeps bills and credit notes as issued (P10)', async () => {
    const { device, tile } = await shop();
    await draw(device);
    const res = await sync(device, [billOf(num(1), [{ item: tile, quantity: 1 }])]);
    const id = res.results[0]!.billId!;
    await expect(
      h.service.db.execute(sql`update pos_bills set total_paise = 1 where id = ${id}`),
    ).rejects.toThrow();
    await expect(
      h.service.db.execute(sql`delete from pos_bills where id = ${id}`),
    ).rejects.toThrow();
    await expect(
      h.service.db.execute(sql`update pos_number_blocks set last_number = 99`),
    ).rejects.toThrow();
  });
});

describe('the counter and older stock feeds (offers.md §3.1, TD-08a)', () => {
  const MINUTE = 60_000;

  it('keeps out an API count seen before a counter sale, and records the counter’s runs', async () => {
    const { device, tile } = await shop();
    await draw(device);
    // The seller's system counted 100 boxes; its feed arrives only after a counter sale.
    const seen = h.clock.now().toISOString();
    h.clock.advance(5 * MINUTE);
    const billedAt = h.clock.now().toISOString();
    const sold = await sync(device, [billOf(num(1), [{ item: tile, quantity: 4 }])]);
    expect(sold.results[0]!.outcome).toBe('recorded');
    h.clock.advance(5 * MINUTE);

    const late = await h.client(API_KEYS.seller).POST('/seller-api/v1/stock', {
      body: { items: [{ offerId: tile.offerId, onHand: 100, observedAt: seen }] },
    });
    expect(late.response.status, JSON.stringify(late.error)).toBe(200);
    expect(late.data!.results[0]).toMatchObject({
      outcome: 'stale_ignored',
      code: 'STOCK_STALE',
      newerAt: billedAt,
    });
    // The four boxes sold stay sold; the feed is on record with both times.
    const row = await offer(tile.offerId);
    expect(row.stockOnHand).toBe(96);
    expect(row.stockMovedAt?.toISOString()).toBe(billedAt);
    const [superseded] = await h.service.db
      .select()
      .from(commerceStockMovements)
      .where(eq(commerceStockMovements.source, 'api'));
    expect(superseded).toMatchObject({ kind: 'set', onHandDelta: 0, proposedOnHand: 100 });
    expect(superseded!.observedAt?.toISOString()).toBe(seen);
    expect(superseded!.supersededAt?.toISOString()).toBe(billedAt);
    const [sale] = await h.service.db
      .select()
      .from(commerceStockMovements)
      .where(eq(commerceStockMovements.source, 'pos'));
    expect(sale!.observedAt?.toISOString()).toBe(billedAt);
    await expectBalanced(tile.offerId);

    // The counter's runs: clean, then one with a refused bill.
    const counter = async () => {
      const res = await owner().GET('/v1/orgs/{orgId}/stock/syncs', { params: { path: org } });
      return res.data!.syncs.find((s) => s.connector === 'pos');
    };
    expect(await counter()).toMatchObject({ lastSuccessAt: billedAt, failures: 0 });
    await sync(device, [billOf('NOPE', [{ item: tile, quantity: 1 }])]);
    expect(await counter()).toMatchObject({
      lastSuccessAt: billedAt,
      lastFailureAt: h.clock.now().toISOString(),
      lastFailureCode: 'NUMBER_NOT_ISSUED',
      failures: 1,
    });
  });

  it('keeps a counter sale when Seller Hub saves back the count it showed with a new price', async () => {
    const { device, tile, tiles, locationId } = await shop({ tiles: 40 });
    await draw(device);
    const countedAt = (await offer(tile.offerId)).stockObservedAt;
    // The offer page is drawn showing 40 on hand; the counter sells 4 while it is open.
    const shownAt = h.clock.now().toISOString();
    h.clock.advance(MINUTE);
    const billedAt = h.clock.now().toISOString();
    await sync(device, [billOf(num(1), [{ item: tile, quantity: 4 }])]);
    h.clock.advance(MINUTE);
    const save = (stock: number) =>
      owner().PUT('/v1/orgs/{orgId}/offers', {
        params: { path: org },
        body: {
          variantId: tiles,
          locationId,
          pricePaise: '99000',
          mrpPaise: '130000',
          unit: 'BOX',
          stock,
          stockShown: 40,
          shownAt,
        } as never,
      });

    // Only the price was edited: the form's 40 is its echo, so the sale stands.
    const priced = await save(40);
    expect(priced.response.status, JSON.stringify(priced.error)).toBe(200);
    expect(priced.data).toMatchObject({ outcome: 'updated', stale: [] });
    const row = await offer(tile.offerId);
    expect(row).toMatchObject({ stockOnHand: 36, pricePaise: 99_000n });
    expect(row.stockObservedAt).toEqual(countedAt);

    // A count typed on that page dates from the page, so the sale since keeps it out.
    const typed = await save(45);
    expect(typed.data!.stale).toEqual([{ term: 'stock', observedAt: shownAt, newerAt: billedAt }]);
    expect((await offer(tile.offerId)).stockOnHand).toBe(36);
    await expectBalanced(tile.offerId);
  });

  it('runs two stock batches in opposite orders and a counter bill at once', async () => {
    const { device, tile, glue } = await shop();
    await draw(device);
    const batch = (offerIds: string[], onHand: number) =>
      h.client(API_KEYS.seller).POST('/seller-api/v1/stock', {
        body: { items: offerIds.map((offerId) => ({ offerId, onHand })) },
      });
    // Each batch locks its offers in id order, as a bill does: none waits on another in a circle.
    const [one, two, bill] = await Promise.all([
      batch([tile.offerId, glue.offerId], 90),
      batch([glue.offerId, tile.offerId], 80),
      sync(device, [
        billOf(num(1), [
          { item: tile, quantity: 1 },
          { item: glue, quantity: 1 },
        ]),
      ]),
    ]);
    for (const [res, ids] of [
      [one, [tile.offerId, glue.offerId]],
      [two, [glue.offerId, tile.offerId]],
    ] as const) {
      expect(res.response.status, JSON.stringify(res.error)).toBe(200);
      expect(res.data!.results.map((r) => [r.index, r.offerId])).toEqual([
        [0, ids[0]],
        [1, ids[1]],
      ]);
      expect(res.data!.results.every((r) => r.outcome !== 'failed')).toBe(true);
    }
    expect(bill.results[0]!.outcome).toBe('recorded');
    await expectBalanced(tile.offerId);
    await expectBalanced(glue.offerId);
  });
});
