// Levies besides GST on invoices and money (docs/design/adaptability.md §4.2, R3-16), on Postgres:
// a goods invoice with a cess line totals taxable + CGST/SGST + cess and its release reconciles
// with it; a credit note carries the cess's share; the seller's GSTR-1 input, GSTR-8 and the levy
// report show the cess in its return column; a s.9(5) supply's cess is {Brand}'s, invoiced and
// posted to `levy_payable` under its code, and reconciliation finds both agree. An invoice without
// a levy is as before: `[]` and 0, nothing more in its answer or its PDF.
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  invoices,
  journalEntries,
  postings,
  reconciliationBreaks,
  refunds,
} from '../src/db/schema';
import { invoiceHtml, linesOf } from '../src/invoices/invoices';
import { levyPostingDrift } from '../src/invoices/levy-postings';
import { trialBalance } from '../src/ledger/journal';
import { activePayee, balance, fundedHold, refundHold, releaseHold, VENDOR_9_5 } from './fixtures';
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
afterEach(async () => {
  expect(await trialBalance(h.service.db)).toBe(0n);
});

const SELLER = 'org_01M4T000000000000000SEKKR1';
const SELLER_GSTIN = '29AAECK1234M1Z2';
const SUPPLIER = {
  gstin: SELLER_GSTIN,
  name: 'Kaveri Building Supplies Pvt Ltd',
  address: '14 Old Madras Road, Bengaluru, Karnataka 560016',
};

/** 1% of the taxable value plus ₹5 a box: ₹100 + ₹50 on 10 boxes at ₹1,000. */
const TILE_CESS = {
  code: 'CESS_TEST',
  label: 'Cess',
  returnColumn: 'cess',
  computation: 'ad_valorem_plus_specific' as const,
  rateBps: 100,
  specificPaise: '500',
  uqc: 'BOX',
  basePaise: '1000000',
  amountPaise: '15000',
};
const TILES = {
  description: 'Vitrified floor tile 600×600 (SKU TILE-600-GRY)',
  hsnCode: '690721',
  quantity: '10',
  unit: 'BOX',
  taxablePaise: '1000000',
  gstRateBps: 1800,
  gstPaise: '180000',
};
const ADHESIVE = {
  description: 'Tile adhesive 20 kg (SKU ADH-20)',
  hsnCode: '3214',
  quantity: '5',
  unit: 'BAG',
  taxablePaise: '200000',
  gstRateBps: 1800,
  gstPaise: '36000',
};
/** ₹14,160 of goods with GST and ₹150 of cess. */
const ORDER_TOTAL = 1_431_000n;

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

const issue = (holdId: string, lines: unknown[]) =>
  h.client('svc-commerce').POST('/v1/holds/{holdId}/supply-invoice', {
    params: { path: { holdId } },
    body: { payeeRef: SELLER, supplier: SUPPLIER, placeOfSupply: '29', lines: lines as never },
  });
const credit = (invoiceId: string, lines: unknown[]) =>
  h.client('svc-commerce').POST('/v1/invoices/{invoiceId}/credit-notes', {
    params: { path: { invoiceId }, header: { 'idempotency-key': randomUUID() } },
    body: { reason: 'Two boxes broken on delivery', lines: lines as never },
  });
async function refundDone(holdId: string, amountPaise: bigint) {
  const res = await refundHold(h, 'svc-commerce', holdId, amountPaise);
  const [row] = await h.service.db.select().from(refunds).where(eq(refunds.id, res.data!.id));
  await h.webhook({
    type: 'refund.processed',
    refundId: row!.id,
    providerRefundRef: row!.providerRefundRef as string,
  });
}
const paise = (m: { amountPaise: string } | undefined) => m?.amountPaise;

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
const levyRoleTotal = async (role: string) => {
  const rows = await h.service.db.execute<{ total: string }>(
    sql`select (-coalesce(sum(amount_paise), 0))::text as total from postings
        where account_code = 'levy_payable' and line_role = ${role}`,
  );
  return BigInt(rows.rows[0]?.total ?? '0');
};

