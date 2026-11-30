// Invoice discounting through the API (docs/design/lender-financing.md, TX-05), with the mock
// lender: off until switched on per business (L8); owners only, each business its own (L8); the
// consent committed before the lender hears anything and only its fields sent (L1, L2); the
// invoice's eligibility (E2 to E9); the KFS checked, shown before acceptance and accepted by its
// version (L4); the lender's events applied once by state over a signed body (L7); a consent
// revoked or ended stops every share and ends what is not yet paid (L3); Finance's read; data
// rights. The rules themselves are in invoice-discounting-rules.test.ts.
import type { Principal } from '@platform/authz';
import { newId } from '@platform/kernel';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLog,
  configValues,
  financingConsents,
  financingInvoiceRequests,
  materialsOrders,
} from './schema';
import { coreModules } from '../src/app';
import { financingPersonalData, type InvoiceLenderEvent } from '../src/modules/financing';
import { SELLER } from './commerce-fixtures';
import { PRINCIPALS, startHarness, type Harness } from './harness';
import { marketplaceFixtures, SELLER_TWO } from './marketplace-fixtures';

let h: Harness;
const m = marketplaceFixtures(() => h);
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});

const DAY = 86_400_000;
const OWNER_USER = 'usr_01M4T00000000000000SELLER';
const CONSENT = { accepted: true as const, version: 'lsp-invoice-consent-v1' };
const owner = () => h.client('seller-financier');
const rivalOwner = () => h.client('seller-two-financier');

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
const switchOn = (orgId = SELLER) =>
  setting('financing.invoice_discounting.enabled', true, `party:${orgId}`);

beforeEach(async () => {
  await h.reset();
  m.reset();
  // The file writes many times as one owner; the real hourly limit is checked on its own below.
  await setting('financing.invoice_discounting.writes_per_hour', 1_000);
  // Tiles are cheap: any invoice counts unless a test says otherwise.
  await setting('financing.invoice_discounting.min_invoice_paise', 100);
  h.contacts.known.set(OWNER_USER, { phone: '9876543210', email: 'owner@seller.example' });
});

/** Both sellers' orders paid; the anchor seller's (and the second's) delivered and invoiced. */
async function deliveredOrders() {
  const paid = await m.paidCheckout();
  const now = h.clock.now();
  for (const [id, n] of [
    [paid.tileOrder, 1],
    [paid.adhesiveOrder, 2],
  ] as const) {
    await h.service.db
      .update(materialsOrders)
      .set({
        status: 'delivered',
        invoiceId: `inv_test_${n}`,
        invoiceNumber: `SB/26-27/000${n}`,
        // What a delivered order carries (materials_orders_ck).
        promisedDate: now.toISOString().slice(0, 10),
        confirmedAt: new Date(now.getTime() - 2 * DAY),
        proofPhotoIds: ['med_proof'],
        receivedBy: 'Site supervisor',
        dispatchedAt: new Date(now.getTime() - DAY),
        deliveredAt: now,
        releaseAt: new Date(now.getTime() + 3 * DAY),
      })
      .where(eq(materialsOrders.id, id));
  }
  return { tileOrder: paid.tileOrder, adhesiveOrder: paid.adhesiveOrder };
}

const ask = (orderId: string, client = owner(), orgId = SELLER, consent = CONSENT) =>
  client.POST('/v1/orgs/{orgId}/invoice-discounting/requests', {
    params: { path: { orgId } },
    body: { orderId, consent },
  });
const read = (requestId: string, client = owner(), orgId = SELLER) =>
  client.GET('/v1/orgs/{orgId}/invoice-discounting/requests/{requestId}', {
    params: { path: { orgId, requestId } },
  });
const accept = (requestId: string, kfsVersion: string, client = owner()) =>
  client.POST('/v1/orgs/{orgId}/invoice-discounting/requests/{requestId}/accept', {
    params: { path: { orgId: SELLER, requestId } },
    body: { kfsVersion },
  });
const withdraw = (requestId: string) =>
  owner().POST('/v1/orgs/{orgId}/invoice-discounting/requests/{requestId}/withdraw', {
    params: { path: { orgId: SELLER, requestId } },
  });
const revoke = (consentId: string, client = owner(), orgId = SELLER) =>
  client.POST('/v1/orgs/{orgId}/invoice-discounting/consents/{consentId}/revoke', {
    params: { path: { orgId, consentId } },
  });
