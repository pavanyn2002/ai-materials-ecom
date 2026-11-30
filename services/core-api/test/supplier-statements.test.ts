// Supplier statements, performance and distribution over the harness (docs/design/
// supplier-statements.md; plan TD-18): an order posted as it is paid, refunded in part,
// released and paid out, the statement reconciling at each step and from month to month; posting
// twice adding nothing and entries refusing change; by origin; a release whose payouts do not add
// up listed as a break; what a supplier owes back shown and not deducted; the figures with their
// evidence; a correction asked, limited and decided once; a buying business's view of its own
// orders and its switch; distribution adding up to seller analytics. Other suppliers, members
// without the permission and the switches are refused throughout.
import { randomUUID } from 'node:crypto';
import { newId } from '@platform/kernel';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLog,
  commerceCartBuyers,
  commercePayoutRecoveries,
  commercePerformanceCorrections,
  commercePriceItems,
  commerceReturns,
  commerceSupplierAccountEntries,
  commerceSupplierAccountOrders,
  configValues,
  materialsOrders,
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
  await h.service.db.delete(commerceCartBuyers);
  m.reset();
  h.milestonePayments.viewsOn = true;
});

type Client = ReturnType<Harness['client']>;
type Res<T> = { response: Response; error?: unknown; data?: T };
type Totals = Record<
  'sale' | 'refund' | 'freight' | 'commission' | 'tds' | 'tcs' | 'withholding' | 'payout',
  string
>;
interface Statement {
  from: string;
  to: string;
  openingPaise: string;
  totals: Totals;
  closingPaise: string;
  closing: { heldPaise: string; awaitingPayoutPaise: string; unexplainedPaise: string };
  owedBack: { openingPaise: string; raisedPaise: string; closingPaise: string; deducted: boolean };
  netPositionPaise: string;
  byOrigin: { locationId: string | null; name: string | null; closingPaise: string }[];
  lines: { orderId: string; kind: string; amountPaise: string; ref: string }[];
  linesOmitted: number;
  breaks: { kind: string; orderId: string; amountPaise: string | null; code: string | null }[];
  asOf: string | null;
  unposted: number;
}
interface Metric {
  key: string;
  value: number | null;
  numerator: number;
  denominator: number;
  sample: number;
  insufficient: boolean;
  exclusions: { reason: string; orders: number }[];
  disputed: number;
}
interface Performance {
  orders: number;
  minSample: number;
  window: { from: string; to: string; days: number };
  metrics: Metric[];
  corrections?: { id: string; status: string }[];
}
interface Correction {
  id: string;
  status: string;
  metric: string;
  orderId: string;
}

const db = () => h.service.db;
const books = () => h.client('seller-books');
const owner = () => h.client('seller-owner');
const sellerMember = () => h.client('seller-member');
const manager = () => h.client('staff-commerce-manager');
const reader = () => h.client('staff-claims-second');
const firm = () => h.client('trade-owner');
const firmMember = () => h.client('trade-member');
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;

/** Any route by its template (new routes before the contracts are regenerated). */
const call = <T>(
  who: Client,
  method: 'GET' | 'POST',
  path: string,
  pathParams: Record<string, string>,
  rest: { query?: Record<string, string>; body?: unknown } = {},
) =>
  (who[method] as (p: string, o: unknown) => Promise<Res<T>>).call(who, path, {
    params: { path: pathParams, ...(rest.query ? { query: rest.query } : {}) },
    ...(rest.body !== undefined ? { body: rest.body } : {}),
  });

const statement = (query: Record<string, string> = {}, who: Client = books(), orgId = SELLER) =>
  call<Statement>(who, 'GET', '/v1/orgs/{orgId}/supplier-account/statement', { orgId }, { query });
const opsStatement = (query: Record<string, string> = {}, who: Client = reader()) =>
  call<Statement>(
    who,
    'GET',
    '/admin/suppliers/{orgId}/account/statement',
    { orgId: SELLER },
    { query },
  );
const performance = (who: Client = owner(), orgId = SELLER) =>
  call<Performance>(who, 'GET', '/v1/orgs/{orgId}/supplier-performance', { orgId });