describe('a goods invoice with a cess line (R3-16)', () => {
  it('totals taxable + CGST/SGST + cess, credits its share, and reconciles with its release', async () => {
    await activeSeller();
    const { hold } = await fundedHold(h, ORDER_TOTAL);

    // A cess that is not its base at its rate is refused: the ledger checks the arithmetic.
    const wrong = await issue(hold.id, [
      { ...TILES, levies: [{ ...TILE_CESS, amountPaise: '15001' }] },
      ADHESIVE,
    ]);
    expect(wrong.response.status).toBe(422);
    expect(wrong.error?.error.code).toBe('INVOICE_INVALID');

    const res = await issue(hold.id, [{ ...TILES, levies: [TILE_CESS] }, ADHESIVE]);
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    const invoice = res.data!.invoice;
    expect(
      [invoice.taxable, invoice.cgst, invoice.sgst, invoice.igst, invoice.levy, invoice.total].map(
        paise,
      ),
    ).toEqual(['1200000', '108000', '108000', '0', '15000', '1431000']);
    expect(invoice.levies).toEqual([
      {
        code: 'CESS_TEST',
        label: 'Cess',
        returnColumn: 'cess',
        amount: expect.objectContaining({ amountPaise: '15000' }),
      },
    ]);
    expect(invoice.lines[0]).toMatchObject({
      levy: { amountPaise: '15000' },
      total: { amountPaise: '1195000' },
      levies: [
        {
          code: 'CESS_TEST',
          computation: 'ad_valorem_plus_specific',
          rateBps: 100,
          specificPaise: '500',
          uqc: 'BOX',
          base: { amountPaise: '1000000' },
          amount: { amountPaise: '15000' },
        },
      ],
    });
    // The line without a levy answers as every line before.
    expect(invoice.lines[1]).not.toHaveProperty('levy');
    expect(invoice.lines[1]).not.toHaveProperty('levies');

    const [row] = await h.service.db.select().from(invoices).where(eq(invoices.id, invoice.id));
    expect(row!.totalPaise).toBe(
      row!.taxablePaise + row!.cgstPaise + row!.sgstPaise + row!.igstPaise + row!.levyPaise,
    );
    const html = invoiceHtml(row!, (await linesOf(h.service.db, [row!.id])).get(row!.id) ?? []);
    expect(html).toContain('<th class="n">Levies</th>');
    expect(html).toContain('<td colspan="2">Cess</td>');

    // Two boxes come back broken: their cess share (₹30) is refunded and credited with them.
    await refundDone(hold.id, 239_000n);
    const note = await credit(invoice.id, [
      {
        lineNo: 1,
        quantity: '2',
        taxablePaise: '200000',
        gstPaise: '36000',
        levies: [{ code: 'CESS_TEST', amountPaise: '3000' }],
      },
    ]);
    expect(note.response.status, JSON.stringify(note.error)).toBe(201);
    expect([note.data!.invoice.levy, note.data!.invoice.total].map(paise)).toEqual([
      '3000',
      '239000',
    ]);
    expect(note.data!.invoice.lines[0]?.levies?.[0]).toMatchObject({ base: null });
    // Never more of the cess than the line bore, nor a levy the line did not bear.
    const beyond = await credit(invoice.id, [
      {
        lineNo: 1,
        quantity: '1',
        taxablePaise: '100000',
        gstPaise: '18000',
        levies: [{ code: 'CESS_TEST', amountPaise: '12001' }],
      },
    ]);
    expect(beyond.error?.error.code).toBe('INVOICE_INVALID');
    const foreign = await credit(invoice.id, [
      {
        lineNo: 2,
        quantity: '1',
        taxablePaise: '40000',
        gstPaise: '7200',
        levies: [{ code: 'CESS_TEST', amountPaise: '1' }],
      },
    ]);
    expect(foreign.error?.error.code).toBe('INVOICE_INVALID');

    // The release is the invoice less its credit note, cess and all; the cess is the seller's.
    const supply = ORDER_TOTAL - 239_000n;
    const taxable = 1_000_000n;
    const levies = [
      { code: 'CESS_TEST', label: 'Cess', returnColumn: 'cess', amountPaise: '12000' },
    ];
    // A supply without its cess (the cess beside it) releases less than the hold can: the sum is
    // checked first, before the invoice's split.
    const short = await releaseHold(h, 'svc-projects', hold.id, {
      ...sellerRelease(supply - 12_000n, taxable),
      levies,
    });
    expect(short.error?.error.code).toBe('BREAKDOWN_SUM_MISMATCH');
    // The same total with the cess split otherwise than the invoice's, or left out, is refused:
    // the statement and the returns read the invoice's split.
    for (const split of [
      [{ ...levies[0]!, amountPaise: '11000' }],
      [{ ...levies[0]!, code: 'CESS_OTHER' }],
      undefined,
    ]) {
      const wrongSplit = await releaseHold(h, 'svc-projects', hold.id, {
        ...sellerRelease(supply, taxable),
        ...(split ? { levies: split } : {}),
      });
      expect(wrongSplit.error?.error, JSON.stringify(split)).toMatchObject({
        code: 'BREAKDOWN_INVALID_LINE',
        details: { line: 'levies' },
      });
    }
    const released = await releaseHold(h, 'svc-projects', hold.id, {
      ...sellerRelease(supply, taxable),
      levies,
    });
    expect(released.response.status, JSON.stringify(released.error)).toBe(200);
    expect(await balance(h, 'levy_payable')).toBe(0n);
    const [entry] = await h.service.db
      .select()
      .from(journalEntries)
      .where(eq(journalEntries.idempotencyKey, `release:${hold.id}`));
    const lines = await h.service.db.select().from(postings).where(eq(postings.entryId, entry!.id));
    expect(lines.find((l) => l.lineRole === 'release')?.amountPaise).toBe(supply);

    // GSTR-1 input: the cess in its column, net of the credit note.
    const report = await h.client('svc-core-api').GET('/v1/parties/{partyRef}/gst-report', {
      params: { path: { partyRef: SELLER }, query: { month: '2026-10' } },
    });
    expect(report.response.status, JSON.stringify(report.error)).toBe(200);
    expect(report.data?.documents.map((d) => d.levies?.map((l) => paise(l.amount)))).toEqual([
      ['15000'],
      ['3000'],
    ]);
    const tiles = report.data?.hsnSummary.find((s) => s.hsnCode === '690721');
    expect(tiles?.levies).toEqual([
      { returnColumn: 'cess', amount: expect.objectContaining({ amountPaise: '12000' }) },
    ]);
    const adhesive = report.data?.hsnSummary.find((s) => s.hsnCode === '3214');
    expect(adhesive).not.toHaveProperty('levies');
    expect(report.data?.totals.levies).toEqual([
      { returnColumn: 'cess', amount: expect.objectContaining({ amountPaise: '12000' }) },
    ]);
    expect(report.data?.tcs[0]?.levies?.map((l) => paise(l.amount))).toEqual(['12000']);

    // GSTR-8 input: the supplier's levies in their column beside its TCS.
    const gstr8 = await h.client('finance-1').GET('/v1/tax/gstr8', {
      params: { query: { month: '2026-10' } },
    });
    expect(gstr8.data?.suppliers[0]?.levies).toEqual([
      { returnColumn: 'cess', amount: expect.objectContaining({ amountPaise: '12000' }) },
    ]);
    // The levy report: the suppliers' cess, net; {Brand} owes none of it.
    const report2 = await h.client('finance-1').GET('/v1/tax/levies', {
      params: { query: { month: '2026-10' } },
    });
    expect(report2.data?.levies).toEqual([
      expect.objectContaining({
        code: 'CESS_TEST',
        returnColumn: 'cess',
        reported: expect.objectContaining({ amountPaise: '0' }),
        posted: expect.objectContaining({ amountPaise: '0' }),
        suppliers: expect.objectContaining({ amountPaise: '12000' }),
        reconciled: true,
      }),
    ]);
  });

  it('an invoice without a levy is as before: [] and 0, no levy in its answer or its PDF', async () => {
    await activeSeller();
    const { hold } = await fundedHold(h, 1_416_000n);
    const res = await issue(hold.id, [TILES, ADHESIVE]);
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    expect(res.data!.invoice).not.toHaveProperty('levy');
    expect(res.data!.invoice).not.toHaveProperty('levies');
    expect(paise(res.data!.invoice.total)).toBe('1416000');
    const [row] = await h.service.db
      .select()
      .from(invoices)
      .where(eq(invoices.id, res.data!.invoice.id));
    expect([row!.levies, row!.levyPaise]).toEqual([[], 0n]);
    expect(invoiceHtml(row!, [])).not.toContain('Levies');
    // The database holds the levy to its list: a sum that is not the list's is refused.
    const refused = (await h.service.db
      .insert(invoices)
      .values({
        ...row!,
        id: 'inv_01M4T0000000000000000LEVY1',
        number: 'SP/2627/LEVY01',
        requestKey: null,
        levyPaise: 1n,
        totalPaise: row!.totalPaise + 1n,
      })
      .catch((error: unknown) => error)) as { cause?: { constraint?: string } } | undefined;
    expect(refused?.cause?.constraint).toBe('invoices_levies_ck');
  });
});