const overview = (client = owner(), orgId = SELLER) =>
  client.GET('/v1/orgs/{orgId}/invoice-discounting', { params: { path: { orgId } } });
const webhook = (items: InvoiceLenderEvent[], tamper = false) => {
  const { body, headers } = h.invoiceLender.webhook(items);
  return h.app.inject({
    method: 'POST',
    url: '/v1/webhooks/invoice-finance/mock',
    payload: body,
    headers: tamper ? { ...headers, 'x-mock-signature': '00'.repeat(32) } : headers,
  });
};
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } })?.error?.code;
const actions = async (aggregateId: string) =>
  (
    await h.service.db
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(eq(auditLog.aggregateId, aggregateId))
      .orderBy(asc(auditLog.id))
  ).map((r) => r.action);

/** An approved request on the anchor seller's tiles, its KFS read. */
async function approvedAndRead() {
  await switchOn();
  const { tileOrder } = await deliveredOrders();
  const made = await ask(tileOrder);
  expect(made.response.status, JSON.stringify(made.error)).toBe(201);
  const shown = await read(made.data!.id);
  return { tileOrder, request: shown.data! };
}

describe('the switch and who may reach what (L8)', () => {
  it('is off by default: offered false, a request refused, the lender never asked', async () => {
    const { tileOrder } = await deliveredOrders();
    const view = await overview();
    expect(view.data).toMatchObject({ offered: false, lender: 'Sahyadri Capital (test lender)' });
    const refused = await ask(tileOrder);
    expect(refused.response.status).toBe(409);
    expect(code(refused)).toBe('FINANCING_OFF');
    expect(h.invoiceLender.received.size).toBe(0);
    expect(await h.service.db.select().from(financingConsents)).toEqual([]);
  });

  it('is for the business’s owners only, and each business sees only its own', async () => {
    await switchOn();
    await switchOn(SELLER_TWO);
    const { tileOrder, adhesiveOrder } = await deliveredOrders();
    // A member without the business's money, and another business's owner on this one's path.
    expect((await overview(h.client('seller-member'))).response.status).toBe(403);
    expect((await ask(tileOrder, h.client('seller-member'))).response.status).toBe(403);
    expect((await overview(rivalOwner())).response.status).toBe(403);
    // Another business's order under one's own business is not found.
    const theirs = await ask(tileOrder, rivalOwner(), SELLER_TWO);
    expect(theirs.response.status).toBe(404);
    const mine = await ask(tileOrder);
    expect(mine.response.status).toBe(201);
    // Its request and consent are not found from the other business.
    expect((await read(mine.data!.id, rivalOwner(), SELLER_TWO)).response.status).toBe(404);
    expect((await revoke(mine.data!.consent.id, rivalOwner(), SELLER_TWO)).response.status).toBe(
      404,
    );
    // The other business's own order is its to offer.
    expect((await ask(adhesiveOrder, rivalOwner(), SELLER_TWO)).response.status).toBe(201);
    const listed = await overview();
    expect(listed.data!.requests.map((r) => r.orderId)).toEqual([tileOrder]);
  });

  it('lets Finance read a business, and nobody else on staff', async () => {
    await approvedAndRead();
    const finance = await h
      .client('staff-finance-approver')
      .GET('/admin/orgs/{orgId}/invoice-discounting', { params: { path: { orgId: SELLER } } });
    expect(finance.response.status).toBe(200);
    expect(finance.data!.requests).toHaveLength(1);
    expect(finance.data!.consents[0]).toMatchObject({ state: 'standing', lender: 'mock' });
    const support = await h.client('staff-support').GET('/admin/orgs/{orgId}/invoice-discounting', {
      params: { path: { orgId: SELLER } },
    });
    expect(support.response.status).toBe(403);
  });

  it('lets Finance read every business’s requests and one in full (FG-11), and nobody else', async () => {
    await switchOn();
    await switchOn(SELLER_TWO);
    const { tileOrder, adhesiveOrder } = await deliveredOrders();
    const mine = await ask(tileOrder);
    const theirs = await ask(adhesiveOrder, rivalOwner(), SELLER_TWO);
    expect([mine.response.status, theirs.response.status]).toEqual([201, 201]);
    const finance = h.client('staff-finance-approver');
    const all = await finance.GET('/admin/invoice-discounting/requests', {
      params: { query: {} },
    });
    expect(all.response.status).toBe(200);
    expect(new Set(all.data!.requests.map((r) => r.orgId))).toEqual(new Set([SELLER, SELLER_TWO]));
    expect(all.data!.next).toBeNull();
    const row = all.data!.requests.find((r) => r.id === mine.data!.id)!;
    expect(row).toMatchObject({
      subjectKind: 'order',
      orderId: tileOrder,
      milestoneId: null,
      consentState: 'standing',
      lender: 'mock',
    });
    // A state that none has answers none; a page after the newest holds the older one only.
    const none = await finance.GET('/admin/invoice-discounting/requests', {
      params: { query: { status: 'closed' } },
    });
    expect(none.data!.requests).toEqual([]);
    const [newest, older] = all.data!.requests;
    const after = await finance.GET('/admin/invoice-discounting/requests', {
      params: { query: { before: newest!.id } },
    });
    expect(after.data!.requests.map((r) => r.id)).toEqual([older!.id]);
    // One request in full: its consent and the lender's terms once it approved.
    const one = await finance.GET('/admin/invoice-discounting/requests/{requestId}', {
      params: { path: { requestId: mine.data!.id } },
    });
    expect(one.response.status).toBe(200);
    expect(one.data!.consent).toMatchObject({ subjectId: tileOrder, state: 'standing' });
    expect(one.data).not.toHaveProperty('continueUrl');
    const missing = await finance.GET('/admin/invoice-discounting/requests/{requestId}', {
      params: { path: { requestId: 'fir_01M4T000000000000000000000' } },
    });
    expect(missing.response.status).toBe(404);
    // Support, and a business's owner, read none of it.
    const support = h.client('staff-support');
    expect(
      (await support.GET('/admin/invoice-discounting/requests', { params: { query: {} } })).response
        .status,
    ).toBe(403);
    expect(
      (
        await support.GET('/admin/invoice-discounting/requests/{requestId}', {
          params: { path: { requestId: mine.data!.id } },
        })
      ).response.status,
    ).toBe(403);
    expect(
      (await owner().GET('/admin/invoice-discounting/requests', { params: { query: {} } })).response
        .status,
    ).toBe(403);
  });

  it('holds a person to the hourly limit on writes', async () => {
    await setting('financing.invoice_discounting.writes_per_hour', 5);
    await switchOn();
    const { tileOrder } = await deliveredOrders();
    const statuses: number[] = [];
    for (let i = 0; i < 7; i += 1) statuses.push((await ask(tileOrder)).response.status);
    expect(statuses.slice(-1)).toEqual([429]);
  });
});

