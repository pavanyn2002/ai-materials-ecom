// Supplier-funded buyer credit (docs/design/supplier-credit.md; TD-17), on Postgres with the
// harness's Payments fake: each refusal of D5 holding nothing; an order placed on a supplier's
// credit, paid at once with no money behind it and counted against the limit (SC1, SC4); two
// checkouts at once on an account that covers one (SC2); its due day once delivered (D8); the
// supplier's payments allocated oldest due first or as named, replayed by their key and reversed
// (D10); the supplier's over-limit approval decided by the member its setting names, used once and
// expired (D7, SC5); a refund giving exposure back once by its id (SC3); overdue blocking and
// the dispute that lifts it (D9, D11); the reminder sweep sending each offset once with the balance
// as it stands and none for a disputed or paid entry (D13, SC6); and another supplier's read of the
// account answering 404 (SC7).
import { randomUUID } from 'node:crypto';
import { newId, istDate } from '@platform/kernel';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  commerceCheckouts,
  commerceStockReservations,
  commerceSupplierCreditEntries,
  commerceSupplierCreditOverLimits,
  commerceSupplierCreditPayments,
  configValues,
  materialsOrders,
  outboxEvents,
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

const HOUR = 3_600_000;

const db = () => h.service.db;
const owner = () => h.client('trade-owner');
const supplier = () => h.client('seller-credit');
const clerk = () => h.client('seller-credit-clerk');
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;
const details = (res: { error?: unknown }) =>
  (res.error as { error?: { details?: Record<string, unknown> } } | undefined)?.error?.details ??
  {};
const call = <T>(who: Client, method: 'GET' | 'POST' | 'PUT', path: string, params: object = {}) =>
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

interface Account {
  id: string;
  status: string;
  limitPaise: string;
  termsDays: number;
  accepted: boolean;
  exposurePaise: string;
  availablePaise: string;
  overduePaise: string;
  unallocatedPaise: string;
  blocked: boolean;
}
interface Entry {
  id: string;
  orderId: string;
  amountPaise: string;
  paidPaise: string;
  reversedPaise: string;
  owedPaise: string;
  status: string;
  standing: string;
  dueOn: string | null;
}
interface Payment {
  id: string;
  amountPaise: string;
  status: string;
  unallocatedPaise: string;
  allocations: { entryId: string; paise: string }[];
  flaggedAt: string | null;
}
interface OverLimit {
  id: string;
  amountPaise: string;
  status: string;
  expiresAt: string | null;
}
interface Detail {
  account: Account;
  entries: Entry[];
  payments: Payment[];
  overLimits: OverLimit[];
}
interface Placed {
  checkout: { id: string; payWith: string; orders: { id: string }[]; totals: { payPaise: string } };
  payment: Record<string, unknown>;
}

/** The design firm verified by Ops, as a trade account. */
async function verifiedFirm() {
  await owner().PUT('/v1/orgs/{orgId}/network', {
    params: { path: { orgId: ORG_T } },
    body: DESIGN_FIRM as never,
  });
  await owner().POST('/v1/orgs/{orgId}/network/submit', { params: { path: { orgId: ORG_T } } });
  const approved = await h.client('staff-ops').POST('/admin/network/parties/{orgId}/decision', {
    params: { path: { orgId: ORG_T } },
    body: { decision: 'approve', note: 'GST and PAN checked.' },
  });
  expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
}

const switchOn = () => setting('commerce.supplier_credit.enabled', true);
const offer = () =>
  call<{ offered: boolean }>(supplier(), 'PUT', '/v1/orgs/{orgId}/credit-offer', {
    params: { path: { orgId: SELLER } },
    body: { offered: true },
  });
const putAccount = (body: Record<string, unknown>, who: Client = supplier()) =>
  call<Account>(who, 'PUT', '/v1/orgs/{orgId}/credit-accounts/{buyerOrgId}', {
    params: { path: { orgId: SELLER, buyerOrgId: ORG_T } },
    body,
  });
const acceptTerms = (accountId: string) =>
  call<Account>(owner(), 'POST', '/v1/orgs/{orgId}/supplier-credit/{accountId}/accept', {
    params: { path: { orgId: ORG_T, accountId } },
  });
const sellerDetail = (accountId: string, who: Client = supplier(), orgId = SELLER) =>
  call<Detail>(who, 'GET', '/v1/orgs/{orgId}/credit-accounts/{accountId}', {
    params: { path: { orgId, accountId } },
  });
const buyerDetail = (accountId: string) =>
  call<Detail>(owner(), 'GET', '/v1/orgs/{orgId}/supplier-credit/{accountId}', {
    params: { path: { orgId: ORG_T, accountId } },
  });

/** A switched-on supplier with an accepted account for the verified firm. */
async function readyAccount(limitPaise = '5000000', accepted = true): Promise<Account> {
  await verifiedFirm();
  await switchOn();
  expect((await offer()).response.status).toBe(200);
  const put = await putAccount({ limitPaise, termsDays: 30 });
  expect(put.response.status, JSON.stringify(put.error)).toBe(200);
  if (accepted) {
    const done = await acceptTerms(put.data!.id);
    expect(done.data?.accepted, JSON.stringify(done.error)).toBe(true);
  }
  return put.data!;
}