const metricOf = (p: Performance, key: string) => p.metrics.find((x) => x.key === key)!;
const askCorrection = (body: Record<string, unknown>, who: Client = owner()) =>
  call<Correction>(
    who,
    'POST',
    '/v1/orgs/{orgId}/supplier-performance/corrections',
    { orgId: SELLER },
    { body },
  );
const decide = (id: string, body: Record<string, unknown>, who: Client = manager()) =>
  call<Correction>(who, 'POST', '/admin/performance-corrections/{id}/decision', { id }, { body });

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

const minutes = (n: number) => h.clock.advance(n * 60_000);
const post = () => m.commerce().supplierAccount.sweep();
/** Past the wait before an open order is read again, then a pass. */
async function postAgain() {
  minutes(31);
  return post();
}

/** The two-seller checkout, accepted and delivered by the carrier on Friday 16 October. */
async function delivered() {
  const set = await m.paidCheckout();
  await m.accept(set.tileOrder);
  await m.accept(set.adhesiveOrder);
  await m.carry('2026-10-16T10:30:00.000Z');
  return set;
}

const entriesOf = (orderId: string) =>
  db()
    .select()
    .from(commerceSupplierAccountEntries)
    .where(eq(commerceSupplierAccountEntries.orderId, orderId));

const holdPaise = async (holdId: string) =>
  (await h.milestonePayments.holdView(holdId)).amountPaise;

/**
 * Payments released the hold (on the 20th, as the fake dates it) with its payout as given. The
 * account reads Payments' own records, whether or not Commerce has heard of the release yet.
 */
async function release(
  orderId: string,
  payoutPaise: bigint,
  status: 'settled' | 'instructed' = 'settled',
) {
  const order = await m.order(orderId);
  h.milestonePayments.released.set(order.holdId, {} as never);
  h.milestonePayments.payouts.set(order.holdId, [
    {
      id: 'pay_01M4T00000000000000000PAY1',
      amountPaise: payoutPaise,
      status,
      settledAt: status === 'settled' ? new Date('2026-10-21T06:00:00.000Z') : null,
      createdAt: new Date('2026-10-20T00:00:00.000Z'),
      instructedAt: new Date('2026-10-20T00:00:00.000Z'),
      transferRef: 'trf_HDFC0001',
    },
  ]);
}

