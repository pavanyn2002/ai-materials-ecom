// Trade credit through the lending partner (docs/design/trade-credit.md, R2-20): consent before
// anything reaches the lender, and only the consented history (TC1); the lender's KFS accepted;
// a checkout paid by the business's lender into the same holds a customer's payment funds, held
// and released like any order (the plan's verify); the line never overdrawn by drawdowns on their
// way (TC5); a lapse or a failed drawdown leaves the line; the lender's own figures, repayments and
// statements shown, never kept as anything owed to {Brand} (TC6).
import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditLog, commerceCheckouts, financingApplications, financingDisbursals } from './schema';
import { coreModules } from '../src/app';
import { TRADE_CONSENT_VERSION } from '../src/modules/financing';
import { CUSTOMER, SITE } from './commerce-fixtures';
import { ORG_B, ORG_T, startHarness, type Harness } from './harness';
import { CONTACT, marketplaceFixtures } from './marketplace-fixtures';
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
  h.lender.limitPaise = 2_000_000_00n;
  h.contacts.known.set(CUSTOMER, { phone: '9876543210', email: null });
});

const FRIDAY_AFTER_DELIVERY = '2026-10-16T10:30:00.000Z';
const AFTER_WINDOWS = '2026-10-24T11:00:00.000Z';
const at = (orgId: string) => ({ params: { path: { orgId } } });
/** The designer, an owner of the firm; `trade-member` works there without its money. */
const owner = () => h.client('trade-owner');
const member = () => h.client('trade-member');

/** The firm verified by Ops (no tier: list prices), as a trade account. */
async function verifiedFirm() {
  const saved = await owner().PUT('/v1/orgs/{orgId}/network', {
    ...at(ORG_T),
    body: DESIGN_FIRM as never,
  });
  expect(saved.response.status, JSON.stringify(saved.error)).toBe(200);
  await owner().POST('/v1/orgs/{orgId}/network/submit', at(ORG_T));
  const approved = await h.client('staff-ops').POST('/admin/network/parties/{orgId}/decision', {
    ...at(ORG_T),
    body: { decision: 'approve', note: 'GST and PAN checked.' },
  });
  expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
}

const overview = (client = owner()) => client.GET('/v1/orgs/{orgId}/trade-credit', at(ORG_T));
const apply = (amountPaise: string, version = TRADE_CONSENT_VERSION, client = owner()) =>
  client.POST('/v1/orgs/{orgId}/trade-credit/applications', {
    ...at(ORG_T),
    body: { amountPaise, consent: { accepted: true, version } },
  });
const accept = (applicationId: string, kfsVersion = 'mock-kfs-1') =>
  owner().POST('/v1/orgs/{orgId}/trade-credit/applications/{applicationId}/accept', {
    params: { path: { orgId: ORG_T, applicationId } },
    body: { kfsVersion },
  });

/** The verified firm with an accepted line of `limit` paise. */
async function acceptedLine(limit = 50_000_00n) {
  await verifiedFirm();
  return lineFor(limit);
}

/** An accepted line of `limit` paise for the (verified) firm. */
async function lineFor(limit: bigint) {
  const applied = await apply(String(limit));
  expect(applied.data, JSON.stringify(applied.error)).toMatchObject({ status: 'approved' });
  const accepted = await accept(applied.data!.id);
  expect(accepted.data, JSON.stringify(accepted.error)).toMatchObject({ status: 'accepted' });
  return accepted.data!;
}

/** Ten boxes of tiles and five bags of adhesive in the cart, bought for the firm. */
async function cartForFirm() {
  const set = await m.market();
  await m.addToCart(set.tiles, 10, set.tileOffer);
  await m.addToCart(set.adhesive, 5, set.adhesiveOffer);
  const chosen = await owner().PUT('/v1/cart/buyer', { body: { orgId: ORG_T } });
  expect(chosen.response.status, JSON.stringify(chosen.error)).toBe(200);
  return set;
}

const payWithCredit = (client = owner(), extra: Record<string, unknown> = {}) =>
  client.POST('/v1/checkouts', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: { addressId: SITE, contact: CONTACT, payWith: 'trade_credit', ...extra } as never,
  });