/** Boxes of the anchor seller's tiles in the cart, bought for the firm. */
async function tilesInCart(boxes = 10) {
  const set = await m.market();
  await m.addToCart(set.tiles, boxes, set.tileOffer);
  const chosen = await owner().PUT('/v1/cart/buyer', { body: { orgId: ORG_T } });
  expect(chosen.response.status, JSON.stringify(chosen.error)).toBe(200);
  return set;
}
const refill = async (set: { tiles: string; tileOffer: string }, boxes = 10) =>
  m.addToCart(set.tiles, boxes, set.tileOffer);

const payOnCredit = (extra: Record<string, unknown> = {}, who: Client = owner()) =>
  call<Placed>(who, 'POST', '/v1/checkouts', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: { addressId: SITE, contact: CONTACT, payWith: 'supplier_credit', ...extra },
  });
const placed = async (extra: Record<string, unknown> = {}) => {
  const res = await payOnCredit(extra);
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!;
};

const entryRows = () =>
  db()
    .select()
    .from(commerceSupplierCreditEntries)
    .orderBy(asc(commerceSupplierCreditEntries.createdAt));
const credit = () => m.commerce().supplierCredit;
const today = () => istDate(h.clock.now());
const reminders = async () =>
  (
    await db()
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.type, 'commerce.supplier_credit.reminder.v1'))
  ).map((e) => (e.envelope as { data: Record<string, unknown> }).data);

/** Delivered in full on this day: what Commerce's delivery hook reads (D8), and the sweep stamps. */
async function deliveredOn(orderId: string, at: string) {
  await db()
    .update(materialsOrders)
    .set({ deliveredAt: new Date(at) })
    .where(eq(materialsOrders.id, orderId));
  await credit().sweep();
}

const pay = (
  accountId: string,
  body: Record<string, unknown>,
  key = randomUUID(),
  who: Client = supplier(),
) =>
  call<Payment>(who, 'POST', '/v1/orgs/{orgId}/credit-accounts/{accountId}/payments', {
    params: { path: { orgId: SELLER, accountId }, header: { 'idempotency-key': key } },
    body: { receivedOn: today(), method: 'bank_transfer', ...body },
  });

describe('what credit may not carry (D5): each refusal holds nothing', () => {
  it('refuses a switch off, a supplier not opted in, no account, terms not accepted and what it cannot pay for', async () => {
    await verifiedFirm();
    const set = await tilesInCart();
    const refused = async (
      status: number,
      errorCode: string,
      extra: Record<string, unknown> = {},
    ) => {
      const res = await payOnCredit(extra);
      expect(res.response.status, JSON.stringify(res.error)).toBe(status);
      expect(code(res)).toBe(errorCode);
      return res;
    };
    await refused(422, 'SUPPLIER_CREDIT_UNAVAILABLE');
    await switchOn();
    await refused(422, 'SUPPLIER_CREDIT_UNAVAILABLE');
    expect((await offer()).response.status).toBe(200);
    await refused(422, 'SUPPLIER_CREDIT_UNAVAILABLE');

    const account = await putAccount({ limitPaise: '1000000', termsDays: 30 });
    expect(account.response.status, JSON.stringify(account.error)).toBe(200);
    const terms = await refused(409, 'SUPPLIER_CREDIT_TERMS');
    expect(details(terms)).toMatchObject({ limitPaise: '1000000', termsDays: 30 });
    await acceptTerms(account.data!.id);

    const over = await refused(409, 'SUPPLIER_CREDIT_OVER_LIMIT');
    expect(details(over)).toMatchObject({ availablePaise: '1000000', mayAsk: true });
    expect(BigInt(String(details(over).shortPaise))).toBeGreaterThan(0n);

    const emi = await refused(422, 'SUPPLIER_CREDIT_NOT_WITH', {
      emiPlan: { issuer: 'HDFC', tenureMonths: 6 },
    });
    expect(details(emi)).toEqual({ remove: 'emi' });
    const deposit = await refused(422, 'SUPPLIER_CREDIT_NOT_WITH', { deposit: {} });
    expect(details(deposit)).toEqual({ remove: 'deposit' });

    // A cart of two suppliers' goods is not one supplier's.
    await m.addToCart(set.adhesive, 5, set.adhesiveOffer);
    await refused(422, 'SUPPLIER_CREDIT_ONE_SUPPLIER');

    expect(h.checkoutPayments.opened.size).toBe(0);
    expect(await db().select().from(commerceCheckouts)).toHaveLength(0);
    expect(await db().select().from(commerceSupplierCreditEntries)).toHaveLength(0);
    const held = await db()
      .select()
      .from(commerceStockReservations)
      .where(eq(commerceStockReservations.status, 'held'));
    expect(held).toHaveLength(0);
  });

  it('asks the cart whether credit may be offered, and why not', async () => {
    await verifiedFirm();
    await tilesInCart();
    const status = async () =>
      (
        await call<{ status: string; availablePaise: string | null; mayAsk: boolean }>(
          owner(),
          'GET',
          '/v1/cart/supplier-credit',
        )
      ).data!;
    expect((await status()).status).toBe('off');
    await switchOn();
    expect((await status()).status).toBe('no_account');
    await offer();
    const account = await putAccount({ limitPaise: '5000000', termsDays: 30 });
    expect(await status()).toMatchObject({
      status: 'terms',
      availablePaise: '5000000',
      mayAsk: true,
    });
    await acceptTerms(account.data!.id);
    expect((await status()).status).toBe('ready');
  });
});