describe('the supplier’s account (S1 to S4, I1 to I3)', () => {
  it('reconciles as an order is paid, refunded in part, released and paid out', async () => {
    const { placed, tileOrder, blr1 } = await delivered();
    const tile = await m.order(tileOrder);
    const held = await holdPaise(tile.holdId);

    // Nothing is posted until the sweep reads Payments.
    const before = await statement({ month: '2026-10' });
    expect(before.response.status, JSON.stringify(before.error)).toBe(200);
    expect(before.data).toMatchObject({ openingPaise: '0', closingPaise: '0', unposted: 1 });

    expect(await post()).toBe(2);
    const paid = (await statement({ month: '2026-10' })).data!;
    expect(paid).toMatchObject({
      from: '2026-10-01',
      to: '2026-10-31',
      openingPaise: '0',
      closingPaise: String(held),
      closing: { heldPaise: String(held), awaitingPayoutPaise: '0', unexplainedPaise: '0' },
      breaks: [],
      unposted: 0,
      linesOmitted: 0,
    });
    expect(paid.totals).toMatchObject({ sale: String(held), refund: '0', payout: '0' });
    expect(paid.lines).toMatchObject([
      { orderId: tileOrder, kind: 'sale', amountPaise: String(held), ref: tile.holdId },
    ]);
    expect(paid.asOf).not.toBeNull();
    // The origin is the address it left from, and the origins add up to the whole.
    expect(paid.byOrigin).toMatchObject([{ locationId: blr1, closingPaise: String(held) }]);
    expect((await statement({ month: '2026-10', locationId: blr1 })).data).toMatchObject({
      closingPaise: String(held),
    });

    // Read again at once: not yet due. Read again later: nothing new to write (I1).
    expect(await post()).toBe(0);
    expect(await postAgain()).toBe(2);
    expect(await entriesOf(tileOrder)).toHaveLength(1);

    // Three boxes go back; the refund counts only once Payments completed it (I3).
    const asked = await call(
      m.customer(),
      'POST',
      '/v1/checkouts/{id}/orders/{orderId}/return',
      { id: placed.checkout.id, orderId: tileOrder },
      {
        body: {
          reason: 'wrong_item',
          description: 'These boxes are the wrong shade of grey.',
          photoIds: [await m.sitePhoto()],
          lines: [{ lineNo: 1, quantity: 3 }],
          outcome: 'refund',
        },
      },
    );
    expect(asked.response.status, JSON.stringify(asked.error)).toBe(200);
    await m.carry('2026-10-18T10:00:00.000Z');
    const [ret] = await db()
      .select()
      .from(commerceReturns)
      .where(eq(commerceReturns.orderId, tileOrder));
    expect(ret!.status).toBe('refunding');
    await postAgain();
    expect((await statement({ month: '2026-10' })).data!.totals.refund).toBe('0');

    const [key] = [...h.milestonePayments.refunds.entries()]
      .filter(([, r]) => r.holdId === tile.holdId)
      .map(([k]) => k);
    h.milestonePayments.refundStatus.set(key!, 'completed');
    await m.paymentEvent('payments.hold.refunded.v1', {
      holdId: tile.holdId,
      purposeRef: tileOrder,
      amountPaise: String(ret!.refundPaise),
      holdStatus: 'held',
    });
    await postAgain();
    const left = held - ret!.refundPaise;
    const refunded = (await statement({ month: '2026-10' })).data!;
    expect(refunded.totals).toMatchObject({
      sale: String(held),
      refund: String(-ret!.refundPaise),
    });
    expect(refunded).toMatchObject({
      closingPaise: String(left),
      closing: { heldPaise: String(left) },
      breaks: [],
    });

    // One month's closing is the next one's opening.
    expect((await statement({ month: '2026-11' })).data).toMatchObject({
      openingPaise: String(left),
      closingPaise: String(left),
      lines: [],
    });

    // Released on the 20th and paid out on the 21st: sent is still kept, settled is not.
    await release(tileOrder, left, 'instructed');
    await postAgain();
    expect((await statement({ month: '2026-10' })).data).toMatchObject({
      closingPaise: String(left),
      closing: { heldPaise: '0', awaitingPayoutPaise: String(left), unexplainedPaise: '0' },
    });
    await release(tileOrder, left);
    await postAgain();
    const done = (await statement({ month: '2026-10' })).data!;
    expect(done.totals.payout).toBe(String(-left));
    expect(done).toMatchObject({
      closingPaise: '0',
      closing: { heldPaise: '0', awaitingPayoutPaise: '0', unexplainedPaise: '0' },
      breaks: [],
    });
    expect(done.lines.map((l) => l.kind)).toEqual(['sale', 'refund', 'payout']);
    // Up to the 20th the money was still kept: a range of days cuts where it is asked to.
    expect((await statement({ from: '2026-10-01', to: '2026-10-20' })).data!.closingPaise).toBe(
      String(left),
    );

    // Closed: not read again, and its entries refuse any change.
    const [row] = await db()
      .select()
      .from(commerceSupplierAccountOrders)
      .where(eq(commerceSupplierAccountOrders.orderId, tileOrder));
    expect(row!.closedAt).not.toBeNull();
    const count = (await entriesOf(tileOrder)).length;
    await postAgain();
    expect(await entriesOf(tileOrder)).toHaveLength(count);
    await expect(
      db()
        .update(commerceSupplierAccountEntries)
        .set({ amountPaise: 1n })
        .where(eq(commerceSupplierAccountEntries.orderId, tileOrder)),
    ).rejects.toThrow();
    await expect(
      db()
        .delete(commerceSupplierAccountEntries)
        .where(eq(commerceSupplierAccountEntries.orderId, tileOrder)),
    ).rejects.toThrow();
  });

  it('is for the supplier’s owners and Ops only, and has its switch', async () => {
    await delivered();
    await post();
    expect((await statement({}, sellerMember())).response.status).toBe(403);
    expect((await statement({}, owner())).response.status).toBe(403);
    // Another supplier's owner reads its own account, never this one.
    expect((await statement({}, h.client('seller-two-books'))).response.status).toBe(403);
    const other = await statement({}, h.client('seller-two-books'), SELLER_TWO);
    expect(other.response.status, JSON.stringify(other.error)).toBe(200);
    expect(other.data!.lines.every((l) => l.kind === 'sale')).toBe(true);
    expect(other.data!.lines).toHaveLength(1);
    expect((await statement({ month: '2026-13' })).response.status).toBe(400);
    expect(code(await statement({ from: '2026-10-05', to: '2026-10-01' }))).toBe('PERIOD_INVALID');
    expect((await opsStatement({}, m.customer())).response.status).not.toBe(200);
    // Staff scoped to a city: the account spans every city the supplier sells in.
    expect(code(await opsStatement({}, h.client('staff-hyderabad')))).toBe(
      'SUPPLIER_ACCOUNT_SCOPED',
    );

    await setting('commerce.statements.enabled', false, `party:${SELLER}`);
    expect(code(await statement())).toBe('STATEMENTS_OFF');
    // The other supplier's is still on, and Ops read either.
    expect((await statement({}, h.client('seller-two-books'), SELLER_TWO)).response.status).toBe(
      200,
    );
    expect((await opsStatement()).response.status).toBe(200);
  });

  it('changes nothing while Payments cannot be read', async () => {
    const { tileOrder } = await delivered();
    h.milestonePayments.viewsOn = false;
    expect(await post()).toBe(0);
    expect(await entriesOf(tileOrder)).toEqual([]);
    h.milestonePayments.viewsOn = true;
    expect(await post()).toBe(2);
  });
});