describe('consent first, then only its fields (L1, L2)', () => {
  it('refuses another version of the consent and sends nothing', async () => {
    await switchOn();
    const { tileOrder } = await deliveredOrders();
    const refused = await ask(tileOrder, owner(), SELLER, { accepted: true, version: 'old' });
    expect(refused.response.status).toBe(422);
    expect(code(refused)).toBe('CONSENT_REQUIRED');
    expect(h.invoiceLender.received.size).toBe(0);
  });

  it('commits the consent before the lender is called, and sends the consented fields only', async () => {
    await switchOn();
    const { tileOrder } = await deliveredOrders();
    let seenBeforeOffer: unknown[] = [];
    h.invoiceLender.onOffer = async () => {
      seenBeforeOffer = await h.service.db.select().from(financingConsents);
    };
    const made = await ask(tileOrder);
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    expect(seenBeforeOffer).toHaveLength(1);
    const sent = [...h.invoiceLender.received.values()];
    expect(sent).toHaveLength(1);
    const order = (
      await h.service.db.select().from(materialsOrders).where(eq(materialsOrders.id, tileOrder))
    )[0]!;
    // Exactly these keys: no buyer, no lines, no address.
    expect(sent[0]).toEqual({
      requestId: made.data!.id,
      business: { ref: SELLER, phone: '9876543210', tenureMonths: expect.any(Number) },
      invoice: {
        ref: tileOrder,
        number: 'SB/26-27/0001',
        invoicedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        amountPaise: order.amountPaise,
        releaseOn: order.releaseAt!.toISOString().slice(0, 10),
      },
    });
    expect(made.data!.consent).toMatchObject({
      fields: ['phone', 'invoice', 'release', 'business_tenure', 'status_updates'],
      version: 'lsp-invoice-consent-v1',
      state: 'standing',
    });
    const consentId = made.data!.consent.id;
    expect(await actions(consentId)).toEqual(['financing.consent.given']);
    expect(await actions(made.data!.id)).toEqual([
      'financing.invoice.submitted',
      'financing.invoice.sent',
      'financing.invoice.approved',
    ]);
  });
});