describe('an order on credit (D4, D6, SC1, SC4)', () => {
  it('is paid at once with no money behind it and counted against the limit', async () => {
    const account = await readyAccount();
    await tilesInCart();
    const order = await placed();
    expect(order.checkout.payWith).toBe('supplier_credit');
    expect(order.payment).toMatchObject({ kind: 'supplier_credit' });
    // One intent opened as credit and settled; nothing for the buyer to pay.
    expect(h.checkoutPayments.onCredit.size).toBe(1);
    const row = await m.order(order.checkout.orders[0]!.id);
    expect(row.status).toBe('paid');

    const [entry] = await entryRows();
    const amount = row.amountPaise + row.freightPaise + row.freightGstPaise;
    expect(entry).toMatchObject({
      orderId: row.id,
      holdId: row.holdId,
      amountPaise: amount,
      reversedPaise: 0n,
      paidPaise: 0n,
      status: 'open',
      deliveredOn: null,
      dueOn: null,
    });
    const view = await buyerDetail(account.id);
    expect(view.data?.account).toMatchObject({
      exposurePaise: String(amount),
      availablePaise: String(5_000_000n - amount),
      blocked: false,
    });
    expect(view.data?.entries[0]).toMatchObject({
      status: 'open',
      standing: 'not_due',
      owedPaise: String(amount),
    });
    // The supplier sees the same account; the buyer’s own lender line is never read (SC4).
    expect((await sellerDetail(account.id)).data?.account.exposurePaise).toBe(String(amount));
  });

  it('is never taken twice over by two checkouts at once on an account that covers one (SC2)', async () => {
    const account = await readyAccount('3000000');
    await tilesInCart();
    const [first, second] = await Promise.all([payOnCredit(), payOnCredit()]);
    const outcomes = [first, second].map((r) => r.response.status).sort();
    expect(outcomes, JSON.stringify([first.error, second.error])).toEqual([201, 409]);
    const refused = first.response.status === 409 ? first : second;
    expect(code(refused)).toBe('SUPPLIER_CREDIT_OVER_LIMIT');
    expect(await entryRows()).toHaveLength(1);
    const view = await buyerDetail(account.id);
    expect(BigInt(view.data!.account.exposurePaise)).toBeLessThanOrEqual(3_000_000n);
    // The refused one let its stock go.
    const held = await db()
      .select()
      .from(commerceStockReservations)
      .where(eq(commerceStockReservations.status, 'held'));
    expect(held.length).toBeLessThanOrEqual(1);
  });

  it('falls due its terms after the day it was delivered in full (D8)', async () => {
    const account = await readyAccount();
    await tilesInCart();
    const order = await placed();
    await deliveredOn(order.checkout.orders[0]!.id, '2026-10-20T08:00:00.000Z');
    const [entry] = await entryRows();
    expect(entry).toMatchObject({ deliveredOn: '2026-10-20', dueOn: '2026-11-19' });
    const view = await buyerDetail(account.id);
    expect(view.data?.entries[0]).toMatchObject({ dueOn: '2026-11-19', standing: 'not_due' });
  });

  it('shows in the payment views as owed to the supplier, with its due day (TD-12)', async () => {
    const account = await readyAccount();
    await tilesInCart();
    const order = await placed();
    const orderId = order.checkout.orders[0]!.id;
    await deliveredOn(orderId, '2026-10-20T08:00:00.000Z');
    // The fake's hold views on (h.reset() turns them off again).
    h.milestonePayments.viewsOn = true;
    const [entry] = await entryRows();
    const expected = {
      accountId: account.id,
      amountPaise: String(entry!.amountPaise),
      paidPaise: '0',
      owedPaise: String(entry!.amountPaise),
      dueOn: '2026-11-19',
    };
    const buyer = await call<{ method: string; supplierCredit: unknown }>(
      owner(),
      'GET',
      '/v1/checkouts/{id}/orders/{orderId}/payment',
      { params: { path: { id: order.checkout.id, orderId } } },
    );
    expect(buyer.response.status, JSON.stringify(buyer.error)).toBe(200);
    expect(buyer.data?.method).toBe('supplier_credit');
    expect(buyer.data?.supplierCredit).toMatchObject(expected);
    const seller = await call<{ supplierCredit: unknown }>(
      supplier(),
      'GET',
      '/v1/orgs/{orgId}/seller-orders/{id}/payout',
      { params: { path: { orgId: SELLER, id: orderId } } },
    );
    expect(seller.response.status, JSON.stringify(seller.error)).toBe(200);
    expect(seller.data?.supplierCredit).toMatchObject(expected);
    const ops = await call<{ buyer: { supplierCredit: unknown } }>(
      h.client('staff-admin'),
      'GET',
      '/admin/seller-orders/{id}/payments',
      { params: { path: { id: orderId } } },
    );
    expect(ops.data?.buyer.supplierCredit, JSON.stringify(ops.error)).toMatchObject(expected);
  });
});