const drawdowns = () =>
  h.service.db.select().from(financingDisbursals).orderBy(asc(financingDisbursals.createdAt));
const payOf = (checkout: { totals: { payPaise: string } }) => BigInt(checkout.totals.payPaise);

describe('applying for a line (TC1: consent first, the minimum shared)', () => {
  it('records the consent, sends only the phone, history, limit and term, and shows the KFS', async () => {
    await verifiedFirm();
    const view = await overview();
    expect(view.data, JSON.stringify(view.error)).toMatchObject({
      offered: true,
      lender: 'Sahyadri Capital (test lender)',
      business: { orgId: ORG_T, legalName: DESIGN_FIRM.legalName },
      consent: { version: TRADE_CONSENT_VERSION, historyMonths: 12 },
      line: null,
    });

    const applied = await apply('5000000');
    expect(applied.response.status, JSON.stringify(applied.error)).toBe(201);
    expect(applied.data).toMatchObject({
      status: 'approved',
      sanctionedPaise: '5000000',
      tenureMonths: 12,
      kfs: { lender: 'Sahyadri Capital (test lender)', interestFreeDays: 30, coolingOffDays: 3 },
    });
    expect(h.lender.received.get(applied.data!.id)).toEqual({
      applicationId: applied.data!.id,
      product: 'credit_line',
      amountPaise: 5_000_000n,
      tenureMonths: 12,
      borrower: { ref: CUSTOMER, phone: '9876543210' },
      purpose: {
        kind: 'trade',
        ref: ORG_T,
        history: { windowMonths: 12, purchasesPaise: 0n, completedPaise: 0n },
      },
    });
    const actions = (
      await h.service.db
        .select({ action: auditLog.action })
        .from(auditLog)
        .where(eq(auditLog.aggregateId, applied.data!.id))
        .orderBy(auditLog.id)
    ).map((a) => a.action);
    expect(actions).toEqual([
      'financing.application.consented',
      'financing.application.sent',
      'financing.application.approved',
    ]);
    const accepted = await accept(applied.data!.id);
    expect(accepted.data?.status, JSON.stringify(accepted.error)).toBe('accepted');
  });

  it('keeps the consent when the lender is down, and sends the same ask again', async () => {
    await verifiedFirm();
    h.lender.failNext('apply');
    expect((await apply('5000000')).error?.error.code).toBe('FINANCING_UNAVAILABLE');
    const [row] = await h.service.db
      .select()
      .from(financingApplications)
      .where(eq(financingApplications.subjectId, ORG_T));
    expect(row).toMatchObject({
      status: 'submitted',
      partnerRef: null,
      subjectKind: 'trade_account',
      product: 'credit_line',
      consentVersion: TRADE_CONSENT_VERSION,
    });
    expect(row?.consentFields).toEqual(['phone', 'trade_history', 'amount', 'tenure']);
    expect(h.lender.applications.size).toBe(0);
    expect((await apply('100')).error?.error.code).toBe('FINANCING_OPEN');
    const again = await apply('5000000');
    expect(again.data, JSON.stringify(again.error)).toMatchObject({
      id: row!.id,
      status: 'approved',
    });
  });

  it('refuses an unverified business, another consent, a member, and sends nothing', async () => {
    expect((await apply('5000000')).error?.error.code).toBe('TRADE_ACCOUNT_UNVERIFIED');
    expect((await overview()).data).toMatchObject({ offered: false, business: null });
    await verifiedFirm();
    expect((await apply('5000000', 'lsp-consent-v1')).error?.error.code).toBe('CONSENT_REQUIRED');
    expect((await apply('1000000001')).error?.error.code).toBe('FINANCING_AMOUNT');
    // The firm's money is its owners': a member neither reads nor applies.
    expect((await overview(member())).response.status).toBe(403);
    expect((await apply('5000000', TRADE_CONSENT_VERSION, member())).response.status).toBe(403);
    expect(h.lender.applications.size).toBe(0);
  });
});

