// The credit book (docs/design/supplier-credit.md §12; TD-17), on Postgres with the harness's
// Payments fake: an order drawn, part given back by a refund, a payment with money paid ahead, a
// second order taking it, a payment reversed: after each step the book agrees with the entries and
// what is paid ahead (CB1); the buyer's, the supplier's and Ops' statements of the month with their
// running balances, the next month's opening (CB2); another business's and supplier's reads
// answering 404 (CB6); the supplier's TD-18 statement with the book by buyer beside held money it
// never adds to (CB5, SC1); a movement kept as written (CB3).
import { randomUUID } from 'node:crypto';
import { istDate, newId } from '@platform/kernel';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  commerceSupplierCreditAccounts,
  commerceSupplierCreditEntries,
  commerceSupplierCreditMovements,
  configValues,
} from './schema';
import { SELLER, SITE } from './commerce-fixtures';
import { ORG_T, startHarness, type Harness } from './harness';
import { CONTACT, marketplaceFixtures, SELLER_TWO } from './marketplace-fixtures';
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
  m.reset();
  h.checkoutPayments.processing.clear();
  h.checkoutPayments.down = false;
});

type Client = ReturnType<Harness['client']>;
type Res<T> = { response: Response; error?: unknown; data?: T };

const DAY = 86_400_000;
const db = () => h.service.db;
const owner = () => h.client('trade-owner');
const supplier = () => h.client('seller-credit');
const call = <T>(who: Client, method: 'GET' | 'POST' | 'PUT', path: string, params: object = {}) =>
  (who[method] as (p: string, o: unknown) => Promise<Res<T>>).call(who, path, params);
const ok = <T>(res: Res<T>): T => {
  expect(res.response.status, JSON.stringify(res.error)).toBeLessThan(300);
  return res.data!;
};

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

type Kind = 'drawn' | 'given_back' | 'paid' | 'payment_reversed';
interface Line {
  kind: Kind;
  amountPaise: string;
  balancePaise: string;
  orderId: string | null;
  paymentId: string | null;
}
interface BookStatement {
  account: { id: string; exposurePaise: string; unallocatedPaise: string };
  from: string;
  to: string;
  openingPaise: string;
  totals: Record<Kind, string>;
  closingPaise: string;
  lines: Line[];
  linesOmitted: number;
}
interface SupplierStatement {
  openingPaise: string;
  closingPaise: string;
  totals: Record<string, string>;
  credit: {
    openingPaise: string;
    totals: Record<Kind, string>;
    closingPaise: string;
    byBuyer: {
      accountId: string;
      buyerOrgId: string;
      openingPaise: string;
      closingPaise: string;
    }[];
  } | null;
}

async function readyAccount(): Promise<string> {
  await owner().PUT('/v1/orgs/{orgId}/network', {
    params: { path: { orgId: ORG_T } },
    body: DESIGN_FIRM as never,
  });
  await owner().POST('/v1/orgs/{orgId}/network/submit', { params: { path: { orgId: ORG_T } } });
  ok(
    await h.client('staff-ops').POST('/admin/network/parties/{orgId}/decision', {
      params: { path: { orgId: ORG_T } },
      body: { decision: 'approve', note: 'GST and PAN checked.' },
    }),
  );
  await setting('commerce.supplier_credit.enabled', true);
  ok(
    await call(supplier(), 'PUT', '/v1/orgs/{orgId}/credit-offer', {
      params: { path: { orgId: SELLER } },
      body: { offered: true },
    }),
  );
  const account = ok(
    await call<{ id: string }>(supplier(), 'PUT', '/v1/orgs/{orgId}/credit-accounts/{buyerOrgId}', {
      params: { path: { orgId: SELLER, buyerOrgId: ORG_T } },
      body: { limitPaise: '50000000', termsDays: 30 },
    }),
  );
  ok(
    await call(owner(), 'POST', '/v1/orgs/{orgId}/supplier-credit/{accountId}/accept', {
      params: { path: { orgId: ORG_T, accountId: account.id } },
    }),
  );
  return account.id;
}

async function placeOnCredit() {
  const res = await call<{ checkout: { orders: { id: string }[] } }>(
    owner(),
    'POST',
    '/v1/checkouts',
    {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: { addressId: SITE, contact: CONTACT, payWith: 'supplier_credit' },
    },
  );
  return m.order(ok(res).checkout.orders[0]!.id);
}

const pay = (accountId: string, amountPaise: bigint) =>
  call<{ id: string; unallocatedPaise: string }>(
    supplier(),
    'POST',
    '/v1/orgs/{orgId}/credit-accounts/{accountId}/payments',
    {
      params: { path: { orgId: SELLER, accountId }, header: { 'idempotency-key': randomUUID() } },
      body: {
        amountPaise: String(amountPaise),
        receivedOn: istDate(h.clock.now()),
        method: 'bank_transfer',
      },
    },
  );

