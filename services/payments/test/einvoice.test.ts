// E-invoicing with the mock IRP (docs/design/adaptability.md §4.4, R3-18; the plan's acceptance):
// an applicable B2B invoice gets its IRN and QR before it is sent (no PDF, not listed, until then);
// a refusal never reaches the recipient and is on Finance's queue, sent again by Finance; a cancel
// inside 24 hours, refused after; a consumer's (B2C) invoice untouched; a duplicate (an answer
// lost) takes the IRP's registration; an outage or no provider keeps the document waiting.
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditLog, einvoiceRequests, invoices, type InvoiceKind } from '../src/db/schema';
import { einvoiceDocumentOf } from '../src/einvoice/document';
import { irnOf } from '../src/einvoice/mock';
import { payloadFor } from '../src/einvoice/payload';
import { createEInvoiceService } from '../src/einvoice/service';
import type { EInvoiceProvider } from '../src/einvoice/types';
import type { Actor } from '../src/holds/shared';
import { requestInvoiceDocuments, type Invoice } from '../src/invoices/invoices';
import { createSettingsReader } from '../src/settings';
import { activePayee, fundedHold, releaseHold, VENDOR, VENDOR_9_5, WORKED } from './fixtures';
import { startHarness, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  await h.service.db.execute(sql`truncate ad_recoveries, ad_invoices`);
  // {Brand}'s Karnataka registration e-invoices from 1 October 2026; its address has a PIN code.
  h.settings.rows.push(
    {
      key: 'brand.legal.address',
      value: '12 MG Road, Bengaluru 560001, Karnataka',
      from: new Date(0),
    },
    {
      key: 'tax.einvoice.applicable_from',
      value: '2026-10-01',
      from: new Date(0),
      scope: 'state:29',
    },
  );
});

const BRAND_GSTIN = '29AAAAA0000A1Z5';
const PAYEE_GSTIN = '29ABCDE1234F1Z5';
/** The registered vendor's own supply, so its legal name and address are known (Q3). */
const SUPPLIER = {
  supplierGstin: PAYEE_GSTIN,
  supplierName: 'Sharma Interiors',
  supplierAddress: '4 Residency Road, Bengaluru 560025, Karnataka',
};

interface Listed {
  id: string;
  kind: string;
  number: string;
  documentMediaId: string | null;
  einvoice?: { status: string; irn: string | null; ackNo: string | null; signedQr: string | null };
}
interface Entry {
  invoice: Listed;
  attempts: number;
  errorCode: string | null;
  errorMessage: string | null;
  nextAttemptAt: string | null;
  cancelReason: string | null;
}

async function call(method: 'GET' | 'POST', url: string, token = 'finance-1', payload?: object) {
  const res = await h.app.inject({
    method,
    url,
    headers: { authorization: `Bearer ${token}` },
    ...(payload ? { payload } : {}),
  });
  return {
    status: res.statusCode,
    body: res.json() as Entry & { einvoices: Entry[]; error?: { code: string } },
  };
}

/** What a recipient's listing shows for the hold (core-api reads it for them). */
async function listed(holdId: string): Promise<Listed[]> {
  const res = await call('GET', `/v1/invoices?holdId=${holdId}`);
  expect(res.status).toBe(200);
  return (res.body as unknown as { invoices: Listed[] }).invoices;
}

/** The hold's invoice of a kind, as stored. */
async function row(holdId: string, kind: InvoiceKind = 'commission'): Promise<Invoice> {
  const [found] = await h.service.db
    .select()
    .from(invoices)
    .where(and(eq(invoices.holdId, holdId), eq(invoices.kind, kind)));
  return found!;
}