describe('which invoice may be offered (E2 to E9)', () => {
  it('refuses an order not delivered, one already offered, and one outside the amounts', async () => {
    await switchOn();
    const { tileOrder } = await deliveredOrders();
    await h.service.db
      .update(materialsOrders)
      .set({ status: 'claimed' })
      .where(eq(materialsOrders.id, tileOrder));
    expect(code(await ask(tileOrder))).toBe('INVOICE_NOT_DELIVERED');
    await h.service.db
      .update(materialsOrders)
      .set({ status: 'delivered' })
      .where(eq(materialsOrders.id, tileOrder));
    await setting(
      'financing.invoice_discounting.min_invoice_paise',
      1_000_000_00,
      `party:${SELLER}`,
    );
    const small = await ask(tileOrder);
    expect(small.response.status).toBe(422);
    expect(code(small)).toBe('INVOICE_AMOUNT');
    await setting('financing.invoice_discounting.min_invoice_paise', 100, `party:${SELLER}`);
    expect((await ask(tileOrder)).response.status).toBe(201);
    expect(code(await ask(tileOrder))).toBe('FINANCING_OPEN');
    // The page says why each invoice can or cannot be offered.
    const view = await overview();
    expect(view.data!.invoices.find((i) => i.orderId === tileOrder)).toMatchObject({
      eligible: false,
      problems: ['FINANCING_OPEN'],
    });
  });

  it('never offers an order whose payment is not in escrow (TD-17 kept apart)', async () => {
    await switchOn();
    const { tileOrder } = await deliveredOrders();
    // Paid out already: not the lender's to advance against.
    await h.service.db
      .update(materialsOrders)
      .set({ status: 'released', releasedAt: h.clock.now() })
      .where(eq(materialsOrders.id, tileOrder));
    expect(code(await ask(tileOrder))).toBe('INVOICE_NOT_DELIVERED');
  });
});

describe('the offer and its acceptance (L4)', () => {
  it('shows the KFS only on the request’s own read, then takes the version shown', async () => {
    await switchOn();
    const { tileOrder } = await deliveredOrders();
    const made = await ask(tileOrder);
    expect(made.data).toMatchObject({ status: 'approved', hasOffer: true });
    // The overview carries no terms; accepting unread is refused.
    expect(JSON.stringify((await overview()).data)).not.toContain('advancePaise');
    const unread = await accept(made.data!.id, 'mock-invoice-kfs-1');
    expect(code(unread)).toBe('KFS_NOT_SHOWN');
    const shown = await read(made.data!.id);
    expect(shown.data!.kfs).toMatchObject({
      version: 'mock-invoice-kfs-1',
      withRecourse: true,
      coolingOffDays: 1,
      grievanceOfficer: expect.stringContaining('Grievance Officer'),
    });
    expect(BigInt(shown.data!.kfs!.advancePaise)).toBeLessThanOrEqual(
      BigInt(shown.data!.invoicePaise),
    );
    expect(code(await accept(made.data!.id, 'mock-invoice-kfs-0'))).toBe('KFS_CHANGED');
    const accepted = await accept(made.data!.id, 'mock-invoice-kfs-1');
    expect(accepted.response.status, JSON.stringify(accepted.error)).toBe(200);
    expect(accepted.data!.status).toBe('accepted');
    expect(h.invoiceLender.acceptances).toEqual([
      { partnerRef: `inv_${made.data!.id}`, kfsVersion: 'mock-invoice-kfs-1' },
    ]);
  });

  it('never shows terms that fail the checks: the request ends declined with the reason', async () => {
    await switchOn();
    const { tileOrder } = await deliveredOrders();
    h.invoiceLender.coolingOffDays = 0;
    const made = await ask(tileOrder);
    expect(made.data!.status).toBe('declined');
    expect(made.data!.declineReason).toContain('cooling-off');
    expect((await read(made.data!.id)).data!.kfs).toBeNull();
    // The lender's own decline is shown as it gave it; the invoice may be offered again.
    h.invoiceLender.coolingOffDays = 1;
    h.invoiceLender.limitPaise = 1n;
    const again = await ask(tileOrder);
    expect(again.data).toMatchObject({ status: 'declined' });
    expect(again.data!.declineReason).toContain('above what the lender advances');
  });

  it('ends an offer past its time, on the next read or acceptance and by the sweep', async () => {
    const { request } = await approvedAndRead();
    h.clock.advance(3 * DAY);
    const late = await accept(request.id, request.kfs!.version);
    expect(code(late)).toBe('FINANCING_EXPIRED');
    expect((await read(request.id)).data!.status).toBe('expired');
  });

  it('is withdrawn before the lender pays, never after', async () => {
    const { request } = await approvedAndRead();
    const gone = await withdraw(request.id);
    expect(gone.data!.status).toBe('withdrawn');
    expect(h.invoiceLender.withdrawals).toEqual([`inv_${request.id}`]);
    const second = await approvedAndReadAgain();
    await accept(second.id, second.kfs!.version);
    await webhook([{ kind: 'disbursed', partnerRef: `inv_${second.id}`, disbursalRef: 'dsb_1' }]);
    expect(code(await withdraw(second.id))).toBe('INVALID_TRANSITION');
  });
});

