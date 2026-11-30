// FG-03 MSME 45-day payments (docs/design/msme-payments.md), on Postgres with the harness: a
// supplier with a Udyam number cannot give more than 15 days without a written agreement or 45
// with one (MP1), and its default days are capped; a supplier without one is not capped; the
// written agreement is part of the terms the buyer accepts; an order placed on an account whose
// days predate the Udyam number falls due within the cap (MP2); the buyer is warned before the due
// day even when the supplier switched its reminders off (MP4); and the buyer's and the supplier's
// lists of MSME dues, with where each stands for income tax (MP5, MP6), each party's own only.
import { randomUUID } from 'node:crypto';
import { newId } from '@platform/kernel';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  commerceSupplierCreditEntries,
  configValues,
  materialsOrders,
  networkParties,
  outboxEvents,
} from './schema';
import { SELLER, SITE } from './commerce-fixtures';
import { ORG_T, startHarness, type Harness } from './harness';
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
  h.checkoutPayments.processing.clear();
  h.checkoutPayments.down = false;
});

type Client = ReturnType<Harness['client']>;
type Res<T> = { response: Response; error?: unknown; data?: T };
const UDYAM = 'UDYAM-KA-01-0012345';

const db = () => h.service.db;
const owner = () => h.client('trade-owner');
const supplier = () => h.client('seller-credit');
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;
const details = (res: { error?: unknown }) =>
  (res.error as { error?: { details?: Record<string, unknown> } } | undefined)?.error?.details ??
  {};
const call = <T>(who: Client, method: 'GET' | 'POST' | 'PUT', path: string, params: object = {}) =>
  (who[method] as (p: string, o: unknown) => Promise<Res<T>>).call(who, path, params);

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
  termsDays: number;
  termsVersion: number;
  accepted: boolean;
  writtenAgreement: boolean;
  udyamNumber: string | null;
  msmeMaxDays: number | null;
}
interface Due {
  entryId: string;
  orderId: string;
  counterpartyName: string | null;
  udyamNumber: string;
  writtenAgreement: boolean;
  termsDays: number;
  owedPaise: string;
  deliveredOn: string;
  dueOn: string;
  standing: string;
  daysPastDue: number;
  deduction: string;
  purchaseYear: string;
  yearEndsOn: string;
}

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

/** The seller's party gives its Udyam number, as Seller Hub's profile records it (CP3). */
async function udyam(value: string | null = UDYAM) {
  const rows = await db()
    .update(networkParties)
    .set({ udyamNumber: value })
    .where(eq(networkParties.orgId, SELLER))
    .returning();
  expect(rows).toHaveLength(1);
}

const putAccount = (body: Record<string, unknown>) =>
  call<Account>(supplier(), 'PUT', '/v1/orgs/{orgId}/credit-accounts/{buyerOrgId}', {
    params: { path: { orgId: SELLER, buyerOrgId: ORG_T } },
    body,
  });
const acceptTerms = (accountId: string) =>
  call<Account>(owner(), 'POST', '/v1/orgs/{orgId}/supplier-credit/{accountId}/accept', {
    params: { path: { orgId: ORG_T, accountId } },
  });
const buyerDues = () =>
  call<{ dues: Due[] }>(owner(), 'GET', '/v1/orgs/{orgId}/supplier-credit/msme-dues', {
    params: { path: { orgId: ORG_T } },
  });
const sellerDues = (who: Client = supplier(), orgId = SELLER) =>
  call<{ dues: Due[] }>(who, 'GET', '/v1/orgs/{orgId}/credit-accounts/msme-dues', {
    params: { path: { orgId } },
  });

/** The firm verified, the seller's goods in its cart (which registers the seller), credit on. */
async function setUp(udyamNumber: string | null = UDYAM) {
  await verifiedFirm();
  const set = await m.market();
  await m.addToCart(set.tiles, 10, set.tileOffer);
  const chosen = await owner().PUT('/v1/cart/buyer', { body: { orgId: ORG_T } });
  expect(chosen.response.status, JSON.stringify(chosen.error)).toBe(200);
  if (udyamNumber) await udyam(udyamNumber);
  await setting('commerce.supplier_credit.enabled', true);
  const offered = await call(supplier(), 'PUT', '/v1/orgs/{orgId}/credit-offer', {
    params: { path: { orgId: SELLER } },
    body: { offered: true },
  });
  expect(offered.response.status).toBe(200);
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
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!.checkout.orders[0]!.id;
}