describe('breaks and what is owed back (S5, S7)', () => {
  it('lists a release whose payouts do not add up, and shows a recovery without deducting it', async () => {
    const { tileOrder } = await delivered();
    const tile = await m.order(tileOrder);
    const held = await holdPaise(tile.holdId);
    await release(tileOrder, held - 10_000n);
    await post();
    const short = (await statement({ month: '2026-10' })).data!;
    expect(short).toMatchObject({
      closingPaise: '10000',
      closing: { heldPaise: '0', awaitingPayoutPaise: '0', unexplainedPaise: '10000' },
    });
    expect(short.breaks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'unexplained_balance',
          orderId: tileOrder,
          amountPaise: '10000',
        }),
        expect.objectContaining({
          kind: 'release_mismatch',
          orderId: tileOrder,
          amountPaise: '-10000',
        }),
      ]),
    );

    // A return refunded after the payout: owed back, shown beside the balance, never taken off it.
    const now = h.clock.now();
    await db()
      .insert(commercePayoutRecoveries)
      .values({
        id: newId('prc'),
        orderId: tileOrder,
        sellerOrgId: SELLER,
        returnId: 'rtn_01M4T000000000000000000001',
        amountPaise: 4_000n,
        status: 'open',
        openedAt: now,
        version: 1,
        updatedAt: now,
      });
    const owed = (await statement({ month: '2026-10' })).data!;
    expect(owed).toMatchObject({
      closingPaise: '10000',
      owedBack: { openingPaise: '0', raisedPaise: '4000', closingPaise: '4000', deducted: false },
      netPositionPaise: '6000',
    });
    expect(owed.totals.payout).toBe(String(-(held - 10_000n)));
    // Ops see the same account.
    expect((await opsStatement({ month: '2026-10' })).data).toMatchObject({
      closingPaise: '10000',
      netPositionPaise: '6000',
    });
  });
});