describe('who acts on a line (review M2, IDOR)', () => {
  it('lets only the owner who applied accept; another owner may withdraw', async () => {
    await verifiedFirm();
    const applied = await apply('5000000');
    expect(applied.data?.status, JSON.stringify(applied.error)).toBe('approved');
    const partner = h.client('trade-partner');
    const refused = await partner.POST(
      '/v1/orgs/{orgId}/trade-credit/applications/{applicationId}/accept',
      {
        params: { path: { orgId: ORG_T, applicationId: applied.data!.id } },
        body: { kfsVersion: 'mock-kfs-1' },
      },
    );
    expect(refused.response.status).toBe(403);
    expect(refused.error?.error.code).toBe('FINANCING_NOT_APPLICANT');
    const withdrawn = await partner.POST(
      '/v1/orgs/{orgId}/trade-credit/applications/{applicationId}/withdraw',
      { params: { path: { orgId: ORG_T, applicationId: applied.data!.id } } },
    );
    expect(withdrawn.data?.status, JSON.stringify(withdrawn.error)).toBe('withdrawn');
  });

  it('answers 404 for another business’s application, and shows none of its statements', async () => {
    await verifiedFirm();
    const now = h.clock.now();
    const otherId = 'fin_01M4T0000000000000000THER1';
    await h.service.db.insert(financingApplications).values({
      id: otherId,
      customerId: 'usr_01M4T0000000000000000THER1',
      subjectKind: 'trade_account',
      subjectId: ORG_B,
      product: 'credit_line',
      amountPaise: 5_000_000n,
      tenureMonths: 12,
      provider: 'mock',
      partnerRef: 'lnd_other',
      status: 'approved',
      consentVersion: TRADE_CONSENT_VERSION,
      consentedAt: now,
      consentFields: ['phone', 'trade_history', 'amount', 'tenure'],
      sanctionedPaise: 5_000_000n,
      kfs: {
        version: 'mock-kfs-1',
        lender: 'Sahyadri Capital (test lender)',
        sanctionedPaise: '5000000',
        tenureMonths: 12,
        annualRateBps: 1350,
        aprBps: 1520,
        instalmentPaise: '447700',
        processingFeePaise: '50000',
        processingFeeGstPaise: '9000',
        totalRepayablePaise: '5431400',
        coolingOffDays: 3,
        grievanceOfficer: 'Grievance Officer',
      },
      offerExpiresAt: new Date(now.getTime() + 86_400_000),
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    const path = { params: { path: { orgId: ORG_T, applicationId: otherId } } };
    const accepted = await owner().POST(
      '/v1/orgs/{orgId}/trade-credit/applications/{applicationId}/accept',
      { ...path, body: { kfsVersion: 'mock-kfs-1' } },
    );
    expect(accepted.response.status).toBe(404);
    const withdrawn = await owner().POST(
      '/v1/orgs/{orgId}/trade-credit/applications/{applicationId}/withdraw',
      path,
    );
    expect(withdrawn.response.status).toBe(404);
    const statements = await owner().GET('/v1/orgs/{orgId}/trade-credit/statements', at(ORG_T));
    expect(statements.data?.statements).toEqual([]);
    const [row] = await h.service.db
      .select()
      .from(financingApplications)
      .where(eq(financingApplications.id, otherId));
    expect(row?.status).toBe('approved');
  });
});

describe('a credit purchase (the plan’s verify)', () => {
  it('is paid by the lender into the same holds, and holds and releases like any order', async () => {
    await acceptedLine();
    await cartForFirm();
    const ready = await owner().GET('/v1/cart/trade-credit', {});
    expect(ready.data).toMatchObject({ orgId: ORG_T, status: 'ready', availablePaise: '5000000' });

    const placed = await payWithCredit();
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    const { checkout } = placed.data!;
    expect(checkout.payWith).toBe('trade_credit');
    expect(placed.data!.payment).toMatchObject({ kind: 'bank_transfer' });
    // One intent, a hold per seller order, opened for the lender (TC4).
    const [key] = [...h.checkoutPayments.opened.keys()];
    expect(h.checkoutPayments.lenderPaid.has(key!)).toBe(true);
    expect(h.checkoutPayments.opened.get(key!)!.holds).toHaveLength(2);
    // The drawdown is recorded and the lender asked to pay the checkout's account.
    const [drawn] = await drawdowns();
    expect(drawn).toMatchObject({
      checkoutId: checkout.id,
      milestoneId: null,
      holdId: null,
      amountPaise: payOf(checkout),
      status: 'requested',
    });
    expect(drawn!.partnerDisbursalRef).toBe(`dsb_${drawn!.id}`);
    expect(h.lender.disbursals.get(drawn!.id)).toMatchObject({
      amountPaise: payOf(checkout),
      payee: { accountNumber: '22233300000000009', ifsc: 'MOCK0000001' },
    });

    // The lender's transfer funds every share's hold: the checkout is paid as any other.
    await m.pay(checkout);
    expect((await drawdowns())[0]!.status).toBe('paid');
    const [row] = await h.service.db
      .select()
      .from(commerceCheckouts)
      .where(eq(commerceCheckouts.id, checkout.id));
    expect(row?.status).toBe('paid');
    for (const o of checkout.orders) await m.accept(o.id);
    await m.carry(FRIDAY_AFTER_DELIVERY);
    await m.carry(AFTER_WINDOWS);
    await m.commerce().sweep();
    for (const o of checkout.orders) {
      const order = await m.order(o.id);
      expect(h.milestonePayments.released.has(order.holdId!)).toBe(true);
    }

    // TC6: what is owed is the lender's to say; repayments go to it, never through {Brand}.
    const used = (await overview()).data!;
    expect(used.line).toMatchObject({
      limitPaise: '5000000',
      outstandingPaise: String(payOf(checkout)),
      onTheWayPaise: '0',
      leftToUsePaise: String(5_000_000n - payOf(checkout)),
    });
    const partnerRef = (await h.service.db.select().from(financingApplications))[0]!.partnerRef!;
    h.lender.repay(partnerRef, payOf(checkout));
    const repaid = (await overview()).data!;
    expect(repaid.line).toMatchObject({ outstandingPaise: '0', leftToUsePaise: '5000000' });
    expect(repaid.line?.repayments).toEqual([
      expect.objectContaining({ amountPaise: String(payOf(checkout)) }),
    ]);
    // {Brand}'s records are unchanged by the repayment: one paid drawdown, nothing owed.
    expect((await drawdowns()).map((d) => [d.status, d.amountPaise])).toEqual([
      ['paid', payOf(checkout)],
    ]);
    // A line the lender has paid from is the lender's to close.
    const accepted = (await h.service.db.select().from(financingApplications))[0]!;
    const withdrawn = await owner().POST(
      '/v1/orgs/{orgId}/trade-credit/applications/{applicationId}/withdraw',
      { params: { path: { orgId: ORG_T, applicationId: accepted.id } } },
    );
    expect(withdrawn.error?.error.code).toBe('FINANCING_IN_USE');
    const statements = await owner().GET('/v1/orgs/{orgId}/trade-credit/statements', at(ORG_T));
    expect(statements.data?.statements, JSON.stringify(statements.error)).toEqual([
      expect.objectContaining({
        drawnPaise: String(payOf(checkout)),
        repaidPaise: String(payOf(checkout)),
        closingPaise: '0',
      }),
    ]);
  });

  it('refuses who may not draw, and a line that cannot pay, holding nothing', async () => {
    await verifiedFirm();
    const set = await cartForFirm();
    // The member's own cart, bought for the firm.
    const line = await member().PUT('/v1/cart/lines/{variantId}', {
      params: { path: { variantId: set.tiles } },
      body: { quantity: 2, offerId: set.tileOffer },
    });
    expect(line.response.status, JSON.stringify(line.error)).toBe(200);
    const chosen = await member().PUT('/v1/cart/buyer', { body: { orgId: ORG_T } });
    expect(chosen.response.status, JSON.stringify(chosen.error)).toBe(200);
    // Buying for themselves, there is no business's line to use.
    await owner().PUT('/v1/cart/buyer', { body: { orgId: null } });
    expect((await payWithCredit()).error?.error.code).toBe('TRADE_CREDIT_BUSINESS');
    expect((await owner().GET('/v1/cart/trade-credit', {})).data?.status).toBe('no_business');
    await owner().PUT('/v1/cart/buyer', { body: { orgId: ORG_T } });
    expect((await payWithCredit()).error?.error.code).toBe('TRADE_CREDIT_NONE');
    await lineFor(1_000_00n);
    // A member buys for the firm, to their own site, but does not draw on its credit.
    const memberSite = 'adr_01M4T000000000000000ADDRM1';
    h.addresses.set(memberSite, {
      ...h.addresses.get(SITE)!,
      id: memberSite,
      ownerId: 'usr_01M4T00000000000000TMEMBER',
    });
    expect((await member().GET('/v1/cart/trade-credit', {})).data?.status).toBe('not_owner');
    expect((await payWithCredit(member(), { addressId: memberSite })).error?.error.code).toBe(
      'TRADE_CREDIT_OWNER',
    );
    // The line is too small for the cart.
    const short = await payWithCredit();
    expect(short.error?.error.code).toBe('FINANCING_INSUFFICIENT');
    expect(short.error?.error.details).toMatchObject({ leftToUsePaise: '100000' });
    // The lender cannot be read: unavailable, not guessed.
    h.lender.failNext('read');
    expect((await payWithCredit()).error?.error.code).toBe('FINANCING_UNAVAILABLE');
    expect(h.checkoutPayments.opened.size).toBe(0);
    expect(await drawdowns()).toEqual([]);
  });

  it('never overdraws with a drawdown on its way the lender does not count yet (TC5)', async () => {
    await verifiedFirm();
    await cartForFirm();
    const cart = await owner().GET('/v1/cart', { params: { query: { addressId: SITE } } });
    const pay = BigInt(cart.data!.payPaise!);
    // A line for one and a half carts.
    const limit = pay + pay / 2n;
    await lineFor(limit);
    // The lender is down when asked: it has paid nothing, so its available is the whole line.
    h.lender.failNext('disburse');
    const first = await payWithCredit();
    expect(first.response.status, JSON.stringify(first.error)).toBe(201);
    expect(payOf(first.data!.checkout)).toBe(pay);
    expect((await drawdowns())[0]).toMatchObject({
      status: 'requested',
      partnerDisbursalRef: null,
    });
    const view = (await overview()).data!;
    expect(view.line).toMatchObject({
      availablePaise: String(limit),
      onTheWayPaise: String(pay),
      leftToUsePaise: String(limit - pay),
    });
    // The same cart again (it stays until paid) is refused, though the lender says it could pay.
    const second = await payWithCredit();
    expect(second.error?.error.code).toBe('FINANCING_INSUFFICIENT');
    expect(await drawdowns()).toHaveLength(1);
    // The sweep asks the lender again for the first, 15 minutes on.
    h.clock.advance(16 * 60_000);
    await coreModules(h.deps).financing.sweep();
    expect((await drawdowns())[0]!.partnerDisbursalRef).not.toBeNull();
  });

  it('lets only one of two checkouts at once draw on a line that covers one (TC5)', async () => {
    await verifiedFirm();
    await cartForFirm();
    const cart = await owner().GET('/v1/cart', { params: { query: { addressId: SITE } } });
    const pay = BigInt(cart.data!.payPaise!);
    await lineFor(pay + pay / 2n);
    const results = await Promise.all([payWithCredit(), payWithCredit()]);
    const statuses = results.map((r) => r.response.status).sort();
    expect(statuses, JSON.stringify(results.map((r) => r.error))).toEqual([201, 409]);
    const refused = results.find((r) => r.response.status === 409)!;
    expect(refused.error?.error.code).toBe('FINANCING_INSUFFICIENT');
    expect((await drawdowns()).map((d) => d.status)).toEqual(['requested']);
  });

  it('does not ask the lender to pay once the window is closing or closed (review M1)', async () => {
    await acceptedLine();
    await cartForFirm();
    h.lender.failNext('disburse');
    const placed = await payWithCredit();
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    const [drawn] = await drawdowns();
    expect(drawn?.partnerDisbursalRef).toBeNull();
    const intents = [...h.milestonePayments.intents.values()].filter(
      (i) => i.intentId === drawn!.intentId,
    );
    // Within five minutes of the window's end (the fake's windows end on 1 January 2100).
    h.clock.set(new Date('2099-12-31T23:57:00.000Z'));
    await coreModules(h.deps).financing.sweep();
    expect((await drawdowns())[0]!.partnerDisbursalRef).toBeNull();
    // Closed: the same.
    for (const intent of intents) intent.status = 'expired';
    h.clock.set(new Date('2100-01-01T00:20:00.000Z'));
    await coreModules(h.deps).financing.sweep();
    expect((await drawdowns())[0]!.partnerDisbursalRef).toBeNull();
    expect(h.lender.disbursals.size).toBe(0);
  });

  it('gives the line back when the checkout lapses or the lender reports a failure', async () => {
    // Room for both: the mock lender counts what it was asked to pay (trade-credit.md, limits).
    await acceptedLine(1_00_000_00n);
    await cartForFirm();
    const placed = await payWithCredit();
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    const first = placed.data!.checkout;
    // The window closes unpaid: every order cancelled, the drawdown lapsed.
    for (const o of first.orders) {
      const row = await m.order(o.id);
      await m.paymentEvent('payments.intent.expired.v1', {
        intentId: row.intentId,
        holdId: row.holdId,
        purposeRef: o.id,
      });
    }
    expect((await drawdowns())[0]!.status).toBe('lapsed');

    // The lender cannot pay the next one: the intent is given up, so the checkout lapses.
    const again = await payWithCredit();
    expect(again.response.status, JSON.stringify(again.error)).toBe(201);
    const second = again.data!.checkout;
    const failed = (await drawdowns()).find((d) => d.checkoutId === second.id)!;
    const { body, headers } = h.lender.webhook([
      { kind: 'disbursal_failed', disbursalRef: failed.partnerDisbursalRef!, reason: 'KYC lapsed' },
    ]);
    const hook = await h.app.inject({
      method: 'POST',
      url: '/v1/webhooks/lending/mock',
      payload: body,
      headers,
    });
    expect(hook.statusCode, hook.body).toBe(200);
    expect((await drawdowns()).find((d) => d.id === failed.id)).toMatchObject({
      status: 'failed',
      failureReason: 'KYC lapsed',
    });
    const intent = [...h.milestonePayments.intents.values()].find(
      (i) => i.intentId === failed.intentId,
    );
    expect(intent?.status).toBe('expired');
    for (const o of second.orders) {
      const row = await m.order(o.id);
      await m.paymentEvent('payments.intent.expired.v1', {
        intentId: row.intentId,
        holdId: row.holdId,
        purposeRef: o.id,
      });
    }
    const [row] = await h.service.db
      .select()
      .from(commerceCheckouts)
      .where(eq(commerceCheckouts.id, second.id));
    expect(row?.status).toBe('lapsed');
    // Neither took anything from the line.
    expect((await overview()).data?.line).toMatchObject({ onTheWayPaise: '0' });
  });
});

describe('the applications a day (R2-70, PAY-1)', () => {
  it('takes five applications of a business a day, withdrawn or not, then 429', async () => {
    await verifiedFirm();
    for (let n = 1; n <= 5; n += 1) {
      const applied = await apply('5000000');
      expect(applied.data?.status, JSON.stringify(applied.error)).toBe('approved');
      const withdrawn = await owner().POST(
        '/v1/orgs/{orgId}/trade-credit/applications/{applicationId}/withdraw',
        { params: { path: { orgId: ORG_T, applicationId: applied.data!.id } } },
      );
      expect(withdrawn.data?.status, JSON.stringify(withdrawn.error)).toBe('withdrawn');
    }
    const sixth = await apply('5000000');
    expect(sixth.response.status).toBe(429);
    expect(sixth.error?.error.code).toBe('FINANCING_TOO_MANY');
  });
});