const refunded = (holdId: string, orderId: string, refundId: string, amountPaise: bigint) =>
  m.paymentEvent('payments.hold.refunded.v1', {
    holdId,
    refundId,
    purposeRef: orderId,
    customerRef: 'usr_01M4T0000000000000000HOUSE',
    amountPaise: String(amountPaise),
    holdStatus: 'held',
  });

const buyerStatement = (accountId: string, month: string, orgId = ORG_T, who = owner()) =>
  call<BookStatement>(who, 'GET', '/v1/orgs/{orgId}/supplier-credit/{accountId}/statement', {
    params: { path: { orgId, accountId }, query: { month } },
  });
const sellerStatement = (accountId: string, month: string, orgId = SELLER, who = supplier()) =>
  call<BookStatement>(who, 'GET', '/v1/orgs/{orgId}/credit-accounts/{accountId}/statement', {
    params: { path: { orgId, accountId }, query: { month } },
  });

/** CB1: the sum of the book against owed on the account's orders less what is paid ahead. */
async function expectBookAgrees(accountId: string) {
  const [account] = await db()
    .select()
    .from(commerceSupplierCreditAccounts)
    .where(eq(commerceSupplierCreditAccounts.id, accountId));
  const entries = await db()
    .select()
    .from(commerceSupplierCreditEntries)
    .where(eq(commerceSupplierCreditEntries.accountId, accountId));
  const owed = entries.reduce((acc, e) => acc + e.amountPaise - e.reversedPaise - e.paidPaise, 0n);
  const [book] = await db()
    .select({ sum: sql<string>`coalesce(sum(${commerceSupplierCreditMovements.amountPaise}), 0)` })
    .from(commerceSupplierCreditMovements)
    .where(eq(commerceSupplierCreditMovements.accountId, accountId));
  expect(BigInt(book!.sum)).toBe(owed - account!.unallocatedPaise);
  return BigInt(book!.sum);
}

/** CB2: the lines step from the opening to the closing, and the totals add up. */
function expectReconciles(s: BookStatement) {
  let running = BigInt(s.openingPaise);
  for (const line of s.lines) {
    running += BigInt(line.amountPaise);
    expect(line.balancePaise).toBe(String(running));
  }
  const moved = Object.values(s.totals).reduce((acc, v) => acc + BigInt(v), 0n);
  expect(BigInt(s.openingPaise) + moved).toBe(BigInt(s.closingPaise));
  if (s.linesOmitted === 0) expect(String(running)).toBe(s.closingPaise);
}