describe('performance from evidence (S8 to S10, I4)', () => {
  it('gives each figure its counts, says when there is not enough history, and lists its orders', async () => {
    const { tileOrder } = await delivered();
    const first = await performance();
    expect(first.response.status, JSON.stringify(first.error)).toBe(200);
    expect(first.data).toMatchObject({ orders: 1, minSample: 5 });
    expect(first.data!.window.days).toBe(90);
    expect(first.data!.metrics.map((x) => x.key)).toEqual([
      'on_time',
      'in_full',
      'accept_response',
      'cancellations',
      'shortages',
      'quality_rejections',
      'dispute_resolution',
      'invoice_match',
    ]);
    // One order is not enough history: the counts, never a rate.
    expect(first.data!.metrics.every((x) => x.value === null && x.insufficient)).toBe(true);
    expect(metricOf(first.data!, 'cancellations')).toMatchObject({
      numerator: 0,
      denominator: 1,
      sample: 1,
    });
    // No receipt was recorded: the quantity figures say so instead of guessing.
    expect(metricOf(first.data!, 'in_full')).toMatchObject({
      sample: 0,
      exclusions: [{ reason: 'no_receipt', orders: 1 }],
    });

    await setting('commerce.performance.min_sample', 1);
    const enough = (await performance()).data!;
    expect(metricOf(enough, 'cancellations')).toMatchObject({ value: 0, insufficient: false });
    expect(metricOf(enough, 'accept_response')).toMatchObject({ sample: 1, insufficient: false });
    expect(metricOf(enough, 'accept_response').value).not.toBeNull();
    expect(metricOf(enough, 'in_full')).toMatchObject({ value: null, insufficient: true });

    const evidence = await call<{
      total: number;
      rows: { orderId: string; excluded: string | null; denominator: number }[];
    }>(owner(), 'GET', '/v1/orgs/{orgId}/supplier-performance/{metric}/evidence', {
      orgId: SELLER,
      metric: 'cancellations',
    });
    expect(evidence.response.status, JSON.stringify(evidence.error)).toBe(200);
    expect(evidence.data).toMatchObject({
      total: 1,
      rows: [{ orderId: tileOrder, excluded: null, denominator: 1 }],
    });
    // A member reads the figures; another supplier does not; Ops do.
    expect((await performance(sellerMember())).response.status).toBe(200);
    expect((await performance(h.client('seller-two-owner'))).response.status).toBe(403);
    const ops = await call<Performance>(reader(), 'GET', '/admin/suppliers/{orgId}/performance', {
      orgId: SELLER,
    });
    expect(ops.data).toMatchObject({ orders: 1, corrections: [] });

    await setting('commerce.performance.enabled', false, `party:${SELLER}`);
    expect(code(await performance())).toBe('PERFORMANCE_OFF');
  });

  it('lets the supplier ask for an order to be left out of a figure, which Ops decide once', async () => {
    const { tileOrder, adhesiveOrder } = await delivered();
    await setting('commerce.performance.min_sample', 1);
    const body = {
      orderId: tileOrder,
      metric: 'cancellations',
      reason: 'The carrier lost the consignment; we had it ready on time.',
    };
    // A member may not ask; the owner may, once per order and figure; never for another's order.
    expect((await askCorrection(body, sellerMember())).response.status).toBe(403);
    const asked = await askCorrection(body);
    expect(asked.response.status, JSON.stringify(asked.error)).toBe(200);
    expect(asked.data).toMatchObject({ status: 'open', metric: 'cancellations' });
    expect(code(await askCorrection(body))).toBe('CORRECTION_EXISTS');
    expect((await askCorrection({ ...body, orderId: adhesiveOrder })).response.status).toBe(404);
    expect((await askCorrection({ ...body, reason: 'x' })).response.status).toBe(400);

    // While it waits the order still counts, marked disputed.
    expect(metricOf((await performance()).data!, 'cancellations')).toMatchObject({
      sample: 1,
      disputed: 1,
    });
    // A limit on those waiting.
    await setting('commerce.performance.corrections_open_max', 1, `party:${SELLER}`);
    expect(code(await askCorrection({ ...body, metric: 'on_time' }))).toBe('CORRECTIONS_FULL');

    const listed = await call<{ corrections: Correction[] }>(
      reader(),
      'GET',
      '/admin/performance-corrections',
      {},
    );
    expect(listed.data!.corrections).toMatchObject([{ id: asked.data!.id, status: 'open' }]);
    // Reading staff may not decide; a manager decides once.
    const verdict = { decision: 'accepted', note: 'The carrier’s scan shows the loss.' };
    expect((await decide(asked.data!.id, verdict, reader())).response.status).toBe(403);
    // Nor staff scoped to a city: corrections are every city's.
    const scoped = h.client('staff-hyderabad');
    expect(code(await decide(asked.data!.id, verdict, scoped))).toBe('SUPPLIER_ACCOUNT_SCOPED');
    const scopedList = await call(scoped, 'GET', '/admin/performance-corrections', {});
    expect(scopedList.response.status).toBe(403);
    const accepted = await decide(asked.data!.id, verdict);
    expect(accepted.response.status, JSON.stringify(accepted.error)).toBe(200);
    expect(accepted.data).toMatchObject({ status: 'accepted' });
    expect(code(await decide(asked.data!.id, { ...verdict, decision: 'rejected' }))).toBe(
      'CORRECTION_DECIDED',
    );

    // Accepted: left out of that figure only, and counted as corrected.
    const after = (await performance()).data!;
    expect(metricOf(after, 'cancellations')).toMatchObject({
      sample: 0,
      disputed: 0,
      exclusions: [{ reason: 'corrected', orders: 1 }],
    });
    expect(metricOf(after, 'accept_response').sample).toBe(1);
    const mine = await call<{ corrections: Correction[] }>(
      owner(),
      'GET',
      '/v1/orgs/{orgId}/supplier-performance/corrections',
      { orgId: SELLER },
    );
    expect(mine.data!.corrections).toMatchObject([{ status: 'accepted', orderId: tileOrder }]);

    // Audited by ids and the figure, never the words.
    const audits = (await db().select().from(auditLog)).filter((a) =>
      a.action.startsWith('commerce.performance_correction.'),
    );
    expect(audits.map((a) => a.action).sort()).toEqual([
      'commerce.performance_correction.accepted',
      'commerce.performance_correction.requested',
    ]);
    expect(JSON.stringify(audits.map((a) => a.after))).not.toContain('carrier');
    expect(await db().select().from(commercePerformanceCorrections)).toHaveLength(1);
  });
});