async function deliveredOn(orderId: string, at: string) {
  await db()
    .update(materialsOrders)
    .set({ deliveredAt: new Date(at) })
    .where(eq(materialsOrders.id, orderId));
  await m.commerce().supplierCredit.sweep();
}

const entryRows = () =>
  db()
    .select()
    .from(commerceSupplierCreditEntries)
    .orderBy(asc(commerceSupplierCreditEntries.createdAt));
const reminders = async () =>
  (
    await db()
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.type, 'commerce.supplier_credit.reminder.v1'))
  ).map((e) => (e.envelope as { data: Record<string, unknown> }).data);

describe('the days an MSME supplier may give (MP1)', () => {
  it('refuses more than 15 days without a written agreement and 45 with one', async () => {
    await setUp();
    const long = await putAccount({ limitPaise: '5000000', termsDays: 30 });
    expect(long.response.status).toBe(422);
    expect(code(long)).toBe('SUPPLIER_CREDIT_MSME_DAYS');
    expect(details(long)).toEqual({ maxDays: 15, writtenAgreement: false });

    const written = await putAccount({
      limitPaise: '5000000',
      termsDays: 46,
      writtenAgreement: true,
    });
    expect(details(written)).toEqual({ maxDays: 45, writtenAgreement: true });

    const opened = await putAccount({
      limitPaise: '5000000',
      termsDays: 45,
      writtenAgreement: true,
    });
    expect(opened.response.status, JSON.stringify(opened.error)).toBe(200);
    expect(opened.data).toMatchObject({
      termsDays: 45,
      writtenAgreement: true,
      udyamNumber: UDYAM,
      msmeMaxDays: 45,
    });

    // Taking the agreement back with 45 days is refused; with 15 it is new terms to accept again.
    expect(code(await putAccount({ writtenAgreement: false }))).toBe('SUPPLIER_CREDIT_MSME_DAYS');
    await acceptTerms(opened.data!.id);
    const changed = await putAccount({ writtenAgreement: false, termsDays: 15 });
    expect(changed.data).toMatchObject({
      termsDays: 15,
      writtenAgreement: false,
      msmeMaxDays: 15,
      termsVersion: opened.data!.termsVersion + 1,
      accepted: false,
    });
  });

  it('opens with the default days capped, and follows the settings', async () => {
    await setUp();
    const opened = await putAccount({ limitPaise: '5000000' });
    expect(opened.data).toMatchObject({ termsDays: 15, msmeMaxDays: 15 });

    await setting('commerce.msme_payments.max_days_without_agreement', 20);
    expect((await putAccount({ termsDays: 20 })).response.status).toBe(200);
    await setting('commerce.msme_payments.enabled', false);
    const free = await putAccount({ termsDays: 90 });
    expect(free.data).toMatchObject({ termsDays: 90, msmeMaxDays: null });
  });

  it('does not cap a supplier without a Udyam number', async () => {
    await setUp(null);
    const opened = await putAccount({ limitPaise: '5000000', termsDays: 90 });
    expect(opened.response.status, JSON.stringify(opened.error)).toBe(200);
    expect(opened.data).toMatchObject({ termsDays: 90, udyamNumber: null, msmeMaxDays: null });
  });
});

describe('an order on an MSME supplier’s credit (MP2)', () => {
  it('falls due within the cap when the account’s days predate the Udyam number', async () => {
    await setUp(null);
    const opened = await putAccount({ limitPaise: '5000000', termsDays: 60 });
    await acceptTerms(opened.data!.id);
    await udyam();
    // A pause or a new limit leaves days the supplier set before; only new days are checked.
    expect((await putAccount({ limitPaise: '6000000' })).response.status).toBe(200);
    await acceptTerms(opened.data!.id);

    const cart = await call<{ termsDays: number }>(owner(), 'GET', '/v1/cart/supplier-credit');
    expect(cart.data?.termsDays).toBe(15);
    const orderId = await placeOnCredit();
    await deliveredOn(orderId, '2026-10-20T08:00:00.000Z');
    const [entry] = await entryRows();
    expect(entry).toMatchObject({
      termsDays: 15,
      udyamNumber: UDYAM,
      writtenAgreement: false,
      deliveredOn: '2026-10-20',
      dueOn: '2026-11-04',
    });
  });

  it('keeps the account’s days and no Udyam number for a supplier without one', async () => {
    await setUp(null);
    const opened = await putAccount({ limitPaise: '5000000', termsDays: 30 });
    await acceptTerms(opened.data!.id);
    await placeOnCredit();
    const [entry] = await entryRows();
    expect(entry).toMatchObject({ termsDays: 30, udyamNumber: null });
    expect((await buyerDues()).data?.dues).toEqual([]);
  });
});

