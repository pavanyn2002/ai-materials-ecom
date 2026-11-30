// A supplier's IRN (docs/design/seller-invoicing.md §3.3; FG-06), with the mock IRP: a seller's goods
// invoice to a business buyer, flagged by core-api because the seller is over the threshold, waits
// for its IRN (not listed, not printed), is registered under the seller's own GSTIN, name and
// address, then lists and prints with its IRN and QR and no signature block; a consumer's invoice,
// or one without the flag, is untouched; its credit and debit notes follow it; a refusal is on
// Finance's queue and sent again; the platform's reporting window is not applied to it; a replay
// without the flag returns it as issued; GSTR-1 leaves it out of Table 14 until registered.
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { invoices, refunds, type InvoiceKind } from '../src/db/schema';
import { einvoiceDocumentOf } from '../src/einvoice/document';
import { irnOf } from '../src/einvoice/mock';
import { EInvoiceDataError } from '../src/einvoice/payload';
import { requestInvoiceDocuments, type Invoice } from '../src/invoices/invoices';
import { fundedHold, refundHold } from './fixtures';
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
});

const SELLER = 'org_01M4T000000000000000SEKKR1';
const SELLER_GSTIN = '29AAECK1234M1Z2';
const SUPPLIER = {
  gstin: SELLER_GSTIN,
  name: 'Kaveri Building Supplies Pvt Ltd',
  address: '14 Old Madras Road, Bengaluru, Karnataka 560016',
};
const BUYER = {
  name: 'Sharma Builders Pvt Ltd',
  gstin: '29ABCDE1234F1Z5',
  address: '4 Residency Road, Bengaluru 560025, Karnataka',
};
const LINES = [
  {
    description: 'Vitrified floor tile 600×600',
    hsnCode: '690721',
    quantity: '10',
    unit: 'BOX',
    taxablePaise: '1000000',
    gstRateBps: 1800,
    gstPaise: '180000',
  },
];
const TOTAL = 1_180_000n;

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

const issue = (holdId: string, extra: object = {}) =>
  h.client('svc-commerce').POST('/v1/holds/{holdId}/supply-invoice', {
    params: { path: { holdId } },
    body: { payeeRef: SELLER, supplier: SUPPLIER, placeOfSupply: '29', lines: LINES, ...extra },
  });