describe('a buying business’s view (S9, I6)', () => {
  it('shows a supplier’s figures over the business’s own orders only, with its switch', async () => {
    const set = await m.market();
    const tier = await m.admin().POST('/admin/pricing/trade-tiers', {
      body: {
        tier: 'gold',
        scope: 'default',
        discountBps: 1000,
        effectiveFrom: h.clock.now().toISOString(),
      },
    });
    expect(tier.response.status, JSON.stringify(tier.error)).toBe(201);
    const at = { params: { path: { orgId: ORG_T } } };
    await firm().PUT('/v1/orgs/{orgId}/network', { ...at, body: DESIGN_FIRM as never });
    await firm().POST('/v1/orgs/{orgId}/network/submit', at);
    const approved = await h.client('staff-ops').POST('/admin/network/parties/{orgId}/decision', {
      ...at,
      body: { decision: 'approve', note: 'GST and PAN checked.', tradeTier: 'gold' },
    });
    expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
    const chosen = await firm().PUT('/v1/cart/buyer', { body: { orgId: ORG_T } });
    expect(chosen.response.status, JSON.stringify(chosen.error)).toBe(200);
    const line = await firm().PUT('/v1/cart/lines/{variantId}', {
      params: { path: { variantId: set.tiles } },
      body: { quantity: 10, city: 'Bengaluru' },
    });
    expect(line.response.status, JSON.stringify(line.error)).toBe(200);
    const placed = await firm().POST('/v1/checkouts', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: { addressId: SITE, contact: CONTACT } as never,
    });
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    await m.pay(placed.data!.checkout);

    const view = (sellerOrgId: string, who: Client = firmMember(), orgId = ORG_T) =>
      call<Performance>(who, 'GET', '/v1/orgs/{orgId}/suppliers/{sellerOrgId}/performance', {
        orgId,
        sellerOrgId,
      });
    const own = await view(SELLER);
    expect(own.response.status, JSON.stringify(own.error)).toBe(200);
    expect(own.data).toMatchObject({ orders: 1 });
    expect(metricOf(own.data!, 'cancellations')).toMatchObject({ denominator: 1 });
    // A supplier it never bought from, and the supplier itself asking as a buyer: nothing.
    expect((await view(SELLER_TWO)).response.status).toBe(404);
    expect((await view(SELLER, owner(), SELLER)).response.status).not.toBe(200);
    // Nothing of the business is in the answer.
    expect(JSON.stringify(own.data)).not.toContain(ORG_T);

    await setting('commerce.performance.buyer_sees_own', false, `party:${ORG_T}`);
    expect((await view(SELLER)).response.status).toBe(404);
  });
});