describe('the supplier’s payments (D10)', () => {
  /** Two orders on credit, delivered a week apart; their amounts. */
  async function twoOrders() {
    const account = await readyAccount('50000000');
    const set = await tilesInCart(10);
    const a = await placed();
    await refill(set, 5);
    const b = await placed();
    const [first, second] = [a, b].map((p) => p.checkout.orders[0]!.id);
    await deliveredOn(second!, '2026-10-22T08:00:00.000Z');
    await deliveredOn(first!, '2026-10-15T08:00:00.000Z');
    const [one, two] = await entryRows();
    const owedOf = (id: string) => (id === one!.id ? one!.amountPaise : two!.amountPaise);
    const byOrder = (orderId: string) => [one!, two!].find((e) => e.orderId === orderId)!;
    return { account, set, first: byOrder(first!), second: byOrder(second!), owedOf };
  }

  it('allocates oldest due first, keeps what no order takes, replays by its key and refuses another request under it', async () => {
    const { account, first, second } = await twoOrders();
    const half = first.amountPaise / 2n;
    const key = randomUUID();
    const one = await pay(account.id, { amountPaise: String(half) }, key);
    expect(one.response.status, JSON.stringify(one.error)).toBe(201);
    expect(one.data).toMatchObject({
      allocations: [{ entryId: first.id, paise: String(half) }],
      unallocatedPaise: '0',
    });
    const replay = await pay(account.id, { amountPaise: String(half) }, key);
    expect(replay.data?.id).toBe(one.data?.id);
    const mismatch = await pay(account.id, { amountPaise: String(half + 1n) }, key);
    expect(mismatch.response.status).toBe(409);
    expect(code(mismatch)).toBe('IDEMPOTENCY_MISMATCH');
    expect(await db().select().from(commerceSupplierCreditPayments)).toHaveLength(1);

    // The rest of the first, all of the second, and ₹100 over.
    const rest = first.amountPaise - half + second.amountPaise + 10_000n;
    const big = await pay(account.id, { amountPaise: String(rest) });
    expect(big.data?.allocations).toEqual([
      { entryId: first.id, paise: String(first.amountPaise - half) },
      { entryId: second.id, paise: String(second.amountPaise) },
    ]);
    expect(big.data?.unallocatedPaise).toBe('10000');
    const view = await sellerDetail(account.id);
    expect(view.data?.account).toMatchObject({ exposurePaise: '0', unallocatedPaise: '10000' });
    expect(view.data?.entries.map((e) => e.status)).toEqual(['paid', 'paid']);
  });

  it('applies what it is told to, and refuses names it cannot', async () => {
    const { account, first, second } = await twoOrders();
    const tooMuch = await pay(account.id, {
      amountPaise: String(second.amountPaise),
      allocateTo: [{ entryId: second.id, paise: String(second.amountPaise + 1n) }],
    });
    expect(tooMuch.response.status).toBe(422);
    expect(code(tooMuch)).toBe('SUPPLIER_CREDIT_ALLOCATION');
    const named = await pay(account.id, {
      amountPaise: '50000',
      allocateTo: [{ entryId: second.id, paise: '30000' }],
    });
    expect(named.data).toMatchObject({
      allocations: [{ entryId: second.id, paise: '30000' }],
      unallocatedPaise: '20000',
    });
    const view = await sellerDetail(account.id);
    expect(view.data?.entries.find((e) => e.id === first.id)?.paidPaise).toBe('0');
    expect(view.data?.entries.find((e) => e.id === second.id)?.paidPaise).toBe('30000');
  });

  it('reverses a payment with its allocations, never editing it, and lets the buyer flag one that is not theirs', async () => {
    const { account, first, second } = await twoOrders();
    const paid = await pay(account.id, {
      amountPaise: String(first.amountPaise + second.amountPaise + 7_000n),
    });
    expect(paid.data?.unallocatedPaise).toBe('7000');
    const reverse = () =>
      call<Payment>(
        clerk(),
        'POST',
        '/v1/orgs/{orgId}/credit-accounts/{accountId}/payments/{paymentId}/reverse',
        {
          params: { path: { orgId: SELLER, accountId: account.id, paymentId: paid.data!.id } },
          body: { reason: 'Recorded against the wrong account' },
        },
      );
    const reversed = await reverse();
    expect(reversed.response.status, JSON.stringify(reversed.error)).toBe(200);
    expect(reversed.data?.status).toBe('reversed');
    expect((await reverse()).data?.status).toBe('reversed');
    const view = await sellerDetail(account.id);
    expect(view.data?.account).toMatchObject({ unallocatedPaise: '0' });
    expect(view.data?.entries.map((e) => [e.paidPaise, e.status])).toEqual([
      ['0', 'open'],
      ['0', 'open'],
    ]);

    const flagged = await call<Payment>(
      owner(),
      'POST',
      '/v1/orgs/{orgId}/supplier-credit/{accountId}/payments/{paymentId}/flag',
      {
        params: { path: { orgId: ORG_T, accountId: account.id, paymentId: paid.data!.id } },
        body: { note: 'This is not ours' },
      },
    );
    expect(flagged.response.status, JSON.stringify(flagged.error)).toBe(200);
    expect(flagged.data?.flaggedAt).not.toBeNull();
    // Nothing changed by itself.
    expect((await buyerDetail(account.id)).data?.payments[0]?.status).toBe('reversed');
  });

  it('takes unallocated money into the next order placed, once recorded', async () => {
    const { account, set, first, second } = await twoOrders();
    await pay(account.id, { amountPaise: String(first.amountPaise + second.amountPaise) });
    const extra = await pay(account.id, { amountPaise: '40000' });
    expect(extra.data?.unallocatedPaise).toBe('40000');
    await refill(set, 5);
    const third = await placed();
    const row = await m.order(third.checkout.orders[0]!.id);
    const [entry] = (await entryRows()).filter((e) => e.orderId === row.id);
    expect(entry?.paidPaise).toBe(40_000n);
    expect((await sellerDetail(account.id)).data?.account.unallocatedPaise).toBe('0');
  });

  it('is the supplier’s alone: another supplier’s read of the account answers 404 (SC7)', async () => {
    const account = await readyAccount();
    const other = await sellerDetail(account.id, h.client('seller-two-books'), SELLER_TWO);
    expect(other.response.status).toBe(404);
    // And the buyer’s own side of someone else's account id is absent too.
    const mine = await call<Detail>(
      owner(),
      'GET',
      '/v1/orgs/{orgId}/supplier-credit/{accountId}',
      {
        params: { path: { orgId: ORG_T, accountId: 'cca_01M4T000000000000000000ZZZ' } },
      },
    );
    expect(mine.response.status).toBe(404);
  });
});