/** A registered vendor's release: its commission invoice is {Brand}'s B2B invoice to it. */
async function released(payeeRef?: string) {
  await activePayee(h, payeeRef);
  const { hold } = await fundedHold(h, 11_800_000n);
  const res = await releaseHold(h, 'svc-projects', hold.id, {
    ...WORKED,
    ...SUPPLIER,
    ...(payeeRef ? { payeeRef } : {}),
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return hold.id;
}

/** The invoice guard's refusal, as Postgres raises it under the query error. */
const immutable = {
  cause: expect.objectContaining({ message: expect.stringMatching(/immutable/) }),
};

/** The PDFs rendered now, by invoice number. */
async function rendered(): Promise<Map<string, string>> {
  const html = new Map<string, string>();
  let n = 0;
  await requestInvoiceDocuments(h.services.invoices, async (input) => {
    const number = /<title>([^<]+)<\/title>/.exec(input.html)?.[1] ?? '';
    html.set(number, input.html);
    n += 1;
    return `med_${n}`;
  });
  return html;
}

describe('an applicable B2B invoice (acceptance)', () => {
  it('gets its IRN and signed QR before it is sent', async () => {
    const holdId = await released();
    const commission = await row(holdId);
    expect(commission).toMatchObject({
      einvoiceStatus: 'pending',
      irn: null,
      recipientGstin: PAYEE_GSTIN,
      recipientName: 'Sharma Interiors',
    });
    // Not sent yet: no PDF, and the recipient's listing does not show it. The vendor's own
    // supply invoice to the consumer is untouched and goes out as before.
    expect((await listed(holdId)).map((i) => i.kind)).toEqual(['supply']);
    expect([...(await rendered()).keys()]).toEqual(['SP/2627/000001']);
    // Nor is it the vendor's input credit in its GST month until it has its IRN.
    const commissionsInReport = async () => {
      const report = await h.client('svc-core-api').GET('/v1/parties/{partyRef}/gst-report', {
        params: { path: { partyRef: VENDOR }, query: { month: '2026-10' } },
      });
      expect(report.response.status, JSON.stringify(report.error)).toBe(200);
      return report.data!.commissionInvoices.map((i) => i.number);
    };
    expect(await commissionsInReport()).toEqual([]);

    expect(await h.services.einvoices.processPending()).toBe(1);
    expect(await commissionsInReport()).toEqual(['CM/2627/000001']);
    const registered = await row(holdId);
    expect(registered).toMatchObject({
      einvoiceStatus: 'registered',
      irn: irnOf(BRAND_GSTIN, 'INV', 'CM/2627/000001', '13/10/2026'),
      irnAckNo: expect.stringMatching(/^\d{15}$/),
      irnAckAt: h.clock.now(),
    });
    expect(registered.signedQr?.split('.')).toHaveLength(3);
    expect(h.einvoice.payloads).toHaveLength(1);
    expect(h.einvoice.payloads[0]).toMatchObject({
      TranDtls: { SupTyp: 'B2B' },
      DocDtls: { Typ: 'INV', No: 'CM/2627/000001', Dt: '13/10/2026' },
      SellerDtls: { Gstin: BRAND_GSTIN, Pin: 560001 },
      BuyerDtls: { Gstin: PAYEE_GSTIN, LglNm: 'Sharma Interiors', Pin: 560025, Pos: '29' },
      ValDtls: { AssVal: 10000, CgstVal: 900, SgstVal: 900, TotInvVal: 11800 },
    });

    // Now it is sent: its PDF prints the IRN, the acknowledgement and the QR code.
    const html = (await rendered()).get('CM/2627/000001');
    expect(html).toContain(registered.irn!);
    expect(html).toContain(`Ack No ${registered.irnAckNo!}`);
    expect(html).toContain('src="data:image/png;base64,');
    const commissionListed = (await listed(holdId)).find((i) => i.kind === 'commission');
    expect(commissionListed?.einvoice).toMatchObject({
      status: 'registered',
      irn: registered.irn,
      signedQr: registered.signedQr,
    });
    const request = await call('GET', `/v1/einvoices/${commission.id}`);
    expect(request.body).toMatchObject({ attempts: 1, errorCode: null, nextAttemptAt: null });
  });

  it('a refusal never reaches the recipient: it is on Finance’s queue until Finance sends it again', async () => {
    const holdId = await released();
    h.einvoice.refuseNext('2172', 'The buyer GSTIN is not active');
    expect(await h.services.einvoices.processPending()).toBe(1);
    const commission = await row(holdId);
    expect(commission.einvoiceStatus).toBe('failed');
    // Not tried again by itself, never listed, never rendered.
    expect(await h.services.einvoices.processPending()).toBe(0);
    expect((await listed(holdId)).map((i) => i.kind)).toEqual(['supply']);
    expect((await rendered()).has('CM/2627/000001')).toBe(false);

    const queue = await call('GET', '/v1/einvoices?status=failed');
    expect(queue.status).toBe(200);
    expect(queue.body.einvoices).toEqual([
      expect.objectContaining({
        invoice: expect.objectContaining({ id: commission.id, number: 'CM/2627/000001' }),
        errorCode: 'IRP_2172',
        errorMessage: expect.stringContaining('The buyer GSTIN is not active'),
      }),
    ]);
    // Finance's alone: Support may not send it, and a pending one is not "sent again".
    const bySupport = await call('POST', `/v1/einvoices/${commission.id}/retry`, 'support');
    expect(bySupport.status).toBe(403);

    const retried = await call('POST', `/v1/einvoices/${commission.id}/retry`);
    expect(retried.status).toBe(200);
    expect(retried.body.invoice.einvoice).toMatchObject({ status: 'registered' });
    expect((await call('GET', '/v1/einvoices')).body.einvoices).toEqual([]);
    expect((await listed(holdId)).map((i) => i.kind).sort()).toEqual(['commission', 'supply']);
    const again = await call('POST', `/v1/einvoices/${commission.id}/retry`);
    expect(again.body.error?.code).toBe('EINVOICE_NOT_FAILED');
  });

  it('cancels an IRN within 24 hours, and refuses after them (a credit note is the way)', async () => {
    const holdId = await released();
    await h.services.einvoices.processPending();
    const commission = await row(holdId);
    const cancel = (id: string) =>
      call('POST', `/v1/einvoices/${id}/cancel`, 'finance-1', {
        reason: 'data_entry_mistake',
        remark: 'Commission rate keyed wrongly',
      });

    h.clock.advance(23 * 3_600_000);
    const done = await cancel(commission.id);
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({
      cancelReason: 'data_entry_mistake',
      invoice: { einvoice: { status: 'cancelled', irn: commission.irn } },
    });
    expect(h.einvoice.lookup(commission.irn!)?.cancelledAt).toEqual(h.clock.now());
    // Cancelling again answers what was done.
    expect((await cancel(commission.id)).status).toBe(200);

    // Another vendor's commission, registered now, is past its 24 hours a day and an hour later.
    const otherHold = await released(VENDOR_9_5);
    await h.services.einvoices.processPending();
    const other = await row(otherHold);
    expect(other.einvoiceStatus).toBe('registered');
    h.clock.advance(25 * 3_600_000);
    const refused = await cancel(other.id);
    expect(refused.status).toBe(409);
    expect(refused.body.error?.code).toBe('EINVOICE_CANCEL_WINDOW_CLOSED');
    expect((await row(otherHold)).einvoiceStatus).toBe('registered');
  });
});

describe('what e-invoicing leaves alone', () => {
  it('leaves a consumer’s (B2C) invoices untouched', async () => {
    await activePayee(h, VENDOR_9_5, 'unregistered');
    const { hold } = await fundedHold(h, 1_191_682n);
    const res = await releaseHold(h, 'svc-projects', hold.id, {
      payeeRef: VENDOR_9_5,
      payeeKind: 'vendor',
      gstClassification: 'unregistered',
      supplyPaise: '1000000',
      gst95Paise: '180000',
      platformFeePaise: '9900',
      platformFeeGstPaise: '1782',
      commissionPaise: '100000',
      commissionGstPaise: '18000',
      tdsPaise: '1000',
      serviceSacCode: '995461',
    });
    expect(res.response.status).toBe(200);
    const issued = await h.service.db.select().from(invoices).where(eq(invoices.holdId, hold.id));
    expect(issued.map((i) => [i.kind, i.einvoiceStatus]).sort()).toEqual([
      ['commission', null],
      ['platform_fee', null],
      ['service_9_5', null],
    ]);
    expect(await h.services.einvoices.processPending()).toBe(0);
    expect(await h.service.db.select().from(einvoiceRequests)).toEqual([]);
    expect(h.einvoice.payloads).toEqual([]);
    const listedNow = await listed(hold.id);
    expect(listedNow).toHaveLength(3);
    expect(listedNow.every((i) => i.einvoice === undefined)).toBe(true);
    expect((await rendered()).size).toBe(3);
  });
});

describe('the IRP’s answers the flow survives', () => {
  it('takes the IRP’s registration when an earlier answer was lost (a duplicate)', async () => {
    const holdId = await released();
    const commission = await row(holdId);
    // The IRP registered it, but the answer never came back.
    const payload = payloadFor('1.1', einvoiceDocumentOf({ invoice: commission, lines: [] }));
    const first = await h.einvoice.register(payload, { gstin: BRAND_GSTIN });
    expect(await h.services.einvoices.processPending()).toBe(1);
    expect(await row(holdId)).toMatchObject({
      einvoiceStatus: 'registered',
      irn: first.irn,
      irnAckNo: first.ackNo,
      signedQr: first.signedQr,
    });
  });

  it('waits through an outage with backoff, and registers once the IRP answers', async () => {
    const holdId = await released();
    const commission = await row(holdId);
    h.einvoice.failNext();
    expect(await h.services.einvoices.processPending()).toBe(1);
    const waiting = await call('GET', '/v1/einvoices?status=pending');
    expect(waiting.body.einvoices).toEqual([
      expect.objectContaining({
        attempts: 1,
        errorCode: 'IRP_UNAVAILABLE',
        nextAttemptAt: new Date(h.clock.now().getTime() + 60_000).toISOString(),
      }),
    ]);
    // Not due yet; then due.
    expect(await h.services.einvoices.processPending()).toBe(0);
    h.clock.advance(61_000);
    expect(await h.services.einvoices.processPending()).toBe(1);
    expect((await row(holdId)).einvoiceStatus).toBe('registered');
    expect(commission.einvoiceStatus).toBe('pending');
  });

  it('keeps a document waiting, never sent, while no provider is configured', async () => {
    const holdId = await released();
    const commission = await row(holdId);
    const without = createEInvoiceService({
      db: h.service.db,
      clock: h.clock,
      settings: createSettingsReader({ source: h.settings.source, clock: h.clock }),
    });
    expect(await without.attempt(commission.id)).toBe('waiting');
    const entry = await without.entry(commission.id);
    expect(entry.invoice.einvoiceStatus).toBe('pending');
    expect(entry.request).toMatchObject({ errorCode: 'EINVOICE_PROVIDER_MISSING' });
    expect((await rendered()).has('CM/2627/000001')).toBe(false);
  });

  it('keeps the IRP’s answer once set: the invoice guard refuses a change', async () => {
    const holdId = await released();
    await h.services.einvoices.processPending();
    const commission = await row(holdId);
    await expect(
      h.service.db
        .update(invoices)
        .set({ irn: 'f'.repeat(64) })
        .where(eq(invoices.id, commission.id)),
    ).rejects.toMatchObject(immutable);
    await expect(
      h.service.db
        .update(invoices)
        .set({
          einvoiceStatus: 'pending',
          irn: null,
          irnAckNo: null,
          irnAckAt: null,
          signedQr: null,
        })
        .where(eq(invoices.id, commission.id)),
    ).rejects.toMatchObject(immutable);
    // Nor may a pending document change anything but its IRP columns.
    const next = await released(VENDOR_9_5);
    const pending = await row(next);
    await expect(
      h.service.db
        .update(invoices)
        .set({ einvoiceStatus: 'failed', totalPaise: 1n })
        .where(eq(invoices.id, pending.id)),
    ).rejects.toMatchObject(immutable);
  });
});

describe('the IRP’s reporting window (TC-08)', () => {
  const DAY = 86_400_000;

  it('refuses a document older than the window before the IRP does, onto Finance’s queue', async () => {
    const holdId = await released();
    // 30 days after its date it is still taken; the 31st day is past the window.
    h.clock.advance(31 * DAY);
    expect(await h.services.einvoices.processPending()).toBe(1);
    const commission = await row(holdId);
    expect(commission.einvoiceStatus).toBe('failed');
    expect(h.einvoice.payloads).toEqual([]);
    const queue = await call('GET', '/v1/einvoices?status=failed');
    expect(queue.body.einvoices).toEqual([
      expect.objectContaining({
        errorCode: 'EINVOICE_WINDOW_PASSED',
        errorMessage: expect.stringContaining('more than 30 days old'),
      }),
    ]);
  });

  it('still takes the IRP’s registration past the window when an earlier answer was lost', async () => {
    const holdId = await released();
    // The first attempt meets an outage and waits; the IRP had registered it, the answer lost.
    h.einvoice.failNext();
    expect(await h.services.einvoices.processPending()).toBe(1);
    const commission = await row(holdId);
    const payload = payloadFor('1.1', einvoiceDocumentOf({ invoice: commission, lines: [] }));
    const first = await h.einvoice.register(payload, { gstin: BRAND_GSTIN });
    h.einvoice.fullDuplicates = false;
    h.clock.advance(31 * DAY);
    expect(await h.services.einvoices.processPending()).toBe(1);
    expect(await row(holdId)).toMatchObject({ einvoiceStatus: 'registered', irn: first.irn });
  });

  it('registers one on the window’s last day', async () => {
    const holdId = await released();
    h.clock.advance(30 * DAY);
    expect(await h.services.einvoices.processPending()).toBe(1);
    expect((await row(holdId)).einvoiceStatus).toBe('registered');
  });

  it('registers one of any age when the window is 0 (no limit, below ₹10 crore)', async () => {
    h.settings.rows.push({
      key: 'tax.einvoice.reporting_window_days',
      value: 0,
      from: new Date(0),
    });
    // Payments' reader keeps a value per key and minute for the harness's life: an invoice dated
    // in a minute no earlier test read, so the window read is this test's row.
    h.clock.advance(3 * DAY + 7 * 60_000);
    const holdId = await released();
    h.clock.advance(400 * DAY);
    expect(await h.services.einvoices.processPending()).toBe(1);
    expect((await row(holdId)).einvoiceStatus).toBe('registered');
  });
});

describe('a registered seller’s ad invoice', () => {
  const AD_SELLER = 'org_01M4T000000000000000SEKKR1';
  const KAVERI = {
    legalName: 'Kaveri Building Supplies Pvt Ltd',
    gstin: PAYEE_GSTIN,
    // As core-api formats Network's registered address.
    address: '14 Old Madras Road, Bengaluru, KA 560016',
  };
  const adInvoice = (n: string, buyer?: { legalName: string; gstin: string; address: string }) =>
    call('POST', '/v1/ad-invoices', 'svc-core-api', {
      statementRef: `adi_${'0'.repeat(22)}000${n}`,
      payeeRef: AD_SELLER,
      month: '2026-09',
      clicks: 40,
      taxablePaise: '100000',
      gstPaise: '18000',
      description: 'Sponsored placement: 40 clicks in September 2026',
      ...(buyer ? { buyer } : {}),
    });
  const adRows = () =>
    h.service.db
      .select()
      .from(invoices)
      .where(eq(invoices.recipientRef, AD_SELLER))
      .orderBy(invoices.number);

  it('carries the seller’s registration from core-api, and is registered at the IRP', async () => {
    await activePayee(h, AD_SELLER);
    expect((await adInvoice('A', KAVERI)).status).toBe(201);
    const [pending] = await adRows();
    expect(pending).toMatchObject({
      kind: 'platform_fee',
      recipientGstin: PAYEE_GSTIN,
      recipientName: 'Kaveri Building Supplies Pvt Ltd',
      recipientAddress: '14 Old Madras Road, Bengaluru, KA 560016',
      einvoiceStatus: 'pending',
    });
    expect(await h.services.einvoices.processPending()).toBe(1);
    expect((await adRows())[0]?.einvoiceStatus).toBe('registered');
    expect(h.einvoice.payloads[0]?.BuyerDtls).toMatchObject({
      Gstin: PAYEE_GSTIN,
      LglNm: 'Kaveri Building Supplies Pvt Ltd',
      Addr1: '14 Old Madras Road, Bengaluru, KA',
      Loc: 'Bengaluru',
      Pin: 560016,
      Pos: '29',
    });
  });

  it('is not issued without the seller’s details, nor under another GSTIN', async () => {
    await activePayee(h, AD_SELLER);
    // An invoice is immutable: one the IRP could never take is not issued at all. core-api's
    // statement waits and is sent again once Network has the seller's registered address.
    const refused = [
      await adInvoice('A', { ...KAVERI, address: '14 Old Madras Road, Bengaluru' }),
      await adInvoice('B'),
      await adInvoice('C', { ...KAVERI, gstin: '27AAPFU0939F1ZV' }),
    ];
    expect(refused.map((r) => [r.status, r.body.error?.code])).toEqual([
      [422, 'EINVOICE_BUYER_DETAILS_MISSING'],
      [422, 'EINVOICE_BUYER_DETAILS_MISSING'],
      [422, 'EINVOICE_BUYER_DETAILS_MISSING'],
    ]);
    expect(await adRows()).toEqual([]);
    expect(await h.service.db.select().from(einvoiceRequests)).toEqual([]);
    // With them, the same statement is issued and registered.
    expect((await adInvoice('A', KAVERI)).status).toBe(201);
    expect((await adRows()).map((r) => r.einvoiceStatus)).toEqual(['pending']);
    expect(await h.services.einvoices.processPending()).toBe(1);
    expect((await adRows()).map((r) => r.einvoiceStatus)).toEqual(['registered']);
  });
});

describe('a commission invoice whose release named no recipient details (§4.4.1)', () => {
  /** A registered vendor's release without its own supply invoice: no legal name or address. */
  async function releasedBare() {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    const res = await releaseHold(h, 'svc-projects', hold.id, WORKED);
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    return hold.id;
  }
  const RAVI = {
    legalName: 'Sharma Interiors Private Limited',
    gstin: PAYEE_GSTIN,
    address: '4 Residency Road, Bengaluru, KA 560025',
  };

  it('takes the payee’s registration from Network, prints it, and keeps the invoice as issued', async () => {
    const holdId = await releasedBare();
    expect(await row(holdId)).toMatchObject({ recipientName: null, recipientAddress: null });
    h.registrations.set(VENDOR, RAVI);
    expect(await h.services.einvoices.processPending()).toBe(1);
    const registered = await row(holdId);
    expect(registered).toMatchObject({
      einvoiceStatus: 'registered',
      recipientName: null,
      recipientAddress: null,
    });
    expect(h.einvoice.payloads[0]?.BuyerDtls).toMatchObject({
      Gstin: PAYEE_GSTIN,
      LglNm: RAVI.legalName,
      Loc: 'Bengaluru',
      Pin: 560025,
    });
    // What the IRP was sent is what the PDF and the listing show.
    const html = (await rendered()).get(registered.number);
    expect(html).toContain(RAVI.legalName);
    expect(html).toContain('4 Residency Road');
    const listedNow = (await listed(holdId)) as (Listed & { recipientName: string | null })[];
    expect(listedNow.find((i) => i.kind === 'commission')?.recipientName).toBe(RAVI.legalName);
  });

  it('is refused without them, and Finance’s retry reads them again from Network', async () => {
    const holdId = await releasedBare();
    // Network has none yet; then one under another GSTIN, never taken.
    expect(await h.services.einvoices.processPending()).toBe(1);
    const commission = await row(holdId);
    expect(commission.einvoiceStatus).toBe('failed');
    const queue = await call('GET', `/v1/einvoices/${commission.id}`);
    expect(queue.body).toMatchObject({
      errorCode: 'EINVOICE_BUYER_DETAILS_MISSING',
      errorMessage: expect.stringContaining('legal name and registered address'),
    });
    h.registrations.set(VENDOR, { ...RAVI, gstin: '27AAPFU0939F1ZV' });
    expect(
      (await call('POST', `/v1/einvoices/${commission.id}/retry`)).body.invoice.einvoice,
    ).toMatchObject({ status: 'failed' });

    h.registrations.set(VENDOR, RAVI);
    const retried = await call('POST', `/v1/einvoices/${commission.id}/retry`);
    expect(retried.body.invoice.einvoice).toMatchObject({ status: 'registered' });
    expect(h.einvoice.payloads.at(-1)?.BuyerDtls).toMatchObject({ LglNm: RAVI.legalName });
  });
});

describe('answers the IRP lost (§4.4.1)', () => {
  it('after two days, takes the registration by the IRN a duplicate names', async () => {
    const holdId = await released();
    const commission = await row(holdId);
    // Registered at the IRP, the answer lost, and the job only back three days later; NIC's
    // duplicate names the IRN, and finds the document by its details for two days only.
    const payload = payloadFor('1.1', einvoiceDocumentOf({ invoice: commission, lines: [] }));
    const first = await h.einvoice.register(payload, { gstin: BRAND_GSTIN });
    h.einvoice.fullDuplicates = false;
    h.clock.advance(72 * 3_600_000);
    expect(await h.services.einvoices.processPending()).toBe(1);
    expect(await row(holdId)).toMatchObject({
      einvoiceStatus: 'registered',
      irn: first.irn,
      irnAckNo: first.ackNo,
      irnAckAt: first.ackAt,
      signedQr: first.signedQr,
    });
  });

  it('records a cancellation whose answer was lost, as the IRP has it', async () => {
    const holdId = await released();
    await h.services.einvoices.processPending();
    const commission = await row(holdId);
    const cancel = () =>
      call('POST', `/v1/einvoices/${commission.id}/cancel`, 'finance-1', {
        reason: 'order_cancelled',
        remark: 'Release reversed',
      });
    h.clock.advance(3_600_000);
    h.einvoice.loseCancelAnswer();
    const lost = await cancel();
    expect(lost.status).toBe(503);
    const cancelledAt = h.einvoice.lookup(commission.irn!)?.cancelledAt;
    expect(cancelledAt).toEqual(h.clock.now());
    expect((await row(holdId)).einvoiceStatus).toBe('registered');

    // Asked again, the IRP says the IRN is no longer active: its cancellation is taken.
    h.clock.advance(60_000);
    const again = await cancel();
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ invoice: { einvoice: { status: 'cancelled' } } });
    expect((await row(holdId)).irnCancelledAt).toEqual(cancelledAt);
  });

  it('a cancel that loses a race to another records nothing: the first one’s reason stands (EINV-1)', async () => {
    const holdId = await released();
    await h.services.einvoices.processPending();
    const commission = await row(holdId);
    h.clock.advance(3_600_000);
    const first: Actor = { ref: 'usr_01M4T0000000000000000FIN01', type: 'staff', permissions: [] };
    const second: Actor = { ref: 'usr_01M4T0000000000000000FIN02', type: 'staff', permissions: [] };
    // The second Finance user's cancel has read the invoice registered; before the IRP answers
    // it, the first's cancel is done and committed, so the IRP says the IRN is no longer active.
    const racing: EInvoiceProvider = {
      name: h.einvoice.name,
      register: (payload, ctx) => h.einvoice.register(payload, ctx),
      fetch: (ref) => h.einvoice.fetch(ref),
      cancel: async (input) => {
        await h.services.einvoices.cancel(
          commission.id,
          { reason: 'data_entry_mistake', remark: 'Commission rate keyed wrongly' },
          first,
        );
        return h.einvoice.cancel(input);
      },
    };
    const late = createEInvoiceService({
      db: h.service.db,
      clock: h.clock,
      provider: racing,
      settings: createSettingsReader({ source: h.settings.source, clock: h.clock }),
    });
    const answer = await late.cancel(
      commission.id,
      { reason: 'order_cancelled', remark: 'Release reversed' },
      second,
    );
    expect(answer.invoice.einvoiceStatus).toBe('cancelled');
    // Who cancelled and why are the first's, not overwritten by the one that lost the race.
    expect(answer.request).toMatchObject({
      cancelReason: 'data_entry_mistake',
      cancelRemark: 'Commission rate keyed wrongly',
      cancelledBy: first.ref,
    });
    const trail = await h.service.db
      .select({ actor: auditLog.actorId })
      .from(auditLog)
      .where(
        and(eq(auditLog.aggregateId, commission.id), eq(auditLog.action, 'einvoice.cancelled')),
      );
    expect(trail).toEqual([{ actor: first.ref }]);
  });
});

describe('Finance’s retries and cancels are rate-limited per person (RL-1)', () => {
  it('allows each person 30 a minute on each, whoever else asks', async () => {
    // A document no one has: each request is counted, then answered 404. finance-2 asks nowhere
    // else in this file (the limiter's window outlives a test).
    const unknown = 'inv_01M4T000000000000000000000';
    for (const action of ['retry', 'cancel'] as const) {
      const url = `/v1/einvoices/${unknown}/${action}`;
      const body =
        action === 'cancel' ? { reason: 'order_cancelled', remark: 'Not real' } : undefined;
      for (let i = 0; i < 30; i += 1) {
        expect((await call('POST', url, 'finance-2', body)).status).not.toBe(429);
      }
      const over = await call('POST', url, 'finance-2', body);
      expect(over.status).toBe(429);
      expect(over.body.error?.code).toBe('RATE_LIMITED');
      // Another person is not held back by finance-2's requests.
      expect((await call('POST', url, 'finance-1', body)).status).not.toBe(429);
    }
  });
});