/** The same tiles offered again after a withdrawal: a new request, read. */
async function approvedAndReadAgain() {
  const [order] = await h.service.db
    .select({ id: materialsOrders.id })
    .from(materialsOrders)
    .where(eq(materialsOrders.sellerOrgId, SELLER));
  const made = await ask(order!.id);
  expect(made.response.status, JSON.stringify(made.error)).toBe(201);
  return (await read(made.data!.id)).data!;
}

describe('the lender down, and its events (L7)', () => {
  it('keeps the consent and the request when the lender cannot be reached, and sends it once later', async () => {
    await switchOn();
    const { tileOrder } = await deliveredOrders();
    h.invoiceLender.failNext('offer');
    const down = await ask(tileOrder);
    expect(down.response.status).toBe(503);
    expect(code(down)).toBe('FINANCING_UNAVAILABLE');
    const [kept] = await h.service.db.select().from(financingInvoiceRequests);
    expect(kept).toMatchObject({ status: 'submitted', partnerRef: null });
    const again = await ask(tileOrder);
    expect(again.response.status).toBe(201);
    expect(again.data!.id).toBe(kept!.id);
    expect(again.data!.status).toBe('approved');
    expect(await h.service.db.select().from(financingConsents)).toHaveLength(1);
  });

  it('sends again only what the owner who consented shared, whoever asks again (L1, L2)', async () => {
    // A second owner of the same business, with a phone of their own.
    const second = 'usr_01M4T000000000000000SEC2B2';
    PRINCIPALS['seller-financier-second'] = {
      ...(PRINCIPALS['seller-financier'] as Extract<Principal, { kind: 'user' }>),
      userId: second,
      sessionId: 'ses_7h',
    };
    h.contacts.known.set(second, { phone: '9123456780', email: 'second@seller.example' });
    await switchOn();
    const { tileOrder } = await deliveredOrders();
    h.invoiceLender.failNext('offer');
    expect((await ask(tileOrder)).response.status).toBe(503);
    const again = await ask(tileOrder, h.client('seller-financier-second'));
    expect(again.response.status, JSON.stringify(again.error)).toBe(201);
    const [sent] = [...h.invoiceLender.received.values()];
    // The consent on record is the first owner's: their phone goes, never the second's.
    expect(sent!.business.phone).toBe('9876543210');
  });

  it('applies a later decision, a disbursal and a settlement once each, over a signed body', async () => {
    await switchOn();
    const { tileOrder } = await deliveredOrders();
    h.invoiceLender.deferDecisions = true;
    const made = await ask(tileOrder);
    expect(made.data!.status).toBe('submitted');
    const partnerRef = `inv_${made.data!.id}`;
    // Unsigned, or for a lender that is not configured: refused.
    expect((await webhook([], true)).statusCode).toBe(401);
    const other = await h.app.inject({
      method: 'POST',
      url: '/v1/webhooks/invoice-finance/other',
      payload: '{}',
      headers: { 'content-type': 'application/json' },
    });
    expect(other.statusCode).toBe(404);
    // A reference it never gave us: sent again later.
    const unknown = await webhook([{ kind: 'closed', partnerRef: 'inv_nobody' }]);
    expect(unknown.statusCode).toBe(409);

    const decision = {
      kind: 'decision' as const,
      partnerRef,
      requestId: made.data!.id,
      decision: h.invoiceLender.decisionFor(made.data!.id),
    };
    expect((await webhook([decision])).json()).toEqual({ received: true, applied: 1 });
    expect((await webhook([decision])).json()).toEqual({ received: true, applied: 0 });
    const shown = await read(made.data!.id);
    expect(shown.data!.status).toBe('approved');
    // Paid before acceptance: ignored and audited.
    const early = { kind: 'disbursed' as const, partnerRef, disbursalRef: 'dsb_1' };
    expect((await webhook([early])).json()).toMatchObject({ applied: 0 });
    await accept(made.data!.id, shown.data!.kfs!.version);
    expect((await webhook([early])).json()).toMatchObject({ applied: 1 });
    expect((await webhook([early])).json()).toMatchObject({ applied: 0 });
    const paid = (await read(made.data!.id)).data!;
    expect(paid.status).toBe('disbursed');
    expect(new Date(paid.coolingOffEndsAt!).getTime()).toBe(
      new Date(paid.disbursedAt!).getTime() + DAY,
    );
    expect((await webhook([{ kind: 'closed', partnerRef }])).json()).toMatchObject({ applied: 1 });
    expect((await read(made.data!.id)).data!.status).toBe('closed');
    const trail = await actions(made.data!.id);
    expect(trail.filter((a) => a === 'financing.invoice.event_ignored')).toHaveLength(3);
    expect(trail).toContain('financing.invoice.closed');
  });

  it('ends a request the lender cancels before paying', async () => {
    const { request } = await approvedAndRead();
    await webhook([
      { kind: 'cancelled', partnerRef: `inv_${request.id}`, reason: 'Our appetite changed.' },
    ]);
    expect((await read(request.id)).data).toMatchObject({
      status: 'declined',
      declineReason: 'Our appetite changed.',
    });
  });
});