describe('the warning before the due day (MP4)', () => {
  it('warns the buyer once, 5 days before, even with the supplier’s reminders off', async () => {
    await setUp();
    const opened = await putAccount({ limitPaise: '5000000', termsDays: 15 });
    await acceptTerms(opened.data!.id);
    await setting('commerce.supplier_credit.reminders_enabled', false, `party:${SELLER}`);
    const orderId = await placeOnCredit();
    await deliveredOn(orderId, '2026-10-20T08:00:00.000Z');
    h.milestonePayments.viewsOn = true;

    h.clock.set(new Date('2026-10-29T05:00:00.000Z'));
    await m.commerce().supplierCredit.sweep();
    expect(await reminders()).toEqual([]);
    h.clock.set(new Date('2026-10-30T05:00:00.000Z'));
    await m.commerce().supplierCredit.sweep();
    await m.commerce().supplierCredit.sweep();
    expect(await reminders()).toMatchObject([
      { offsetDays: -5, overdue: false, msme: true, dueOn: '2026-11-04' },
    ]);
    // The supplier's own days stay off: nothing on the day or after.
    h.clock.set(new Date('2026-11-10T05:00:00.000Z'));
    await m.commerce().supplierCredit.sweep();
    expect(await reminders()).toHaveLength(1);
  });
});

describe('MSME dues (MP5, MP6)', () => {
  it('lists the buyer’s and the supplier’s open MSME orders with where each stands for income tax', async () => {
    await setUp();
    const opened = await putAccount({
      limitPaise: '5000000',
      termsDays: 45,
      writtenAgreement: true,
    });
    await acceptTerms(opened.data!.id);
    const orderId = await placeOnCredit();
    // Not delivered: no due day yet, so not listed.
    expect((await buyerDues()).data?.dues).toEqual([]);
    await deliveredOn(orderId, '2027-02-10T08:00:00.000Z');

    h.clock.set(new Date('2027-03-20T05:00:00.000Z'));
    const [inTime] = (await buyerDues()).data!.dues;
    expect(inTime).toMatchObject({
      orderId,
      udyamNumber: UDYAM,
      writtenAgreement: true,
      termsDays: 45,
      deliveredOn: '2027-02-10',
      dueOn: '2027-03-27',
      standing: 'not_due',
      daysPastDue: 0,
      deduction: 'in_time',
      purchaseYear: '2026-27',
      yearEndsOn: '2027-03-31',
    });
    expect(BigInt(inTime!.owedPaise)).toBeGreaterThan(0n);

    h.clock.set(new Date('2027-03-30T05:00:00.000Z'));
    expect((await buyerDues()).data!.dues[0]).toMatchObject({
      standing: 'overdue',
      daysPastDue: 3,
      deduction: 'late',
    });
    h.clock.set(new Date('2027-04-02T05:00:00.000Z'));
    const seller = (await sellerDues()).data!.dues;
    expect(seller).toHaveLength(1);
    expect(seller[0]).toMatchObject({ orderId, deduction: 'moved', daysPastDue: 6 });
    expect(seller[0]!.counterpartyName).not.toBeNull();
  });

  it('shows each party only its own, and asks the routes’ permissions', async () => {
    await setUp();
    const opened = await putAccount({ limitPaise: '5000000', termsDays: 15 });
    await acceptTerms(opened.data!.id);
    await deliveredOn(await placeOnCredit(), '2026-10-20T08:00:00.000Z');
    expect((await sellerDues()).data!.dues).toHaveLength(1);
    // Another seller reads its own list: none of these.
    const other = await sellerDues(h.client('seller-two-owner'), 'org_01M4T00000000000000000SEC2');
    expect([200, 403]).toContain(other.response.status);
    expect(other.data?.dues ?? []).toEqual([]);
    // The supplier cannot read the buyer's list, nor a member without money the seller's.
    const asSupplier = await call(supplier(), 'GET', '/v1/orgs/{orgId}/supplier-credit/msme-dues', {
      params: { path: { orgId: ORG_T } },
    });
    expect(asSupplier.response.status).toBe(403);
    const member = await sellerDues(h.client('seller-member'));
    expect(member.response.status).toBe(403);
  });
});