describe('over the limit (D7, SC5)', () => {
  const ask = (accountId: string, amountPaise: string) =>
    call<OverLimit>(owner(), 'POST', '/v1/orgs/{orgId}/supplier-credit/{accountId}/over-limit', {
      params: { path: { orgId: ORG_T, accountId } },
      body: { amountPaise, note: 'The slab is poured on Friday.' },
    });
  const decide = (accountId: string, id: string, approve: boolean, who: Client = supplier()) =>
    call<OverLimit>(
      who,
      'POST',
      '/v1/orgs/{orgId}/credit-accounts/{accountId}/over-limit/{id}/decide',
      {
        params: { path: { orgId: SELLER, accountId, id } },
        body: { approve, reason: 'Known contractor' },
      },
    );

  /** The account at ₹10,000 and a cart over it: what to ask for. */
  async function overTheLimit() {
    const account = await readyAccount('1000000');
    const set = await tilesInCart();
    const refused = await payOnCredit();
    expect(code(refused)).toBe('SUPPLIER_CREDIT_OVER_LIMIT');
    const amount =
      BigInt(String(details(refused).availablePaise)) + BigInt(String(details(refused).shortPaise));
    return { account, set, amount };
  }

  it('is decided only by the member the supplier’s setting names, and lets one checkout through once', async () => {
    const { account, set, amount } = await overTheLimit();
    // What fits needs no approval.
    expect(code(await ask(account.id, '1000'))).toBe('SUPPLIER_CREDIT_NOT_OVER');
    const asked = await ask(account.id, String(amount));
    expect(asked.response.status, JSON.stringify(asked.error)).toBe(201);
    expect(asked.data?.status).toBe('asked');

    const notYours = await decide(account.id, asked.data!.id, true, clerk());
    expect(notYours.response.status).toBe(403);
    expect(code(notYours)).toBe('SUPPLIER_CREDIT_DECIDER');
    // Until it is decided, it lets nothing through.
    expect(code(await payOnCredit({ overLimitId: asked.data!.id }))).toBe(
      'SUPPLIER_CREDIT_APPROVAL',
    );

    const approved = await decide(account.id, asked.data!.id, true);
    expect(approved.data?.status).toBe('approved');
    expect(new Date(approved.data!.expiresAt!).getTime() - h.clock.now().getTime()).toBe(72 * HOUR);
    const placedOver = await payOnCredit({ overLimitId: asked.data!.id });
    expect(placedOver.response.status, JSON.stringify(placedOver.error)).toBe(201);
    const [entry] = await entryRows();
    expect(entry?.overLimitId).toBe(asked.data!.id);
    expect((await db().select().from(commerceSupplierCreditOverLimits))[0]?.status).toBe('used');

    // The limit did not change, and the approval is used up.
    await refill(set);
    expect(code(await payOnCredit({ overLimitId: asked.data!.id }))).toBe(
      'SUPPLIER_CREDIT_APPROVAL',
    );
    expect((await sellerDetail(account.id)).data?.account.limitPaise).toBe('1000000');
  });

  it('lapses after its hours, for an amount above what was approved, and when refused', async () => {
    const { account, amount } = await overTheLimit();
    const lower = await ask(account.id, String(amount - 1n));
    await decide(account.id, lower.data!.id, true);
    expect(code(await payOnCredit({ overLimitId: lower.data!.id }))).toBe(
      'SUPPLIER_CREDIT_APPROVAL',
    );

    const stale = await ask(account.id, String(amount));
    await decide(account.id, stale.data!.id, true);
    h.clock.advance(73 * HOUR);
    expect(code(await payOnCredit({ overLimitId: stale.data!.id }))).toBe(
      'SUPPLIER_CREDIT_APPROVAL',
    );
    expect(
      (await buyerDetail(account.id)).data?.overLimits.some(
        (o) => o.id === stale.data!.id && o.status === 'expired',
      ),
    ).toBe(true);

    const nope = await ask(account.id, String(amount));
    expect((await decide(account.id, nope.data!.id, false)).data?.status).toBe('refused');
    expect(code(await payOnCredit({ overLimitId: nope.data!.id }))).toBe(
      'SUPPLIER_CREDIT_APPROVAL',
    );
  });

  it('is not asked at all where the supplier’s setting names nobody', async () => {
    const { account } = await overTheLimit();
    await setting('commerce.supplier_credit.over_limit_approver', 'nobody', `party:${SELLER}`);
    const res = await ask(account.id, '2000000');
    expect(res.response.status).toBe(409);
    expect(code(res)).toBe('SUPPLIER_CREDIT_NO_APPROVER');
    const refused = await payOnCredit();
    expect(details(refused)).toMatchObject({ mayAsk: false });
  });

  it('lets the money-managing member decide when the setting says so', async () => {
    const { account, amount } = await overTheLimit();
    await setting('commerce.supplier_credit.over_limit_approver', 'money', `party:${SELLER}`);
    const asked = await ask(account.id, String(amount));
    expect((await decide(account.id, asked.data!.id, true, clerk())).data?.status).toBe('approved');
  });
});