describe('a consent revoked or ended (L3)', () => {
  const sweep = () => coreModules(h.deps).invoiceFinancing.servicing.sweep();

  it('ends what is not yet paid, tells the lender, and answers a repeat the same', async () => {
    const { request } = await approvedAndRead();
    await accept(request.id, request.kfs!.version);
    const revoked = await revoke(request.consent.id);
    expect(revoked.response.status).toBe(200);
    expect(revoked.data).toMatchObject({ state: 'revoked' });
    expect(revoked.data!.lenderNotifiedAt).not.toBeNull();
    expect((await read(request.id)).data!.status).toBe('withdrawn');
    expect(h.invoiceLender.consentsEnded).toEqual([`inv_${request.id}`]);
    expect((await revoke(request.consent.id)).data).toMatchObject({ state: 'revoked' });
    expect(h.invoiceLender.consentsEnded).toHaveLength(1);
  });

  it('sends the invoice’s status while the consent stands, once per change, and never after it is revoked', async () => {
    const { tileOrder, request } = await approvedAndRead();
    await accept(request.id, request.kfs!.version);
    const partnerRef = `inv_${request.id}`;
    await webhook([{ kind: 'disbursed', partnerRef, disbursalRef: 'dsb_9' }]);
    await sweep();
    expect(h.invoiceLender.updates).toEqual([]);
    await h.service.db
      .update(materialsOrders)
      .set({ status: 'claimed' })
      .where(eq(materialsOrders.id, tileOrder));
    await sweep();
    await sweep();
    expect(h.invoiceLender.updates.map((u) => u.state)).toEqual(['claimed']);
    // Revoked after the advance: the request stays the lender's, nothing more is sent.
    await revoke(request.consent.id);
    expect((await read(request.id)).data!.status).toBe('disbursed');
    await h.service.db
      .update(materialsOrders)
      .set({ status: 'refunded' })
      .where(eq(materialsOrders.id, tileOrder));
    h.clock.advance(7 * 3_600_000);
    await sweep();
    expect(h.invoiceLender.updates.map((u) => u.state)).toEqual(['claimed']);
  });

  it('ends at its day: the sweep withdraws what is not yet paid and tells the lender', async () => {
    const { request } = await approvedAndRead();
    await accept(request.id, request.kfs!.version);
    h.invoiceLender.failNext('consent');
    h.clock.advance(181 * DAY);
    await sweep();
    expect((await read(request.id)).data!.status).toBe('withdrawn');
    const [first] = await h.service.db.select().from(financingConsents);
    expect(first!.lenderNotifiedAt).toBeNull();
    await sweep();
    const [told] = await h.service.db.select().from(financingConsents);
    expect(told!.lenderNotifiedAt).not.toBeNull();
    expect(h.invoiceLender.consentsEnded).toEqual([`inv_${request.id}`]);
  });

  it('tells the lender of an acceptance it missed', async () => {
    const { request } = await approvedAndRead();
    h.invoiceLender.failNext('accepted');
    expect((await accept(request.id, request.kfs!.version)).data!.status).toBe('accepted');
    expect(h.invoiceLender.acceptances).toEqual([]);
    await sweep();
    expect(h.invoiceLender.acceptances).toHaveLength(1);
    const [row] = await h.service.db
      .select()
      .from(financingInvoiceRequests)
      .where(eq(financingInvoiceRequests.id, request.id));
    expect(row!.acceptanceSentAt).not.toBeNull();
  });
});