describe('distribution (S11)', () => {
  it('adds the origins up to seller analytics’ totals, counts buyers and has its switch', async () => {
    const { tileOrder, blr1 } = await delivered();
    const tile = await m.order(tileOrder);
    interface Rollup {
      orders: number;
      units: number;
      grossPaise: string;
    }
    const read = (who: Client = books()) =>
      call<{
        totals: Rollup;
        byOrigin: { locationId: string | null; totals: Rollup }[];
        buyers: { buyers: number; repeat: number };
        discounts: { sellerPaise: string; orders: number };
        slowStock: { days: number; offers: number; listed: { offerId: string }[] };
      }>(who, 'GET', '/v1/orgs/{orgId}/insights/distribution', { orgId: SELLER });
    const d = await read();
    expect(d.response.status, JSON.stringify(d.error)).toBe(200);
    expect(d.data!.totals).toMatchObject({
      orders: 1,
      units: 10,
      grossPaise: String(tile.amountPaise),
    });
    expect(d.data!.byOrigin).toMatchObject([
      { locationId: blr1, totals: { orders: 1, units: 10, grossPaise: String(tile.amountPaise) } },
    ]);
    expect(d.data).toMatchObject({
      buyers: { buyers: 1, repeat: 0 },
      discounts: { sellerPaise: '0', orders: 0 },
      // The offer was listed days ago, not sixty: nothing is slow yet.
      slowStock: { days: 60, offers: 0 },
    });
    // Seller analytics counts the same orders.
    const insights = await call<{ totals: { orders: number; units: number } }>(
      owner(),
      'GET',
      '/v1/orgs/{orgId}/insights',
      { orgId: SELLER },
    );
    expect(insights.data!.totals).toMatchObject({
      orders: d.data!.totals.orders,
      units: d.data!.totals.units,
    });
    // Listed long ago with stock on hand: the offers are slow, except the one that sold.
    await db()
      .update(commercePriceItems)
      .set({
        createdAt: new Date('2020-01-01T00:00:00.000Z'),
        stockTracked: true,
        stockOnHand: 1000,
      })
      .where(eq(commercePriceItems.sellerOrgId, SELLER));
    const [row] = await db()
      .select({ lines: materialsOrders.lines })
      .from(materialsOrders)
      .where(eq(materialsOrders.id, tileOrder));
    const soldOffer = row!.lines[0]!.priceItemId;
    const offers = await db()
      .select({ id: commercePriceItems.id })
      .from(commercePriceItems)
      .where(eq(commercePriceItems.sellerOrgId, SELLER));
    expect(offers.map((o) => o.id)).toContain(soldOffer);
    const slow = await read();
    expect(slow.response.status, JSON.stringify(slow.error)).toBe(200);
    expect(slow.data!.slowStock.listed.map((o) => o.offerId)).not.toContain(soldOffer);
    // Money is the owners'.
    expect((await read(sellerMember())).response.status).toBe(403);
    await setting('commerce.distribution.enabled', false, `party:${SELLER}`);
    expect(code(await read())).toBe('DISTRIBUTION_OFF');
  });
});