describe('what refunds give back (D12, SC3)', () => {
  const refunded = (holdId: string, orderId: string, refundId: string, amountPaise: bigint) =>
    m.paymentEvent('payments.hold.refunded.v1', {
      holdId,
      refundId,
      purposeRef: orderId,
      customerRef: 'usr_01M4T0000000000000000HOUSE',
      amountPaise: String(amountPaise),
      holdStatus: 'held',
    });

  it('takes each refund off what is owed once by its id, and an excess becomes the account’s credit', async () => {
    const account = await readyAccount();
    await tilesInCart();
    const order = await placed();
    const row = await m.order(order.checkout.orders[0]!.id);
    const amount = row.amountPaise + row.freightPaise + row.freightGstPaise;
    const quarter = amount / 4n;

    await refunded(row.holdId, row.id, 'rf_one', quarter);
    await refunded(row.holdId, row.id, 'rf_one', quarter);
    let [entry] = await entryRows();
    expect(entry).toMatchObject({ reversedPaise: quarter, status: 'open' });
    expect((await buyerDetail(account.id)).data?.account.exposurePaise).toBe(
      String(amount - quarter),
    );

    // The supplier recorded the whole of what is left; a later refund returns part of it.
    const rest = amount - quarter;
    await pay(account.id, { amountPaise: String(rest) });
    await refunded(row.holdId, row.id, 'rf_two', quarter);
    [entry] = await entryRows();
    expect(entry).toMatchObject({
      reversedPaise: 2n * quarter,
      paidPaise: amount - 2n * quarter,
      status: 'paid',
    });
    expect((await sellerDetail(account.id)).data?.account.unallocatedPaise).toBe(String(quarter));

    // A refund past what is left stops at the order's amount.
    await refunded(row.holdId, row.id, 'rf_all', amount);
    [entry] = await entryRows();
    expect(entry).toMatchObject({ reversedPaise: amount, status: 'reversed' });
    expect((await buyerDetail(account.id)).data?.account.exposurePaise).toBe('0');
  });

  it('gives a lapsed credit checkout’s exposure back, and its approval', async () => {
    const account = await readyAccount();
    await tilesInCart();
    // Payments does not answer after the checkout commits: the order waits unpaid for its window.
    const real = h.checkoutPayments.settleSupplierCredit;
    h.checkoutPayments.settleSupplierCredit = async () => {
      throw new Error('Payments is down.');
    };
    let order: Placed;
    try {
      order = await placed();
    } finally {
      h.checkoutPayments.settleSupplierCredit = real;
    }
    const row = await m.order(order.checkout.orders[0]!.id);
    expect(row.status).toBe('pending_payment');
    expect((await buyerDetail(account.id)).data?.account.exposurePaise).not.toBe('0');
    // Payments' event for a window that closed unpaid.
    await m.paymentEvent('payments.intent.expired.v1', {
      intentId: row.intentId,
      holdId: row.holdId,
      purposeRef: row.id,
    });
    const [entry] = await entryRows();
    expect(entry).toMatchObject({ reversedPaise: entry!.amountPaise, status: 'reversed' });
    expect((await buyerDetail(account.id)).data?.account.exposurePaise).toBe('0');
  });
});