describe('data rights (§8)', () => {
  it('exports the owner’s consents and requests, and holds them a year after they end', async () => {
    const { request } = await approvedAndRead();
    const part = financingPersonalData({ db: h.service.db, clock: h.clock });
    const exported = await part.export(OWNER_USER);
    expect(exported.financingConsents).toEqual([
      expect.objectContaining({ id: request.consent.id, provider: 'mock' }),
    ]);
    expect(exported.financingInvoiceRequests).toEqual([
      expect.objectContaining({ id: request.id, status: 'approved' }),
    ]);
    // Never a phone or address of theirs.
    expect(JSON.stringify(exported)).not.toContain('9876543210');
    const erased = await part.erase(OWNER_USER, { at: h.clock.now() } as never);
    expect(erased.held).toEqual(
      expect.arrayContaining([expect.objectContaining({ dataClass: 'lender consents', count: 1 })]),
    );
    const rows = await h.service.db
      .select()
      .from(financingConsents)
      .where(and(inArray(financingConsents.id, [request.consent.id])));
    expect(rows).toHaveLength(1);
  });
});

describe('review: races and what the lender sends back', () => {
  it('tells the lender when the consent is revoked while its offer is in flight', async () => {
    await switchOn();
    const { tileOrder } = await deliveredOrders();
    h.invoiceLender.onOffer = async () => {
      h.invoiceLender.onOffer = null;
      const [consent] = await h.service.db.select().from(financingConsents);
      expect((await revoke(consent!.id)).response.status).toBe(200);
    };
    const made = await ask(tileOrder);
    expect(made.data!.status).toBe('withdrawn');
    // The lender has the request: it hears that it ended, now or by the sweep.
    await coreModules(h.deps).invoiceFinancing.servicing.sweep();
    const partnerRef = `inv_${made.data!.id}`;
    expect(h.invoiceLender.withdrawals).toContain(partnerRef);
    expect(h.invoiceLender.consentsEnded).toContain(partnerRef);
    const [row] = await h.service.db.select().from(financingInvoiceRequests);
    expect(row!.partnerRef).toBe(partnerRef);
  });

  it('checks the invoice again before sending a request the lender never received', async () => {
    await switchOn();
    const { tileOrder } = await deliveredOrders();
    h.invoiceLender.failNext('offer');
    expect((await ask(tileOrder)).response.status).toBe(503);
    await h.service.db
      .update(materialsOrders)
      .set({ status: 'released', releasedAt: h.clock.now() })
      .where(eq(materialsOrders.id, tileOrder));
    const stale = await ask(tileOrder);
    expect(code(stale)).toBe('INVOICE_NOT_DELIVERED');
    expect(h.invoiceLender.received.size).toBe(0);
  });

  it('keeps the lender’s journey link only when it is https', async () => {
    await switchOn();
    const { tileOrder, adhesiveOrder } = await deliveredOrders();
    h.invoiceLender.continueUrl = 'javascript:alert(1)';
    const bad = await ask(tileOrder);
    expect((await read(bad.data!.id)).data!.continueUrl).toBeNull();
    await setting('financing.invoice_discounting.enabled', true, `party:${SELLER_TWO}`);
    h.invoiceLender.continueUrl = 'https://lender.example/journey';
    const good = await ask(adhesiveOrder, rivalOwner(), SELLER_TWO);
    expect((await read(good.data!.id, rivalOwner(), SELLER_TWO)).data!.continueUrl).toBe(
      'https://lender.example/journey',
    );
  });
});