describe('the credit book (§12)', () => {
  it('agrees with the entries at every step, and states the month with running balances to each side', async () => {
    const accountId = await readyAccount();
    const set = await m.market();
    await m.addToCart(set.tiles, 10, set.tileOffer);
    ok(await owner().PUT('/v1/cart/buyer', { body: { orgId: ORG_T } }));
    const first = await placeOnCredit();
    const amountA = first.amountPaise + first.freightPaise + first.freightGstPaise;
    expect(await expectBookAgrees(accountId)).toBe(amountA);

    // A quarter refunded: given back once, by its id.
    const quarter = amountA / 4n;
    await refunded(first.holdId, first.id, 'rf_q', quarter);
    await refunded(first.holdId, first.id, 'rf_q', quarter);
    expect(await expectBookAgrees(accountId)).toBe(amountA - quarter);

    // The next day the supplier records what is left and ₹100 more, paid ahead.
    h.clock.advance(DAY);
    const paid = ok(await pay(accountId, amountA - quarter + 10_000n));
    expect(paid.unallocatedPaise).toBe('10000');
    expect(await expectBookAgrees(accountId)).toBe(-10_000n);

    // A second order takes what was paid ahead: the book moves only by the order.
    await m.addToCart(set.tiles, 5, set.tileOffer);
    const second = await placeOnCredit();
    const amountB = second.amountPaise + second.freightPaise + second.freightGstPaise;
    expect(await expectBookAgrees(accountId)).toBe(amountB - 10_000n);

    // A refund of the paid first order hands part of its payment back to paid ahead.
    await refunded(first.holdId, first.id, 'rf_more', quarter);
    expect(await expectBookAgrees(accountId)).toBe(amountB - 10_000n - quarter);

    // The payment was recorded wrongly and is reversed: all of it is owed again.
    h.clock.advance(DAY);
    ok(
      await call(
        supplier(),
        'POST',
        '/v1/orgs/{orgId}/credit-accounts/{accountId}/payments/{paymentId}/reverse',
        {
          params: { path: { orgId: SELLER, accountId, paymentId: paid.id } },
          body: { reason: 'Recorded against the wrong account' },
        },
      ),
    );
    const owedNow = await expectBookAgrees(accountId);
    expect(owedNow).toBe(amountA + amountB - 2n * quarter);

    const month = istDate(h.clock.now()).slice(0, 7);
    const mine = ok(await buyerStatement(accountId, month));
    expectReconciles(mine);
    expect(mine).toMatchObject({ openingPaise: '0', closingPaise: String(owedNow) });
    expect(mine.lines.map((l) => l.kind)).toEqual([
      'drawn',
      'given_back',
      'paid',
      'drawn',
      'given_back',
      'payment_reversed',
    ]);
    expect(mine.totals).toEqual({
      drawn: String(amountA + amountB),
      given_back: String(-2n * quarter),
      paid: String(-(amountA - quarter + 10_000n)),
      payment_reversed: String(amountA - quarter + 10_000n),
    });
    expect(mine.lines[0]).toMatchObject({ orderId: first.id, paymentId: null });
    expect(mine.lines[2]).toMatchObject({ orderId: null, paymentId: paid.id });

    // The supplier and Ops read the same book.
    const theirs = ok(await sellerStatement(accountId, month));
    expect(theirs.lines).toEqual(mine.lines);
    const ops = ok(
      await call<BookStatement>(
        h.client('staff-admin'),
        'GET',
        '/admin/supplier-credit/{accountId}/statement',
        { params: { path: { accountId }, query: { month } } },
      ),
    );
    expect(ops.closingPaise).toBe(String(owedNow));

    // The next month opens where this one closed; a payment then is its own line.
    h.clock.set(new Date('2026-11-03T06:00:00.000Z'));
    ok(await pay(accountId, 50_000n));
    const next = ok(await buyerStatement(accountId, '2026-11'));
    expectReconciles(next);
    expect(next.openingPaise).toBe(String(owedNow));
    expect(next.lines.map((l) => [l.kind, l.amountPaise])).toEqual([['paid', '-50000']]);
    expect(next.closingPaise).toBe(String(owedNow - 50_000n));
    expect(ok(await buyerStatement(accountId, month)).closingPaise).toBe(String(owedNow));
    await expectBookAgrees(accountId);
  });

  it('is a section of the supplier’s statement by buyer, never added to the money held (CB5, SC1)', async () => {
    const accountId = await readyAccount();
    const set = await m.market();
    await m.addToCart(set.tiles, 10, set.tileOffer);
    ok(await owner().PUT('/v1/cart/buyer', { body: { orgId: ORG_T } }));
    const order = await placeOnCredit();
    const amount = order.amountPaise + order.freightPaise + order.freightGstPaise;
    await m.commerce().supplierAccount.sweep();

    const month = istDate(h.clock.now()).slice(0, 7);
    const s = ok(
      await call<SupplierStatement>(
        supplier(),
        'GET',
        '/v1/orgs/{orgId}/supplier-account/statement',
        {
          params: { path: { orgId: SELLER }, query: { month } },
        },
      ),
    );
    // Nothing is held for an order on credit: the account itself is untouched.
    expect(s.closingPaise).toBe('0');
    expect(s.totals.sale).toBe('0');
    expect(s.credit).toMatchObject({
      openingPaise: '0',
      closingPaise: String(amount),
      totals: { drawn: String(amount), given_back: '0', paid: '0', payment_reversed: '0' },
      byBuyer: [{ accountId, buyerOrgId: ORG_T, openingPaise: '0', closingPaise: String(amount) }],
    });
    // One pickup address: a payment names none, so the book is not split by origin.
    const one = await call<SupplierStatement>(
      supplier(),
      'GET',
      '/v1/orgs/{orgId}/supplier-account/statement',
      {
        params: {
          path: { orgId: SELLER },
          query: { month, locationId: 'slo_01M4T000000000000000000ZZZ' },
        },
      },
    );
    expect(ok(one).credit).toBeNull();
  });

  it('is its parties’ alone (CB6), and keeps each movement as written (CB3)', async () => {
    const accountId = await readyAccount();
    const set = await m.market();
    await m.addToCart(set.tiles, 10, set.tileOffer);
    ok(await owner().PUT('/v1/cart/buyer', { body: { orgId: ORG_T } }));
    await placeOnCredit();
    const month = istDate(h.clock.now()).slice(0, 7);

    const other = await sellerStatement(accountId, month, SELLER_TWO, h.client('seller-two-books'));
    expect(other.response.status).toBe(404);
    const stranger = await buyerStatement('cca_01M4T000000000000000000ZZZ', month);
    expect(stranger.response.status).toBe(404);
    const bad = await buyerStatement(accountId, '2026-13');
    expect(bad.response.status).toBe(400);

    await expect(
      db()
        .update(commerceSupplierCreditMovements)
        .set({ amountPaise: 1n })
        .where(eq(commerceSupplierCreditMovements.accountId, accountId)),
    ).rejects.toThrow();
    await expect(
      db()
        .delete(commerceSupplierCreditMovements)
        .where(eq(commerceSupplierCreditMovements.accountId, accountId)),
    ).rejects.toThrow();
  });
});