describe('overdue blocks new credit, a dispute lifts it, a payment clears it (D9, D11)', () => {
  it('blocks the day after the due day, and not while the order is disputed', async () => {
    const account = await readyAccount();
    const set = await tilesInCart();
    const order = await placed();
    const orderId = order.checkout.orders[0]!.id;
    await deliveredOn(orderId, '2026-10-14T08:00:00.000Z');
    const [entry] = await entryRows();
    expect(entry?.dueOn).toBe('2026-11-13');

    h.clock.set(new Date('2026-11-14T05:00:00.000Z'));
    await refill(set, 5);
    const blocked = await payOnCredit();
    expect(blocked.response.status).toBe(409);
    expect(code(blocked)).toBe('SUPPLIER_CREDIT_OVERDUE');
    const view = await buyerDetail(account.id);
    expect(view.data?.account).toMatchObject({ blocked: true });
    expect(view.data?.entries[0]?.standing).toBe('overdue');

    // Receiving's dispute: not due, not overdue, and no longer blocking once Payments says so.
    h.milestonePayments.viewsOn = true;
    await h.milestonePayments.dispute(entry!.holdId, 'rcv_1');
    const disputed = await payOnCredit();
    expect(disputed.response.status, JSON.stringify(disputed.error)).toBe(201);
    expect(
      (await buyerDetail(account.id)).data?.entries.find((e) => e.id === entry!.id)?.standing,
    ).toBe('disputed');
    // The fake keeps its disputes between tests: this one is cleared.
    await h.milestonePayments.clearDispute(entry!.holdId, 'rcv_1');
  });

  it('is cleared by paying what is overdue', async () => {
    const account = await readyAccount();
    const set = await tilesInCart();
    const order = await placed();
    await deliveredOn(order.checkout.orders[0]!.id, '2026-10-14T08:00:00.000Z');
    h.clock.set(new Date('2026-11-14T05:00:00.000Z'));
    await refill(set, 5);
    expect(code(await payOnCredit())).toBe('SUPPLIER_CREDIT_OVERDUE');
    const [entry] = await entryRows();
    await pay(account.id, { amountPaise: String(entry!.amountPaise) });
    expect((await payOnCredit()).response.status).toBe(201);
  });

  it('may be set to wait longer, or switched off, by the supplier', async () => {
    await readyAccount();
    const set = await tilesInCart();
    const order = await placed();
    await deliveredOn(order.checkout.orders[0]!.id, '2026-10-14T08:00:00.000Z');
    h.clock.set(new Date('2026-11-18T05:00:00.000Z'));
    await setting('commerce.supplier_credit.block_when_overdue_days', 7, `party:${SELLER}`);
    await refill(set, 5);
    expect((await payOnCredit()).response.status).toBe(201);
    await setting('commerce.supplier_credit.block_when_overdue', false, `party:${SELLER}`);
    await refill(set, 5);
    expect((await payOnCredit()).response.status).toBe(201);
  });
});