/** A seller's goods invoice for a held order, to a business buyer unless told otherwise. */
async function invoiced(options: { flag?: boolean; buyer?: object | null; room?: bigint } = {}) {
  await activeSeller();
  const { hold } = await fundedHold(h, TOTAL + (options.room ?? 0n));
  const buyer = options.buyer === undefined ? BUYER : options.buyer;
  const res = await issue(hold.id, {
    ...(buyer ? { buyer } : {}),
    ...(options.flag === false ? {} : { supplierEinvoicing: true }),
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return { holdId: hold.id, invoiceId: res.data!.invoice.id };
}

async function row(holdId: string, kind: InvoiceKind = 'supply'): Promise<Invoice> {
  const [found] = await h.service.db
    .select()
    .from(invoices)
    .where(and(eq(invoices.holdId, holdId), eq(invoices.kind, kind)));
  return found!;
}

async function listed(holdId: string) {
  const res = await h.client('finance-1').GET('/v1/invoices', {
    params: { query: { holdId } },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!.invoices;
}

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

async function refundDone(holdId: string, amountPaise: bigint) {
  const res = await refundHold(h, 'svc-commerce', holdId, amountPaise);
  const [refund] = await h.service.db.select().from(refunds).where(eq(refunds.id, res.data!.id));
  await h.webhook({
    type: 'refund.processed',
    refundId: refund!.id,
    providerRefundRef: refund!.providerRefundRef as string,
  });
}

const finance = (method: 'GET' | 'POST', url: string) =>
  h.app.inject({ method, url, headers: { authorization: 'Bearer finance-1' } });

describe('a supplier’s goods invoice to a business buyer (FG-06)', () => {
  it('waits for its IRN, is registered in the seller’s name, then lists and prints with it', async () => {
    const { holdId } = await invoiced();
    const issued = await row(holdId);
    expect(issued).toMatchObject({
      einvoiceStatus: 'pending',
      issuerRef: SELLER,
      issuerGstin: SELLER_GSTIN,
      recipientGstin: BUYER.gstin,
    });
    // Not sent yet: not listed to the buyer, not printed.
    expect(await listed(holdId)).toEqual([]);
    expect((await rendered()).has(issued.number)).toBe(false);

    expect(await h.services.einvoices.processPending()).toBe(1);
    const registered = await row(holdId);
    expect(registered).toMatchObject({
      einvoiceStatus: 'registered',
      irn: irnOf(SELLER_GSTIN, 'INV', issued.number, h.einvoice.payloads[0]!.DocDtls.Dt),
    });
    expect(h.einvoice.payloads[0]).toMatchObject({
      DocDtls: { Typ: 'INV', No: issued.number },
      TranDtls: { EcmGstin: '29AAAAA0000A1Z5' },
      SellerDtls: { Gstin: SELLER_GSTIN, LglNm: SUPPLIER.name, Pin: 560016 },
      BuyerDtls: { Gstin: BUYER.gstin, LglNm: BUYER.name, Pin: 560025 },
    });
    expect((await listed(holdId)).map((i) => [i.number, i.einvoice?.status])).toEqual([
      [issued.number, 'registered'],
    ]);
    const html = (await rendered()).get(issued.number)!;
    expect(html).toContain(registered.irn!);
    expect(html).toContain('src="data:image/png;base64,');
    // r.46(q) proviso: the IRP's signature authenticates it; no signatory block.
    expect(html).not.toContain('Authorised signatory');
  });

  it('leaves a consumer’s invoice, and one without the flag, untouched', async () => {
    const consumer = await invoiced({ buyer: null });
    expect((await row(consumer.holdId)).einvoiceStatus).toBeNull();
    await h.reset();
    const unflagged = await invoiced({ flag: false });
    expect((await row(unflagged.holdId)).einvoiceStatus).toBeNull();
    expect(await h.services.einvoices.processPending()).toBe(0);
  });

  it('returns the invoice as issued to a replay that no longer carries the flag', async () => {
    const { holdId } = await invoiced();
    const replay = await issue(holdId, { buyer: BUYER });
    expect(replay.response.status, JSON.stringify(replay.error)).toBe(200);
    expect((await row(holdId)).einvoiceStatus).toBe('pending');
  });

  it('e-invoices its credit and debit notes after it', async () => {
    const { holdId, invoiceId } = await invoiced({ room: 59_000n });
    const debit = await h.client('svc-commerce').POST('/v1/invoices/{invoiceId}/debit-notes', {
      params: { path: { invoiceId }, header: { 'idempotency-key': randomUUID() } },
      body: {
        reason: 'Maker’s price list revised',
        lines: [{ lineNo: 1, quantity: '0', taxablePaise: '50000', gstPaise: '9000' }],
      },
    });
    expect(debit.response.status, JSON.stringify(debit.error)).toBe(201);
    await refundDone(holdId, 118_000n);
    const credit = await h.client('svc-commerce').POST('/v1/invoices/{invoiceId}/credit-notes', {
      params: { path: { invoiceId }, header: { 'idempotency-key': randomUUID() } },
      body: {
        reason: 'One box returned',
        lines: [{ lineNo: 1, quantity: '1', taxablePaise: '100000', gstPaise: '18000' }],
      },
    });
    expect(credit.response.status, JSON.stringify(credit.error)).toBe(201);
    expect((await row(holdId, 'debit_note')).einvoiceStatus).toBe('pending');
    expect((await row(holdId, 'credit_note')).einvoiceStatus).toBe('pending');
    expect(await h.services.einvoices.processPending()).toBe(3);
    expect(h.einvoice.payloads.map((p) => [p.DocDtls.Typ, p.SellerDtls.Gstin])).toEqual([
      ['INV', SELLER_GSTIN],
      ['DBN', SELLER_GSTIN],
      ['CRN', SELLER_GSTIN],
    ]);
    // The price rise alone carries no quantity; its value is the line's.
    expect(h.einvoice.payloads[1]!.ItemList[0]).toMatchObject({ UnitPrice: 500, AssAmt: 500 });
    expect(h.einvoice.payloads[1]!.ItemList[0]).not.toHaveProperty('Qty');
  });

  it('a refusal is on Finance’s queue, naming the seller, and is sent again by Finance', async () => {
    const { holdId, invoiceId } = await invoiced();
    h.einvoice.refuseNext('2172', 'The buyer GSTIN is not active');
    await h.services.einvoices.processPending();
    expect((await row(holdId)).einvoiceStatus).toBe('failed');
    const queue = await finance('GET', '/v1/einvoices?status=failed');
    expect(queue.statusCode).toBe(200);
    const [entry] = (
      queue.json() as {
        einvoices: { invoice: { id: string; issuerName: string | null }; errorCode: string }[];
      }
    ).einvoices;
    expect(entry).toMatchObject({
      invoice: { id: invoiceId, issuerName: SUPPLIER.name },
      errorCode: 'IRP_2172',
    });
    const retried = await finance('POST', `/v1/einvoices/${invoiceId}/retry`);
    expect(retried.statusCode, retried.body).toBe(200);
    expect((await row(holdId)).einvoiceStatus).toBe('registered');
  });

  it('is sent to the IRP past the platform’s reporting window (the supplier’s own applies there)', async () => {
    const { holdId } = await invoiced();
    h.clock.set(new Date(h.clock.now().getTime() + 40 * 86_400_000));
    expect(await h.services.einvoices.processPending()).toBe(1);
    expect((await row(holdId)).einvoiceStatus).toBe('registered');
  });

  it('is left out of GSTR-1’s Table 14 while it waits, and counted', async () => {
    await invoiced();
    const month = new Date(h.clock.now().getTime() + 330 * 60_000).toISOString().slice(0, 7);
    const report = async () => {
      const res = await h
        .client('finance-1')
        .GET('/v1/tax/gstr1', { params: { query: { month } } });
      expect(res.response.status, JSON.stringify(res.error)).toBe(200);
      return res.data!;
    };
    expect(await report()).toMatchObject({ table14: [], awaitingIrn: 1 });
    await h.services.einvoices.processPending();
    const after = await report();
    expect(after.awaitingIrn).toBe(0);
    expect(after.table14.map((t) => [t.supplierGstin, t.documents])).toEqual([[SELLER_GSTIN, 1]]);
  });
});

describe('the IRP document in a supplier’s name (pure)', () => {
  it('refuses a supplier’s document without its name or address, never guessing', async () => {
    const { holdId } = await invoiced();
    const issued = await row(holdId);
    expect(() =>
      einvoiceDocumentOf({ invoice: { ...issued, issuerAddress: null }, lines: [] }),
    ).toThrow(EInvoiceDataError);
    expect(() =>
      einvoiceDocumentOf({
        invoice: { ...issued, issuerAddress: '14 Old Madras Road, Bengaluru' },
        lines: [],
      }),
    ).toThrow(/supplier's registered address has no PIN code/);
  });
});