describe('a s.9(5) supply’s cess is {Brand}’s (R3-16)', () => {
  it('is invoiced with the supply, posted to levy_payable by code, and reconciles', async () => {
    await activePayee(h, VENDOR_9_5, 'unregistered');
    const { hold } = await fundedHold(h, 1_190_000n);
    const res = await releaseHold(h, 'svc-projects', hold.id, {
      payeeRef: VENDOR_9_5,
      payeeKind: 'vendor',
      gstClassification: 'unregistered',
      supplyPaise: '1000000',
      gst95Paise: '180000',
      commissionPaise: '100000',
      commissionGstPaise: '18000',
      tdsPaise: '1000',
      levies: [{ code: 'CESS_TEST', label: 'Cess', returnColumn: 'cess', amountPaise: '10000' }],
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    // The vendor's money is as without the cess.
    expect(res.data?.payouts[0]?.amount.amountPaise).toBe('881000');
    expect(await balance(h, 'levy_payable')).toBe(10_000n);
    expect(await levyRoleTotal('levy:CESS_TEST')).toBe(10_000n);
    const list = await h.client('finance-1').GET('/v1/invoices', {
      params: { query: { holdId: hold.id } },
    });
    const service = list.data?.invoices.find((i) => i.kind === 'service_9_5');
    expect([service?.taxable, service?.levy, service?.total].map(paise)).toEqual([
      '1000000',
      '10000',
      '1190000',
    ]);
    const commission = list.data?.invoices.find((i) => i.kind === 'commission');
    expect(commission).not.toHaveProperty('levy');

    const report = await h.client('finance-1').GET('/v1/tax/levies', {
      params: { query: { month: '2026-10' } },
    });
    expect(report.data).toMatchObject({
      reported: { amountPaise: '10000' },
      posted: { amountPaise: '10000' },
      reconciled: true,
    });
    // Finance pays the cess over: a hand-made `remittance` line on levy_payable is not a levy of
    // its own, nor taken off what the month charged, nor a difference to reconcile.
    const remit = await h.client('finance-1').POST('/v1/ledger/manual-entries', {
      body: {
        kind: 'tax_remittance',
        description: 'Cess paid over for October',
        lines: [
          { account: 'levy_payable', amountPaise: '10000', role: 'debit' },
          { account: 'platform_bank', amountPaise: '-10000', role: 'remittance' },
        ],
      },
    });
    expect(remit.response.status, JSON.stringify(remit.error)).toBe(201);
    const approved = await h
      .client('finance-2')
      .POST('/v1/ledger/manual-entries/{manualEntryId}/approve', {
        params: { path: { manualEntryId: remit.data!.id } },
      });
    expect(approved.data).toMatchObject({ status: 'approved' });
    expect(await balance(h, 'levy_payable')).toBe(0n);
    const after = await h.client('finance-1').GET('/v1/tax/levies', {
      params: { query: { month: '2026-10' } },
    });
    expect(after.data?.levies.map((l) => l.code)).toEqual(['CESS_TEST']);
    expect(after.data).toMatchObject({
      reported: { amountPaise: '10000' },
      posted: { amountPaise: '10000' },
      reconciled: true,
    });

    const from = new Date('2026-09-01T00:00:00Z');
    const to = new Date('2026-12-01T00:00:00Z');
    expect(await h.service.db.transaction((tx) => levyPostingDrift(tx, from, to))).toEqual([]);

    // Reconciliation finds nothing about the cess.
    const runDate = new Date(h.clock.now().getTime() + 330 * 60_000).toISOString().slice(0, 10);
    h.clock.set(new Date(Date.parse(`${runDate}T07:00:00+05:30`) + 86_400_000));
    const run = await h.client('finance-1').POST('/v1/reconciliation/run', { body: { runDate } });
    expect(run.response.status, JSON.stringify(run.error)).toBeLessThan(300);
    const levyBreaks = await h.service.db
      .select()
      .from(reconciliationBreaks)
      .where(eq(reconciliationBreaks.kind, 'LEVY_POSTING_DIFFERS'));
    expect(levyBreaks).toEqual([]);
  });
});