describe('reminders (D13, SC6)', () => {
  /** An order on credit delivered on 20 October: due on 19 November. */
  async function dueOrder() {
    const account = await readyAccount();
    await tilesInCart();
    const order = await placed();
    await deliveredOn(order.checkout.orders[0]!.id, '2026-10-20T08:00:00.000Z');
    h.milestonePayments.viewsOn = true;
    const [entry] = await entryRows();
    return { account, entry: entry! };
  }
  const at = (iso: string) => h.clock.set(new Date(iso));

  it('sends each offset once with what is owed then, and says when it is overdue', async () => {
    const { entry } = await dueOrder();
    at('2026-11-15T05:00:00.000Z');
    await credit().sweep();
    expect(await reminders()).toEqual([]);

    at('2026-11-16T05:00:00.000Z');
    await credit().sweep();
    await credit().sweep();
    expect(await reminders()).toMatchObject([
      {
        entryId: entry.id,
        offsetDays: -3,
        overdue: false,
        owedPaise: String(entry.amountPaise),
        dueOn: '2026-11-19',
      },
    ]);

    at('2026-11-19T05:00:00.000Z');
    await credit().sweep();
    at('2026-11-22T05:00:00.000Z');
    await credit().sweep();
    expect((await reminders()).map((r) => [r.offsetDays, r.overdue])).toEqual([
      [-3, false],
      [0, false],
      [3, true],
    ]);
  });

  it('sends none while the order is disputed, and the latest owed when the dispute clears', async () => {
    const { entry } = await dueOrder();
    await h.milestonePayments.dispute(entry.holdId, 'rcv_1');
    at('2026-11-22T05:00:00.000Z');
    await credit().sweep();
    expect(await reminders()).toEqual([]);
    expect((await entryRows())[0]?.disputed).toBe(true);

    await h.milestonePayments.clearDispute(entry.holdId, 'rcv_1');
    await credit().sweep();
    expect((await reminders()).map((r) => r.offsetDays)).toEqual([3]);
    expect((await entryRows())[0]?.disputed).toBe(false);
  });

  it('sends none for an order paid in full, and states what is left of a part-paid one', async () => {
    const { account, entry } = await dueOrder();
    await pay(account.id, { amountPaise: '10000' });
    at('2026-11-16T05:00:00.000Z');
    await credit().sweep();
    expect((await reminders())[0]?.owedPaise).toBe(String(entry.amountPaise - 10_000n));

    await pay(account.id, { amountPaise: String(entry.amountPaise - 10_000n) });
    at('2026-11-19T05:00:00.000Z');
    await credit().sweep();
    expect(await reminders()).toHaveLength(1);
  });

  it('follows the supplier’s own days, or none', async () => {
    const { entry } = await dueOrder();
    await setting('commerce.supplier_credit.reminder_offsets_days', [-1], `party:${SELLER}`);
    at('2026-11-16T05:00:00.000Z');
    await credit().sweep();
    expect(await reminders()).toEqual([]);
    at('2026-11-18T05:00:00.000Z');
    await credit().sweep();
    expect((await reminders()).map((r) => [r.entryId, r.offsetDays])).toEqual([[entry.id, -1]]);
    await setting('commerce.supplier_credit.reminders_enabled', false, `party:${SELLER}`);
    at('2026-11-30T05:00:00.000Z');
    await credit().sweep();
    expect(await reminders()).toHaveLength(1);
  });
});

describe('the account itself (D2, D3, D15)', () => {
  it('opens only for a verified business, within the most an account may be given', async () => {
    await switchOn();
    await offer();
    const unverified = await putAccount({ limitPaise: '1000000' });
    expect(unverified.response.status).toBe(422);
    expect(code(unverified)).toBe('SUPPLIER_CREDIT_BUYER_UNVERIFIED');
    await verifiedFirm();
    const tooMuch = await putAccount({ limitPaise: '500000001' });
    expect(tooMuch.response.status).toBe(422);
    expect(code(tooMuch)).toBe('SUPPLIER_CREDIT_LIMIT');
    expect((await putAccount({ limitPaise: '500000000' })).response.status).toBe(200);
  });

  it('asks the buyer to accept again when the limit or days change (Q7)', async () => {
    const account = await readyAccount();
    const changed = await putAccount({ termsDays: 45 });
    expect(changed.data).toMatchObject({ termsDays: 45, accepted: false });
    expect((await acceptTerms(account.id)).data?.accepted).toBe(true);
    // A change that is not to the terms (a pause) needs no new acceptance.
    const paused = await putAccount({ status: 'paused', pausedReason: 'Review of the account' });
    expect(paused.data).toMatchObject({ status: 'paused', accepted: true });
    await tilesInCart();
    expect(code(await payOnCredit())).toBe('SUPPLIER_CREDIT_UNAVAILABLE');
  });

  it('is paused by Ops with a reason, who cannot change a limit', async () => {
    const account = await readyAccount();
    const ops = m.admin();
    const view = await call<Detail>(ops, 'GET', '/admin/supplier-credit/{accountId}', {
      params: { path: { accountId: account.id } },
    });
    expect(view.data?.account.id).toBe(account.id);
    const paused = await call<Account>(ops, 'POST', '/admin/supplier-credit/{accountId}/pause', {
      params: { path: { accountId: account.id } },
      body: { reason: 'Disputed by the buyer' },
    });
    expect(paused.data?.status).toBe('paused');
    // The supplier cannot lift what Ops paused; Ops resume it.
    const lifted = await putAccount({ status: 'active' });
    expect(lifted.response.status).toBe(409);
    expect(code(lifted)).toBe('SUPPLIER_CREDIT_OPS_HOLD');
    const resumed = await call<Account>(ops, 'POST', '/admin/supplier-credit/{accountId}/resume', {
      params: { path: { accountId: account.id } },
    });
    expect(resumed.data?.status).toBe('active');
  });

  it('is switched off for a supplier that has not opted in, and by the feature switch', async () => {
    await verifiedFirm();
    const early = await putAccount({ limitPaise: '1000000' });
    expect(code(early)).toBe('SUPPLIER_CREDIT_UNAVAILABLE');
    await switchOn();
    expect(code(await putAccount({ limitPaise: '1000000' }))).toBe('SUPPLIER_CREDIT_UNAVAILABLE');
  });
});
