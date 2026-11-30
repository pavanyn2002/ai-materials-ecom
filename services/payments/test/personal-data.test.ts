// Payments' part of self-service data rights (docs/design/data-rights.md §4.2, §6, §8 Payments):
// the export holds the customer's rows and nobody else's, open money blocks erasure, and erasure
// replaces the name on their invoices and erases their webhook bodies while every invoice total,
// account balance and the trial balance stay the same to the paisa.
import { randomUUID } from 'node:crypto';
import type { Principal } from '@platform/authz';
import {
  ERASED_NAME,
  ErasureBlockers,
  ErasureOutcome,
  HOLD_REASONS,
  PersonalDataExport,
} from '@platform/contracts/data-rights';
import { asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import {
  auditLog,
  invoices,
  ledgerAccounts,
  payouts,
  postings,
  providerEvents,
  refunds,
} from '../src/db/schema';
import { trialBalance } from '../src/ledger/journal';
import { activePayee, balance, fundedHold, refundHold, releaseHold, WORKED } from './fixtures';
import { CUSTOMER, OTHER_CUSTOMER, PRINCIPALS, startHarness, type Harness } from './harness';

/** core-api's privacy module and the principals it must not be confused with. */
const LOCAL: Record<string, Principal> = {
  'svc-privacy': {
    kind: 'service',
    clientId: 'svc_core_api',
    permissions: ['privacy:data:export', 'privacy:data:erase'],
  },
  'svc-privacy-export': {
    kind: 'service',
    clientId: 'svc_core_api',
    permissions: ['privacy:data:export'],
  },
  /** Staff never call a part, whatever they hold (data-rights.md I1). */
  'staff-privacy': {
    kind: 'staff',
    userId: 'usr_01M4T000000000000000PRVCY1',
    sessionId: 'ses_9',
    roles: ['support'],
    permissions: ['privacy:data:export', 'privacy:data:erase'],
  },
};

let h: Harness;
let app: Awaited<ReturnType<typeof buildApp>>;

beforeAll(async () => {
  h = await startHarness();
  app = await buildApp(
    {
      ...h.deps,
      auth: { authenticate: async (token) => LOCAL[token] ?? PRINCIPALS[token] ?? null },
    },
    h.services,
  );
});
afterAll(async () => {
  await app?.close();
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const call = (
  method: 'GET' | 'POST',
  url: string,
  token: string,
  payload?: Record<string, unknown>,
) =>
  app.inject({
    method,
    url,
    headers: { authorization: `Bearer ${token}` },
    ...(payload ? { payload } : {}),
  });

const SELLER = 'org_01M4T000000000000000SEKKR1';
const SELLER_GSTIN = '29AAECK1234M1Z2';
const SUPPLIER = {
  gstin: SELLER_GSTIN,
  name: 'Kaveri Building Supplies Pvt Ltd',
  address: '14 Old Madras Road, Bengaluru, Karnataka 560016',
};
/** Sole proprietors buying on trade accounts: their names are on their invoices. */
const BUYER_A = {
  name: 'Meera Rao Interiors',
  gstin: '29ABCPR1234K1Z9',
  address: '4 Lavelle Road, Bengaluru, KA 560001',
};
const BUYER_B = {
  name: 'Arjun Nair Designs',
  gstin: '29AAKPN5678L1Z3',
  address: '22 Church Street, Bengaluru, KA 560001',
};

/** 10 boxes of tiles at ₹1,000 and 5 bags of adhesive at ₹400, both at 18%: ₹14,160. */
const LINES = [
  {
    description: 'Vitrified floor tile 600×600 (SKU TILE-600-GRY)',
    hsnCode: '690721',
    quantity: '10',
    unit: 'BOX',
    taxablePaise: '1000000',
    gstRateBps: 1800,
    gstPaise: '180000',
  },
  {
    description: 'Tile adhesive 20 kg (SKU ADH-20)',
    hsnCode: '3214',
    quantity: '5',
    unit: 'BAG',
    taxablePaise: '200000',
    gstRateBps: 1800,
    gstPaise: '36000',
  },
];
const ORDER_TOTAL = 1_416_000n;
const TWO_BOXES = [{ lineNo: 1, quantity: '2', taxablePaise: '200000', gstPaise: '36000' }];

async function activeSeller() {
  const res = await h.client('svc-vendor-network').POST('/v1/sub-merchants', {
    body: {
      partyRef: SELLER,
      partyKind: 'seller',
      businessType: 'private_limited',
      legalName: SUPPLIER.name,
      pan: 'AAECK1234M',
      gstin: SELLER_GSTIN,
      gstClassification: 'registered',
      email: 'accounts@kaveri.example',
      bank: { accountNumber: '000987654321', ifsc: 'HDFC0001234', holderName: SUPPLIER.name },
    },
  });
  if (!res.data) throw new Error(`seller onboarding failed: ${JSON.stringify(res.error)}`);
  await h.webhook({
    type: 'submerchant.updated',
    providerAccountRef: h.provider.accounts.get(SELLER)?.providerAccountRef as string,
    status: 'activated',
  });
}

const issue = (holdId: string, body: Record<string, unknown> = {}) =>
  h.client('svc-commerce').POST('/v1/holds/{holdId}/supply-invoice', {
    params: { path: { holdId } },
    body: { payeeRef: SELLER, supplier: SUPPLIER, placeOfSupply: '29', lines: LINES, ...body },
  });

async function issued(holdId: string, body: Record<string, unknown> = {}) {
  const res = await issue(holdId, body);
  if (!res.data) throw new Error(`invoice failed: ${JSON.stringify(res.error)}`);
  return res.data.invoice;
}

async function credited(invoiceId: string) {
  const res = await h.client('svc-commerce').POST('/v1/invoices/{invoiceId}/credit-notes', {
    params: { path: { invoiceId }, header: { 'idempotency-key': randomUUID() } },
    body: { reason: 'Two boxes broken on delivery', lines: TWO_BOXES },
  });
  if (!res.data) throw new Error(`credit note failed: ${JSON.stringify(res.error)}`);
  return res.data.invoice;
}

/** Refunds part of the hold and has the aggregator complete it; returns the aggregator's ref. */
async function refundDone(holdId: string, amountPaise: bigint): Promise<string> {
  const res = await refundHold(h, 'svc-commerce', holdId, amountPaise);
  if (!res.data) throw new Error(`refund failed: ${JSON.stringify(res.error)}`);
  const [row] = await h.service.db.select().from(refunds).where(eq(refunds.id, res.data.id));
  const providerRefundRef = row?.providerRefundRef;
  if (!row || !providerRefundRef) throw new Error('refund not instructed');
  await h.webhook({ type: 'refund.processed', refundId: row.id, providerRefundRef });
  return providerRefundRef;
}

/** The seller's release of what the invoice stands for: 0.1% TDS, 0.5% TCS, 5% commission. */
const sellerRelease = (supplyPaise: bigint, taxablePaise: bigint) => {
  const tcs = (taxablePaise * 50n) / 10_000n;
  const commission = (taxablePaise * 500n) / 10_000n;
  return {
    payeeRef: SELLER,
    payeeKind: 'seller' as const,
    gstClassification: 'registered' as const,
    supplyPaise: String(supplyPaise),
    supplyTaxablePaise: String(taxablePaise),
    tdsPaise: String(taxablePaise / 1000n),
    tcsCgstPaise: String(tcs / 2n),
    tcsSgstPaise: String(tcs / 2n),
    commissionPaise: String(commission),
    commissionGstPaise: String((commission * 1800n) / 10_000n),
    customerStateCode: '29',
  };
};

/** The other customer's order, paid in full. */
async function otherFundedHold(amountPaise: bigint) {
  const res = await h.client('svc-commerce').POST('/v1/payment-intents', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: {
      customerRef: OTHER_CUSTOMER,
      purpose: 'order',
      purposeRef: 'ord_other',
      amountPaise: amountPaise.toString(),
    },
  });
  if (!res.data) throw new Error(`intent failed: ${JSON.stringify(res.error)}`);
  const { intent, hold } = res.data;
  const sent = await h.webhook({
    type: 'payment.captured',
    providerOrderRef: intent.providerOrderRef,
    providerPaymentRef: 'pay_other_1',
    amountPaise: amountPaise.toString(),
    method: 'upi',
  });
  if (sent.outcome !== 'processed') throw new Error(`capture not processed: ${sent.outcome}`);
  return { intent, hold };
}

/**
 * Customer A's order: invoiced to their trade name, two boxes refunded and credited, released to
 * the seller. Customer B's order: invoiced to theirs and still held.
 */
async function scenario() {
  await activeSeller();
  const a = await fundedHold(h, ORDER_TOTAL);
  const aInvoice = await issued(a.hold.id, { buyer: BUYER_A });
  const refundRef = await refundDone(a.hold.id, 236_000n);
  const aNote = await credited(aInvoice.id);
  const released = await releaseHold(
    h,
    'svc-projects',
    a.hold.id,
    sellerRelease(1_180_000n, 1_000_000n),
  );
  if (released.response.status !== 200) {
    throw new Error(`release failed: ${JSON.stringify(released.error)}`);
  }
  const b = await otherFundedHold(ORDER_TOTAL);
  const bInvoice = await issued(b.hold.id, { buyer: BUYER_B });
  return {
    a: { ...a, invoice: aInvoice, note: aNote, refundRef },
    b: { ...b, invoice: bInvoice },
  };
}

const allInvoices = () => h.service.db.select().from(invoices).orderBy(asc(invoices.id));
const allEvents = () =>
  h.service.db
    .select()
    .from(providerEvents)
    .orderBy(asc(providerEvents.receivedAt), asc(providerEvents.id));

/** Every invoice's amounts and GSTIN, their sum, every account's balance and the trial balance. */
async function books() {
  const db = h.service.db;
  const rows = await db
    .select({
      id: invoices.id,
      totalPaise: invoices.totalPaise,
      taxablePaise: invoices.taxablePaise,
      cgstPaise: invoices.cgstPaise,
      sgstPaise: invoices.sgstPaise,
      igstPaise: invoices.igstPaise,
      recipientGstin: invoices.recipientGstin,
    })
    .from(invoices)
    .orderBy(asc(invoices.id));
  const accounts = await db
    .select({ code: ledgerAccounts.code })
    .from(ledgerAccounts)
    .orderBy(asc(ledgerAccounts.code));
  const balances: Record<string, bigint> = {};
  for (const { code } of accounts) balances[code] = await balance(h, code);
  const byParty = await db
    .select({
      account: postings.accountCode,
      party: postings.partyRef,
      total: sql<string>`sum(${postings.amountPaise})::text`,
    })
    .from(postings)
    .groupBy(postings.accountCode, postings.partyRef)
    .orderBy(asc(postings.accountCode), asc(postings.partyRef));
  return {
    invoices: rows,
    invoiceTotal: rows.reduce((sum, row) => sum + row.totalPaise, 0n),
    balances,
    byParty,
    trial: await trialBalance(db),
  };
}

describe('export (I2)', () => {
  it('holds the customer’s holds, payments, refunds and invoices, and nobody else’s', async () => {
    const s = await scenario();
    const res = await call('GET', `/internal/personal-data/${CUSTOMER}`, 'svc-privacy');
    expect(res.statusCode, res.body).toBe(200);
    const body = PersonalDataExport.parse(res.json());
    expect(body.part).toBe('payments');
    const ids = (kind: string) => (body.records[kind] ?? []).map((row) => row.id);
    expect(ids('holds')).toEqual([s.a.hold.id]);
    expect(ids('paymentIntents')).toEqual([s.a.intent.id]);
    expect(ids('refunds')).toHaveLength(1);
    expect(ids('invoices').sort()).toEqual([s.a.invoice.id, s.a.note.id].sort());
    expect(body.records.invoiceLines).toHaveLength(3);
    expect(body.records.bankTransferCredits).toEqual([]);
    expect(body.records.escrowCredits).toEqual([]);

    const intent = body.records.paymentIntents?.[0];
    expect(intent).toMatchObject({ customerRef: CUSTOMER, amountPaise: ORDER_TOTAL.toString() });
    for (const secret of ['checkout', 'idempotencyKey', 'requestHash']) {
      expect(intent).not.toHaveProperty(secret);
    }
    expect(body.records.refunds?.[0]).not.toHaveProperty('idempotencyKey');
    expect(body.records.holds?.[0]).not.toHaveProperty('scheduledBreakdown');
    expect(body.records.invoices?.find((row) => row.id === s.a.invoice.id)).toMatchObject({
      recipientName: BUYER_A.name,
      recipientGstin: BUYER_A.gstin,
      totalPaise: ORDER_TOTAL.toString(),
    });
    const text = JSON.stringify(body);
    const others = [OTHER_CUSTOMER, s.b.hold.id, s.b.intent.id, s.b.invoice.id, BUYER_B.name];
    for (const other of others) expect(text).not.toContain(other);

    const theirs = await call('GET', `/internal/personal-data/${OTHER_CUSTOMER}`, 'svc-privacy');
    const other = PersonalDataExport.parse(theirs.json());
    expect(other.records.holds?.map((row) => row.id)).toEqual([s.b.hold.id]);
    expect(other.records.invoices?.map((row) => row.id)).toEqual([s.b.invoice.id]);
    expect(JSON.stringify(other)).not.toContain(CUSTOMER);
  });
});

describe('blockers (I5)', () => {
  const blockers = async (userId = CUSTOMER) => {
    const res = await call('GET', `/internal/personal-data/${userId}/blockers`, 'svc-privacy');
    expect(res.statusCode, res.body).toBe(200);
    return ErasureBlockers.parse(res.json()).blockers;
  };

  it('names money still held or being refunded, and nothing once it is released or refunded', async () => {
    expect(await blockers()).toEqual([]);
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    expect(await blockers()).toEqual([
      {
        kind: 'hold',
        ref: hold.id,
        reason: 'A payment of ₹1,18,000.00 is still held for an order',
      },
    ]);
    expect(await blockers(OTHER_CUSTOMER)).toEqual([]);
    const released = await releaseHold(h, 'svc-projects', hold.id, WORKED);
    expect(released.response.status, JSON.stringify(released.error)).toBe(200);
    // Until the vendor's transfer settles the hold is still being released.
    expect((await blockers()).map((b) => b.reason)).toEqual([
      'A payment of ₹1,18,000.00 for an order is being released',
    ]);
    const [payout] = await h.service.db
      .select()
      .from(payouts)
      .where(eq(payouts.id, released.data!.payouts[0]!.id));
    await h.webhook({
      type: 'transfer.settled',
      payoutId: payout!.id,
      providerTransferRef: payout!.providerTransferRef as string,
    });
    expect(await blockers()).toEqual([]);

    const small = await fundedHold(h, 100_000n);
    const asked = await refundHold(h, 'svc-commerce', small.hold.id, 100_000n);
    if (!asked.data) throw new Error(`refund failed: ${JSON.stringify(asked.error)}`);
    const refundId = asked.data.id;
    expect(await blockers()).toEqual([
      {
        kind: 'hold',
        ref: small.hold.id,
        reason: 'A payment of ₹1,000.00 for an order is being refunded',
      },
      { kind: 'refund', ref: refundId, reason: 'A refund of ₹1,000.00 is on its way' },
    ]);
    const [row] = await h.service.db.select().from(refunds).where(eq(refunds.id, refundId));
    await h.webhook({
      type: 'refund.processed',
      refundId,
      providerRefundRef: row?.providerRefundRef as string,
    });
    expect(await blockers()).toEqual([]);
  });
});

describe('erasure (I4)', () => {
  it('replaces names and erases webhook bodies, with every amount the same to the paisa', async () => {
    const s = await scenario();
    expect((await allEvents()).every((event) => event.payload !== null)).toBe(true);
    const before = await books();
    expect(before.trial).toBe(0n);
    expect(before.invoices.length).toBeGreaterThanOrEqual(4);
    const invoicesBefore = await allInvoices();

    const erase = () =>
      call('POST', `/internal/personal-data/${CUSTOMER}/erase`, 'svc-privacy', {
        requestId: 'dsr_test_1',
      });
    const res = await erase();
    expect(res.statusCode, res.body).toBe(200);
    const outcome = ErasureOutcome.parse(res.json());
    expect(outcome).toMatchObject({
      part: 'payments',
      deleted: {},
      detached: { invoices: 2, webhookPayloads: 2 },
    });
    expect(outcome.held.map((hold) => [hold.dataClass, hold.count])).toEqual([
      ['invoices', 2],
      ['holds and payments', 2],
      ['refunds', 1],
      ['ledger postings', expect.any(Number)],
    ]);
    for (const hold of outcome.held) {
      expect(hold).toMatchObject({ reason: HOLD_REASONS.tax, until: '2035-03-31T23:59:59.000Z' });
    }

    // THE VERIFY: invoices' amounts and GSTINs, their sum, every balance and the trial balance.
    expect(await books()).toEqual(before);
    // A's invoice and credit note name no one now; nothing else on any invoice changed.
    const invoicesAfter = await allInvoices();
    expect(invoicesAfter).toEqual(
      invoicesBefore.map((row) =>
        row.recipientRef === CUSTOMER && row.recipientName !== null
          ? { ...row, recipientName: ERASED_NAME, recipientAddress: null }
          : row,
      ),
    );
    const byId = (id: string) => invoicesAfter.find((row) => row.id === id);
    for (const id of [s.a.invoice.id, s.a.note.id]) {
      expect(byId(id)).toMatchObject({
        recipientRef: CUSTOMER,
        recipientName: ERASED_NAME,
        recipientAddress: null,
        recipientGstin: BUYER_A.gstin,
      });
    }
    expect(byId(s.b.invoice.id)).toMatchObject({
      recipientName: BUYER_B.name,
      recipientAddress: BUYER_B.address,
      recipientGstin: BUYER_B.gstin,
    });

    // A's payment and refund bodies are gone; B's payment and the seller's events are kept.
    const aRefs = new Set([s.a.intent.providerOrderRef, s.a.refundRef]);
    const events = await allEvents();
    for (const event of events) {
      const ofA =
        aRefs.has(String(event.event.providerOrderRef)) ||
        aRefs.has(String(event.event.providerRefundRef));
      expect(event.payload === null, event.eventType).toBe(ofA);
    }
    expect(events.filter((event) => event.payload === null)).toHaveLength(2);
    const bCapture = events.find(
      (event) => event.event.providerOrderRef === s.b.intent.providerOrderRef,
    );
    expect(bCapture?.payload).not.toBeNull();

    // Audited with counts, no names.
    const audits = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'customer.personal_data.erased'));
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actorType: 'system',
      aggregateType: 'customer',
      aggregateId: CUSTOMER,
      requestId: 'dsr_test_1',
    });
    expect(JSON.stringify(audits)).not.toContain(BUYER_A.name);

    // The guard still refuses every other change, and any delete.
    const db = h.service.db;
    const immutable = {
      cause: expect.objectContaining({ message: expect.stringMatching(/immutable/) }),
    };
    await expect(
      db.execute(sql`update invoices set total_paise = 1 where id = ${s.a.invoice.id}`),
    ).rejects.toMatchObject(immutable);
    await expect(
      db.execute(
        sql`update invoices set recipient_name = ${BUYER_A.name} where id = ${s.a.invoice.id}`,
      ),
    ).rejects.toMatchObject(immutable);
    await expect(
      db.execute(
        sql`update invoices set recipient_name = ${ERASED_NAME} where id = ${s.b.invoice.id}`,
      ),
    ).rejects.toMatchObject(immutable);
    await expect(
      db.execute(
        sql`update invoices set recipient_name = ${ERASED_NAME}, recipient_address = null,
          recipient_gstin = null where id = ${s.b.invoice.id}`,
      ),
    ).rejects.toMatchObject(immutable);
    await expect(db.delete(invoices).where(eq(invoices.id, s.a.invoice.id))).rejects.toMatchObject(
      immutable,
    );

    // A second erasure changes nothing more and reports the same holds.
    const again = await erase();
    expect(again.statusCode, again.body).toBe(200);
    expect(ErasureOutcome.parse(again.json())).toEqual({
      ...outcome,
      detached: { invoices: 0, webhookPayloads: 0 },
    });
    expect(await books()).toEqual(before);
    expect(await allInvoices()).toEqual(invoicesAfter);
  });

  it('keeps the name of a business the person bought for (a firm’s or company’s GSTIN)', async () => {
    await activeSeller();
    const { hold } = await fundedHold(h, ORDER_TOTAL);
    const firm = {
      name: 'Rao Constructions LLP',
      gstin: '29AAKFR4321Q1Z7',
      address: '9 MG Road, Bengaluru, KA 560001',
    };
    const invoice = await issued(hold.id, { buyer: firm });
    const res = await call('POST', `/internal/personal-data/${CUSTOMER}/erase`, 'svc-privacy', {
      requestId: 'dsr_test_2',
    });
    expect(res.statusCode, res.body).toBe(200);
    const outcome = ErasureOutcome.parse(res.json());
    expect(outcome.detached).toMatchObject({ invoices: 0 });
    expect(outcome.held.find((held) => held.dataClass === 'invoices')?.count).toBe(1);
    const [kept] = await h.service.db.select().from(invoices).where(eq(invoices.id, invoice.id));
    expect(kept).toMatchObject({
      recipientRef: CUSTOMER,
      recipientName: firm.name,
      recipientAddress: firm.address,
      recipientGstin: firm.gstin,
    });
  });
});

describe('access', () => {
  it('answers services holding the permission only', async () => {
    const path = `/internal/personal-data/${CUSTOMER}`;
    for (const token of ['svc-commerce', 'staff-privacy', 'finance-1', 'customer']) {
      expect((await call('GET', path, token)).statusCode).toBe(403);
      expect((await call('GET', `${path}/blockers`, token)).statusCode).toBe(403);
      expect((await call('POST', `${path}/erase`, token, { requestId: 'dsr_x' })).statusCode).toBe(
        403,
      );
    }
    expect((await call('GET', path, 'svc-privacy-export')).statusCode).toBe(200);
    expect((await call('GET', `${path}/blockers`, 'svc-privacy-export')).statusCode).toBe(200);
    expect(
      (await call('POST', `${path}/erase`, 'svc-privacy-export', { requestId: 'dsr_x' }))
        .statusCode,
    ).toBe(403);
    expect((await app.inject({ method: 'GET', url: path })).statusCode).toBe(401);
    expect((await call('GET', '/internal/personal-data/usr_nope', 'svc-privacy')).statusCode).toBe(
      400,
    );
    expect((await call('POST', `${path}/erase`, 'svc-privacy', {})).statusCode).toBe(400);
  });
});
